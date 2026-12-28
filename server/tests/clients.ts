// Sockets to the Worker in workerd, and what its objects store, for the tests of rooms and of the
// lobby, and the account, report, and moderator requests, with a software passkey.
import { env, exports } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { expect } from "vitest";
import type { Placement, Side } from "@spirecrown/engine";
import type {
  ClientMessage,
  LobbyClientMessage,
  LobbyServerMessage,
  ServerMessage,
} from "@spirecrown/protocol";
import { versioned } from "@spirecrown/protocol/version";
import { TEAM } from "../../protocol/tests/helpers";
import { softPasskey } from "./authenticator";
import type { SoftPasskey } from "./authenticator";
import { drawToken } from "./helpers";

// The origin wrangler.jsonc allows, and the rooms' and the lobby's addresses at the protocol's
// version.
export const ORIGIN = "https://spirecrown.com";
export const ROOMS = "https://spirecrown.com/api/rooms";
export const BASE = `${ROOMS}?v=1`;
export const LOBBY = "https://spirecrown.com/api/lobby?v=1";

/** A room's socket address, at the protocol's version unless another is given. */
export function roomAddress(room: string, version = "1", site = ORIGIN): string {
  return `${site}/api/rooms/${room}?v=${version}`;
}

// Each room and each lobby socket comes from its own address, so the rate limits, which Miniflare
// enforces, never refuse a test's request.
let addresses = 0;

/** An address no other request has come from. */
export function newAddress(): string {
  addresses += 1;
  return `198.51.${Math.floor(addresses / 250)}.${addresses % 250}`;
}

/**
 * For a test that uses up a rate limit. The counts start over with each minute on the clock, so a
 * test that a new minute interrupts is run once more.
 */
export const MINUTE_LIMITED = { retry: 1 };

/** A JSON POST to this address as a page on the allowed origin sends it, from an address of its own. */
export function pagePost(
  address: string,
  body: string,
  headers: Record<string, string> = {},
): Request {
  return new Request(address, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "cf-connecting-ip": newAddress(),
      Origin: ORIGIN,
      ...headers,
    },
    body,
  });
}

export const ROOM_BODY = JSON.stringify({ turnTime: "standard" });

export async function createRoom(headers: Record<string, string> = {}): Promise<string> {
  const response = await exports.default.fetch(pagePost(BASE, ROOM_BODY, headers));
  expect(response.status).toBe(201);
  const { room } = (await response.json()) as { room: string };
  return room;
}

export function upgrade(
  room: string,
  origin: string,
  version = "1",
  headers: Record<string, string> = {},
): Promise<Response> {
  return exports.default.fetch(roomAddress(room, version), {
    headers: { Upgrade: "websocket", Origin: origin, ...headers },
  });
}

/** The socket in this response, with a queue of what the server has sent, and how it closed. */
export function listen<In extends { type: string }, Out>(response: Response) {
  const socket = response.webSocket;
  if (!socket) throw new Error(`no WebSocket: status ${response.status}`);
  socket.accept();

  const inbox: string[] = [];
  const waiting: ((text: string) => void)[] = [];
  socket.addEventListener("message", (event) => {
    const text = String(event.data);
    const waiter = waiting.shift();
    if (waiter) waiter(text);
    else inbox.push(text);
  });
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    socket.addEventListener("close", ({ code, reason }) => resolve({ code, reason }));
  });

  const nextText = (): Promise<string> =>
    new Promise((resolve) => {
      const text = inbox.shift();
      if (text === undefined) waiting.push(resolve);
      else resolve(text);
    });
  const next = async (match: (message: In) => boolean): Promise<In> => {
    for (;;) {
      const message = JSON.parse(await nextText()) as In;
      if (match(message)) return message;
    }
  };

  return {
    socket,
    closed: closed.then(({ code }) => code),
    reason: closed.then(({ reason }) => reason),
    send(message: Out | string) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(typeof message === "string" ? message : JSON.stringify(message));
      }
    },
    nextText,
    nextOfType: <T extends In["type"]>(type: T) =>
      next((message) => message.type === type) as Promise<Extract<In, { type: T }>>,
  };
}

/** An open socket to a room, its upgrade sent with these headers too. */
export async function open(room: string, headers: Record<string, string> = {}) {
  return listen<ServerMessage, ClientMessage>(await upgrade(room, ORIGIN, "1", headers));
}

export type Client = Awaited<ReturnType<typeof open>>;

/** The upgrade of a spectator's socket to a room, from this address, with these headers too. */
export function watchUpgrade(
  room: string,
  address: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return exports.default.fetch(`${roomAddress(room)}&watch`, {
    headers: { Upgrade: "websocket", Origin: ORIGIN, "cf-connecting-ip": address, ...headers },
  });
}

