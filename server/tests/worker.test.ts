import { env, exports } from "cloudflare:workers";
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isRoomId } from "@spirecrown/protocol";
import type { ClientMessage, ServerMessage } from "@spirecrown/protocol";
import { opening, other, TEAM } from "../../protocol/tests/helpers";
import worker from "../src/worker";
import { drawToken } from "./helpers";

// The origin wrangler.jsonc allows, and one it does not.
const ORIGIN = "https://spirecrown.com";
const BASE = "https://spirecrown.com/api/rooms";

afterEach(() => {
  vi.useRealTimers();
});

// Each room comes from its own address, so the creation limit, which Miniflare enforces, never
// refuses a test's room.
let addresses = 0;

async function createRoom(headers: Record<string, string> = {}): Promise<string> {
  addresses += 1;
  const response = await exports.default.fetch(BASE, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "cf-connecting-ip": `198.51.100.${addresses}`,
      Origin: ORIGIN,
      ...headers,
    },
    body: JSON.stringify({ turnTime: "standard" }),
  });
  expect(response.status).toBe(201);
  const { room } = (await response.json()) as { room: string };
  return room;
}

/**
 * Creates a room from an address and an Origin, through a stand-in for the rate-limiting binding,
 * which Miniflare may not enforce: 10 a minute from each address.
 */
function limitedCreate() {
  const counts = new Map<string, number>();
  const CREATE_LIMIT = {
    limit: async ({ key }: { key: string }) => {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { success: count <= 10 };
    },
  };
  const limited = { ...env, CREATE_LIMIT } as unknown as Parameters<typeof worker.fetch>[1];
  return (address: string, origin = ORIGIN) =>
    worker.fetch(
      new Request(BASE, {
        method: "POST",
        headers: {
          "cf-connecting-ip": address,
          "content-type": "application/json",
          Origin: origin,
        },
        body: JSON.stringify({ turnTime: "standard" }),
      }),
      limited,
    );
}

function upgrade(room: string, origin: string): Promise<Response> {
  return exports.default.fetch(`${BASE}/${room}`, {
    headers: { Upgrade: "websocket", Origin: origin },
  });
}

/** An open socket with a queue of what the room has sent, and the code it was closed with. */
async function open(room: string) {
  const response = await upgrade(room, ORIGIN);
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
  const closed = new Promise<number>((resolve) => {
    socket.addEventListener("close", (event) => resolve(event.code));
  });

  const nextText = (): Promise<string> =>
    new Promise((resolve) => {
      const text = inbox.shift();
      if (text === undefined) waiting.push(resolve);
      else resolve(text);
    });
  const next = async (match: (message: ServerMessage) => boolean): Promise<ServerMessage> => {
    for (;;) {
      const message = JSON.parse(await nextText()) as ServerMessage;
      if (match(message)) return message;
    }
  };

  return {
    socket,
    closed,
    send(message: ClientMessage | string) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(typeof message === "string" ? message : JSON.stringify(message));
      }
    },
    nextText,
    nextOfType: <T extends ServerMessage["type"]>(type: T) =>
      next((message) => message.type === type) as Promise<Extract<ServerMessage, { type: T }>>,
  };
}

type Client = Awaited<ReturnType<typeof open>>;

/** Two players in a started game: each said hello and joined, and learned their seat. */
async function startedGame() {
  const room = await createRoom();
  const clients = [await open(room), await open(room)] as const;
  const tokens: string[] = [];
  for (const client of clients) {
    const token = drawToken();
    client.send({ type: "hello", token: null });
    await client.nextOfType("room");
    client.send({ type: "join", team: TEAM, token });
    // The room as the joined player sees it, now with their seat.
    await client.nextOfType("room");
    tokens.push(token);
  }
  const syncs = await Promise.all(clients.map((client) => client.nextOfType("sync")));
  const [north, south] = clients;
  const players: Record<"north" | "south", Client> = { north, south };
  return { room, clients, players, syncs, tokens };
}

/** A socket that said hello and holds no seat. */
async function visitor(room: string): Promise<Client> {
  const client = await open(room);
  client.send({ type: "hello", token: null });
  await client.nextOfType("room");
  return client;
}

/** Whether the room sent this socket nothing before answering a ping. */
async function heardNothing(client: Client): Promise<boolean> {
  client.send("ping");
  return (await client.nextText()) === "pong";
}

function stubOf(room: string) {
  return env.ROOMS.get(env.ROOMS.idFromName(room));
}