/** A spectator's socket to a room, from its own address unless one is given, that said hello. */
export async function openWatcher(room: string, address = newAddress()): Promise<Client> {
  const client = listen<ServerMessage, ClientMessage>(await watchUpgrade(room, address));
  client.send({ type: "hello", token: null });
  return client;
}

/** An open socket to the lobby, from its own address unless one is given. */
export async function openLobby(address = newAddress()) {
  const response = await exports.default.fetch(LOBBY, {
    headers: { Upgrade: "websocket", Origin: ORIGIN, "cf-connecting-ip": address },
  });
  return listen<LobbyServerMessage, LobbyClientMessage>(response);
}

/**
 * Two players in a started game, in this room or a new one: each joined and learned their seat.
 * Each socket opens with its own headers, if any, and each player joins with `team`.
 */
export async function startedGame(
  room?: string,
  headers: [Record<string, string>, Record<string, string>] = [{}, {}],
  team: Placement[] = TEAM,
) {
  room ??= await createRoom();
  const clients = [await open(room, headers[0]), await open(room, headers[1])] as const;
  const tokens: string[] = [];
  for (const client of clients) {
    const token = drawToken();
    client.send({ type: "hello", token: null });
    await client.nextOfType("room");
    client.send({ type: "join", team, token });
    // The room as the joined player sees it, now with their seat.
    await client.nextOfType("room");
    tokens.push(token);
  }
  const syncs = await Promise.all(clients.map((client) => client.nextOfType("sync")));
  const first = syncs[0]?.state.toMove;
  if (!first) throw new Error("no sync");
  const [north, south] = clients;
  const players: Record<"north" | "south", Client> = { north, south };
  return { room, clients, players, syncs, tokens, first };
}

/**
 * Ends a started game: `side` surrenders, the player to move unless given, and both players hear
 * the seed revealed.
 */
export async function surrender(
  { players, first }: Awaited<ReturnType<typeof startedGame>>,
  side: Side = first,
) {
  players[side].send({ type: "command", command: { type: "surrender" }, at: 0 });
  await Promise.all([players.north.nextOfType("reveal"), players.south.nextOfType("reveal")]);
}

/** The keys in a Durable Object's storage. */
export function storedKeys(stub: DurableObjectStub): Promise<string[]> {
  return runInDurableObject(stub, async (_instance, state) => [
    ...(await state.storage.list()).keys(),
  ]);
}

/** The headers of a request that a page on `origin` signed in with this cookie sends. */
export function withSession(cookie: string | null, origin = ORIGIN): Record<string, string> {
  return {
    Origin: origin,
    "Content-Type": "application/json",
    "cf-connecting-ip": newAddress(),
    ...(cookie && { Cookie: cookie }),
  };
}

/** An account request from a page on `origin`, `POST` with a JSON body unless told otherwise. */
export function request(
  path: string,
  { body = {}, method = "POST", cookie = null, origin = ORIGIN, headers = {} }: RequestOptions = {},
): Promise<Response> {
  return exports.default.fetch(versioned(path, origin), {
    method,
    headers: { ...withSession(cookie, origin), ...headers },
    ...(method === "POST" && { body: JSON.stringify(body) }),
  });
}

interface RequestOptions {
  body?: unknown;
  method?: string;
  cookie?: string | null;
  origin?: string;
  headers?: Record<string, string>;
}

/** The JSON of a response, typed as the test expects it. */
export async function read<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

/** A response's status and the problem it names. */
export async function problemOf(response: Response): Promise<[number, unknown]> {
  return [response.status, (await read(response)).problem];
}

/** The cookie a browser sends back for this response's Set-Cookie. */
export function cookieOf(response: Response): string {
  const set = response.headers.get("Set-Cookie");
  if (!set) throw new Error(`no Set-Cookie: status ${response.status}`);
  return set.split(";")[0] ?? "";
}

type Options<T> = { challenge: string; options: T };

/** A ceremony's options, from a page on `origin`. */
export async function optionsFrom<T>(path: string, init: RequestOptions = {}): Promise<Options<T>> {
  const response = await request(path, init);
  expect(response.status).toBe(200);
  return read<Options<T>>(response);
}

interface SignUpOptions {
  seats?: { room: string; token: string }[];
  passkey?: SoftPasskey;
  origin?: string;
}

/** Signs up with a software passkey, which must succeed. */
export async function signUp(
  name: string,
  { passkey = softPasskey(), ...options }: SignUpOptions = {},
) {
  const response = await signUpResponse(name, { ...options, passkey });
  expect(response.status).toBe(201);
  const body = await read<{ name: string; codes: string[]; claimed: number; kept: number }>(
    response,
  );
  const { codes, claimed, kept } = body;
  return { response, body, cookie: cookieOf(response), codes, claimed, kept, passkey };
}