describe("the Worker", () => {
  it("POST /api/rooms returns a room id, and a WebSocket to it needs an allowed Origin", async () => {
    const room = await createRoom();
    expect(isRoomId(room)).toBe(true);

    const allowed = await upgrade(room, ORIGIN);
    expect(allowed.status).toBe(101);
    allowed.webSocket?.accept();
    allowed.webSocket?.close();

    const refused = await upgrade(room, "https://evil.example");
    expect(refused.status).toBe(403);
  });

  // Review: `vite preview`, and a second dev server on another port, couldn't open rooms. A page
  // served by the Worker itself may, on whatever port it was served.
  it("a page on the Worker's own origin may create and open rooms, on any port", async () => {
    const site = "http://127.0.0.1:4173";
    const created = await exports.default.fetch(`${site}/api/rooms`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.7",
        Origin: site,
      },
      body: JSON.stringify({ turnTime: "standard" }),
    });
    expect(created.status).toBe(201);
    const { room } = (await created.json()) as { room: string };
    const socket = await exports.default.fetch(`${site}/api/rooms/${room}`, {
      headers: { Upgrade: "websocket", Origin: site },
    });
    expect(socket.status).toBe(101);
    socket.webSocket?.accept();
    socket.webSocket?.close();
    const neighbour = await exports.default.fetch(`${site}/api/rooms/${room}`, {
      headers: { Upgrade: "websocket", Origin: "http://127.0.0.1:4174" },
    });
    expect(neighbour.status).toBe(403);
  });

  it("a WebSocket with no Origin gets 403, even when ORIGINS has an empty entry", async () => {
    const room = await createRoom();
    const loose = { ...env, ORIGINS: "https://spirecrown.com, ," } as unknown as Parameters<
      typeof worker.fetch
    >[1];
    const response = await worker.fetch(
      new Request(`${BASE}/${room}`, { headers: { Upgrade: "websocket" } }),
      loose,
    );
    expect(response.status).toBe(403);
  });

  const json = { "content-type": "application/json", Origin: ORIGIN };
  it.each<[string, Record<string, string>, string, number]>([
    ["from another Origin", { ...json, Origin: "https://evil.example" }, "{}", 403],
    ["with no Origin", { "content-type": "application/json" }, "{}", 403],
    ["that is not JSON", { ...json, "content-type": "text/plain" }, "{}", 415],
    ["over 1 KiB", json, JSON.stringify({ turnTime: "standard", pad: "x".repeat(1024) }), 413],
    ["with an unknown field", json, JSON.stringify({ turnTime: "standard", loud: true }), 400],
  ])("POST /api/rooms %s is refused", async (_name, headers, body, code) => {
    const response = await exports.default.fetch(BASE, { method: "POST", headers, body });
    expect(response.status).toBe(code);
  });

  it("the 11th room created in a minute from one address gets 429", async () => {
    const create = limitedCreate();
    for (let made = 1; made <= 10; made++) expect((await create("203.0.113.5")).status).toBe(201);
    expect((await create("203.0.113.5")).status).toBe(429);
    expect((await create("203.0.113.6")).status).toBe(201);
  });
});

// The desktop app's pages come from tauri://localhost, or http://tauri.localhost on Windows, and
// post to the site across origins, so the room requests answer CORS for the origins ORIGINS names.
describe("the Worker, for the desktop app", () => {
  const preflight = (origin: string) =>
    exports.default.fetch(BASE, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });

  it("a preflight from the app is allowed, and one from another origin is refused", async () => {
    const allowed = await preflight("tauri://localhost");
    expect(allowed.status).toBe(204);
    expect(Object.fromEntries(allowed.headers)).toMatchObject({
      "access-control-allow-origin": "tauri://localhost",
      "access-control-allow-methods": "POST",
      "access-control-allow-headers": "Content-Type",
      "access-control-max-age": "7200",
      vary: "Origin",
    });

    const refused = await preflight("https://evil.example");
    expect(refused.status).toBe(403);
    expect(refused.headers.has("access-control-allow-origin")).toBe(false);
  });

  it("a room created from the app says the app may read the answer, the 429 too", async () => {
    const app = "http://tauri.localhost";
    const limited = limitedCreate();
    const create = () => limited("203.0.113.9", app);

    const created = await create();
    expect(created.status).toBe(201);
    expect(created.headers.get("access-control-allow-origin")).toBe(app);
    expect(created.headers.get("vary")).toBe("Origin");
    expect(isRoomId(((await created.json()) as { room: string }).room)).toBe(true);
    for (let made = 2; made <= 10; made++) expect((await create()).status).toBe(201);
    const refused = await create();
    expect(refused.status).toBe(429);
    expect(refused.headers.get("access-control-allow-origin")).toBe(app);
    expect(refused.headers.get("vary")).toBe("Origin");
  });

  it("a room created from the site itself has no CORS headers", async () => {
    const response = await exports.default.fetch(BASE, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.10",
        Origin: ORIGIN,
      },
      body: JSON.stringify({ turnTime: "standard" }),
    });
    expect(response.status).toBe(201);
    expect(response.headers.has("access-control-allow-origin")).toBe(false);
    expect(response.headers.has("vary")).toBe(false);
  });

  it("a socket opened from the app is let in", async () => {
    const response = await upgrade(await createRoom(), "tauri://localhost");
    expect(response.status).toBe(101);
    response.webSocket?.accept();
    response.webSocket?.close();
  });
});

describe("a room's sockets", () => {
  it("two sockets join, both get sync, and a command reaches both as played", async () => {
    const { players, syncs } = await startedGame();
    expect(syncs[0]).toEqual(syncs[1]);

    const first = syncs[0]?.state.toMove;
    if (!first) throw new Error("no sync");
    players[first].send({ type: "command", command: opening(first), at: 0 });
    const [mine, theirs] = await Promise.all([
      players[first].nextOfType("played"),
      players[other(first)].nextOfType("played"),
    ]);
    expect(mine).toEqual(theirs);
    expect(mine.entry).toEqual({ by: first, command: opening(first), rolls: [] });
  });

  // Review: a tile 2^32 past one on the board passed the protocol, the engine threw on it, and the
  // socket heard nothing. Both a command and a join with one are refused malformed.
  it("a command or a join with a tile 2^32 past one on the board is refused malformed", async () => {
    const { players, syncs } = await startedGame();
    const first = syncs[0]?.state.toMove;
    if (!first) throw new Error("no sync");
    const good = opening(first) as { type: "move"; unit: string; to: { x: number; y: number } };
    const to = { x: good.to.x + 2 ** 32, y: good.to.y };
    players[first].send({ type: "command", command: { ...good, to }, at: 0 });
    expect(await players[first].nextText()).toBe('{"type":"refused","reason":"malformed"}');

    const client = await visitor(await createRoom());
    const team = TEAM.map((unit, index) => (index === 0 ? { ...unit, x: unit.x + 2 ** 32 } : unit));
    client.send({ type: "join", team, token: drawToken() });
    expect(await client.nextText()).toBe('{"type":"refused","reason":"malformed"}');
  });

  it("a message over 4 KiB closes the socket with 1009", async () => {
    const client = await open(await createRoom());
    client.send("x".repeat(4 * 1024 + 1));
    expect(await client.closed).toBe(1009);
  });

  it("a socket sending 21 messages in 10 seconds gets refused rate", async () => {
    const client = await open(await createRoom());
    for (let sent = 0; sent < 21; sent++) client.send({ type: "hello", token: null });
    expect(await client.nextOfType("refused")).toEqual({ type: "refused", reason: "rate" });
    expect(client.socket.readyState).toBe(WebSocket.OPEN);
  });

  it('"ping" is answered "pong"', async () => {
    const client = await open(await createRoom());
    client.send("ping");
    expect(await client.nextText()).toBe("pong");
  });

  it("an unknown room id gets refused no-room, and the object's storage stays empty", async () => {
    const room = "0000000000";
    const client = await open(room);
    client.send({ type: "hello", token: null });
    expect(await client.nextOfType("refused")).toEqual({ type: "refused", reason: "no-room" });
    await client.closed;

    const keys = await runInDurableObject(stubOf(room), async (_instance, state) => [
      ...(await state.storage.list()).keys(),
    ]);
    expect(keys).toEqual([]);
  });
});