/** The answer to a sign-up's second request, after its options, with a software passkey. */
export async function signUpResponse(
  name: string,
  { seats = [], passkey = softPasskey(), origin = ORIGIN }: SignUpOptions = {},
): Promise<Response> {
  const { challenge, options } = await optionsFrom<Parameters<SoftPasskey["create"]>[0]>(
    "/api/sign-up/options",
    { body: { name, terms: true }, origin },
  );
  const response = await passkey.create(options);
  return request("/api/sign-up", { body: { challenge, response, seats }, origin });
}

/** The answer to a sign-in with this passkey. */
export async function signInResponse(passkey: SoftPasskey): Promise<Response> {
  const { challenge, options } =
    await optionsFrom<Parameters<SoftPasskey["get"]>[0]>("/api/sign-in/options");
  return request("/api/sign-in", { body: { challenge, response: await passkey.get(options) } });
}

/** Signs in with the passkey, which must succeed, and gives the session's cookie. */
export async function signIn(passkey: SoftPasskey): Promise<string> {
  const response = await signInResponse(passkey);
  expect(response.status).toBe(200);
  return cookieOf(response);
}

type Assertion = Parameters<SoftPasskey["get"]>[0];

/** Confirms as a moderator with the passkey, and gives the answer. */
export async function confirmModerator(cookie: string, passkey: SoftPasskey): Promise<Response> {
  const { challenge, options } = await optionsFrom<Assertion>("/api/mod/confirm/options", {
    cookie,
  });
  return request("/api/mod/confirm", {
    cookie,
    body: { challenge, response: await passkey.get(options) },
  });
}

/**
 * Signs up, is made a moderator by SQL as the owner would, and confirms with a passkey that
 * verifies its user; gives the session's cookie, verified.
 */
export async function moderator(name: string) {
  const { cookie, passkey, response } = await signUp(name);
  const id =
    (await env.DB.prepare("SELECT id FROM accounts WHERE name = ?")
      .bind(name)
      .first<string>("id")) ?? "";
  await env.DB.prepare("INSERT INTO moderators (account_id, added_at) VALUES (?, ?)")
    .bind(id, Date.now())
    .run();
  expect((await confirmModerator(cookie, passkey)).status).toBe(200);
  return { cookie, passkey, id, response };
}

/** The reason a moderator gives for an action, unless a test gives another. */
export const REASON = "You played moves chosen by a program in several games.";

/** A moderator's action with this session, and the answer. */
export function act(cookie: string, body: object): Promise<Response> {
  return request("/api/mod/actions", { cookie, body: { reason: REASON, ...body } });
}

/**
 * A game North surrendered, so that South won, its players signed in with these cookies, North's
 * first, or guests.
 */
export async function finishedGame([north, south]: (string | null)[] = []) {
  const cookie = (each = null as string | null) => (each ? { Cookie: each } : {});
  const game = await startedGame(undefined, [cookie(north), cookie(south)]);
  await surrender(game, "north");
  return game;
}

/** The game's id, once both players hear that the game is in the archive. */
export async function archivedAs(clients: readonly Client[]): Promise<string> {
  const heard = await Promise.all(clients.map((client) => client.nextOfType("archived")));
  const [first] = heard;
  if (!first) throw new Error("no players");
  expect(heard).toEqual(clients.map(() => first));
  return first.game;
}

/** A finished game, as finishedGame plays one, that the archive holds under `id`. */
export async function archivedGame(cookies: (string | null)[] = []) {
  const game = await finishedGame(cookies);
  return { ...game, id: await archivedAs(game.clients) };
}

/** Posts a report with this session, and gives the answer. */
export function report(
  cookie: string | null,
  body: { room: string; token: string; reason: string; note?: string },
): Promise<Response> {
  return request("/api/reports", { cookie, body: { note: "", ...body } });
}

/** The rows a query gives, for the checks of what D1 holds. */
export async function rows<T = Record<string, unknown>>(sql: string, ...values: unknown[]) {
  const { results } = await env.DB.prepare(sql)
    .bind(...values)
    .all<T>();
  return results;
}

/** The id of the account with this name. */
export async function idOf(name: string): Promise<string> {
  const [row] = await rows<{ id: string }>("SELECT id FROM accounts WHERE name = ?", name);
  return row?.id ?? "";
}

export function run(sql: string, ...values: unknown[]) {
  return env.DB.prepare(sql)
    .bind(...values)
    .run();
}