describe("who is in a room", () => {
  it("played, sync, and reveal reach the seats only, not a visitor", async () => {
    const { room, players, syncs } = await startedGame();
    const watcher = await visitor(room);
    const first = syncs[0]?.state.toMove;
    if (!first) throw new Error("no sync");
    players[first].send({ type: "command", command: { type: "surrender" }, at: 0 });
    await players[other(first)].nextOfType("reveal");
    expect(await heardNothing(watcher)).toBe(true);
  });

  it.each([
    ["a third join, refused full", { type: "join", team: TEAM, token: drawToken() }],
    [
      "a command with no seat, refused not-seated",
      { type: "command", command: { type: "pass" }, at: 0 },
    ],
  ] as const)("%s, closes the socket", async (_name, message) => {
    const { room } = await startedGame();
    const client = await visitor(room);
    client.send(message);
    await client.nextOfType("refused");
    expect(await client.closed).toBe(1000);
  });

  it("a socket that says no hello for 10 seconds is closed at the room's next event", async () => {
    const room = await createRoom();
    const silent = await open(room);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 10_001);
    await open(room);
    expect(await silent.closed).toBe(1008);
  });

  it("a full room lets a visitor go for a returning player, whose old socket is closed", async () => {
    const { room, players, tokens } = await startedGame();
    const visitors = [];
    for (let count = 0; count < 4; count++) visitors.push(await visitor(room));

    const back = await open(room);
    expect(await visitors[0]?.closed).toBe(1008);
    back.send({ type: "hello", token: tokens[0] ?? null });
    expect(await back.nextOfType("room")).toMatchObject({ you: "north" });
    await back.nextOfType("sync");
    expect(await players.north.closed).toBe(4000);
  });

  // Review: the join's answer was lost with its socket, and the join sent again took a second seat.
  it("a join sent again on a new socket takes back its seat, and closes the old socket", async () => {
    const room = await createRoom();
    const first = await visitor(room);
    const token = drawToken();
    first.send({ type: "join", team: TEAM, token });
    await first.nextOfType("room");

    const again = await visitor(room);
    again.send({ type: "join", team: TEAM, token });
    expect(await again.nextOfType("room")).toMatchObject({ you: "north" });
    expect(await first.closed).toBe(4000);
    const seats = await runInDurableObject(stubOf(room), (_instance, state) =>
      state.storage.get<{ seats: Record<string, unknown> }>("room"),
    );
    expect(Object.keys(seats?.seats ?? {})).toEqual(["north"]);
  });

  it("a seat whose socket closes after asking for a rematch has its ask taken back", async () => {
    const { room, players, syncs } = await startedGame();
    const first = syncs[0]?.state.toMove;
    if (!first) throw new Error("no sync");
    players[first].send({ type: "command", command: { type: "surrender" }, at: 0 });
    await players.north.nextOfType("reveal");
    players.north.send({ type: "rematch" });
    expect((await players.south.nextOfType("room")).seats.north.rematch).toBe(true);
    players.north.socket.close(1000);
    expect((await players.south.nextOfType("room")).seats.north).toEqual({
      taken: true,
      connected: false,
      rematch: false,
    });
    const stored = await runInDurableObject(stubOf(room), (_instance, state) =>
      state.storage.get<{ seats: { north: { rematch: boolean } } }>("room"),
    );
    expect(stored?.seats.north.rematch).toBe(false);
  });

  it("closing a seat's socket tells the other seat it lost connection", async () => {
    const { players } = await startedGame();
    players.north.socket.close(1000);
    const { seats } = await players.south.nextOfType("room");
    expect(seats.north).toEqual({ taken: true, connected: false, rematch: false });
  });

  it("a refused command leaves the stored room and its alarm alone", async () => {
    const { room, players, syncs } = await startedGame();
    const first = syncs[0]?.state.toMove;
    if (!first) throw new Error("no sync");
    const marker = Date.now() + 99 * 60 * 1000;
    await runInDurableObject(stubOf(room), (_instance, state) => state.storage.setAlarm(marker));

    players[other(first)].send({ type: "command", command: { type: "pass" }, at: 0 });
    expect(await players[other(first)].nextOfType("refused")).toMatchObject({
      reason: "not-your-turn",
    });
    const alarm = await runInDurableObject(stubOf(room), (_instance, state) =>
      state.storage.getAlarm(),
    );
    expect(alarm).toBe(marker);
  });
});

describe("a room's object", () => {
  it("3.17: runDurableObjectAlarm applies the timeout", async () => {
    const { room, clients, syncs } = await startedGame();
    const first = syncs[0]?.state.toMove;
    if (!first) throw new Error("no sync");

    // The alarm is for the deadline plus the grace; the room checks the clock when it runs.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 301 * 1000 + 1);
    expect(await runDurableObjectAlarm(stubOf(room))).toBe(true);

    for (const client of clients) {
      const { entry, state } = await client.nextOfType("played");
      expect(entry).toEqual({ by: "clock", command: { type: "timeout" }, rolls: [] });
      expect(state.result).toEqual({ kind: "win", winner: other(first), by: "surrender" });
    }
  });

  it("after evictDurableObject with webSockets hibernate, the next command still applies", async () => {
    const { room, players, syncs } = await startedGame();
    const first = syncs[0]?.state.toMove;
    if (!first) throw new Error("no sync");
    players[first].send({ type: "command", command: opening(first), at: 0 });
    await Promise.all([
      players[first].nextOfType("played"),
      players[other(first)].nextOfType("played"),
    ]);

    await evictDurableObject(stubOf(room), { webSockets: "hibernate" });

    players[first].send({ type: "command", command: { type: "pass" }, at: 1 });
    const { entry } = await players[first].nextOfType("played");
    expect(entry).toEqual({ by: first, command: { type: "pass" }, rolls: [] });
    expect((await players[other(first)].nextOfType("played")).entry).toEqual(entry);
  });
});
