// Notifications in workerd, with the migrations applied: the routes that keep each sign-in's
// subscription, sending a notice to an account's devices, and the room and the lobby deciding who
// is away. Each test names the test of the notifications plan it is.
//
// The push services are stood in: `fetch` is spied on, and a request to fcm.googleapis.com is
// kept and answered 201, or as a test says; the Worker and its Durable Objects share the tests'
// globals. What was sent is read as its browser reads it (web-push-helpers.ts). Where the plan
// leaves a detail open, the tests fix this much:
//   - A test reads "no key on this server" from bindings with no VAPID_KEY at all.
//   - The game of test 20 is one South begins: South joined last, so its own socket is the one
//     that began the game, and a player whose socket does that is at the board.
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { base64url } from "@spirecrown/protocol";
import type { AccountData, LobbyServerMessage, SeekOptions } from "@spirecrown/protocol";
import { readNotice } from "@spirecrown/protocol/notices";
import type { PushNotice } from "@spirecrown/protocol/notices";
import { apiRoute } from "../src/api";
import { PUSH_TIMEOUT_MS } from "../src/limits";
import { hashOf } from "../src/recovery";
import type { RoomRecord } from "../src/room";
import { lobbyStub } from "../src/lobby-object";
import { notify } from "../src/subscriptions";
import { publicKeyOf, topicOf } from "../src/web-push";
import {
  act,
  cookieHeaders,
  idOf,
  moderator,
  open,
  openLobby,
  problemOf,
  read,
  request,
  rows,
  run,
  signIn,
  signUp,
  startedGame,
  withSession,
} from "./clients";
import type { Started } from "./clients";
import { ID } from "./helpers";
import { newBrowser, readAsBrowser, subscriptionOf } from "./web-push-helpers";
import type { Browser } from "./web-push-helpers";

const NOW = Date.UTC(2026, 11, 10, 14, 30);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const PUSH_HOST = "fcm.googleapis.com";
const CHROME = `https://${PUSH_HOST}/fcm/send/`;
const CASUAL: SeekOptions = { turnTime: "standard", rated: false };
const TURN: PushNotice = { kind: "turn", room: ID, opponent: "mira", deadline: NOW + 95 * SECOND };

/** A request a push service was sent. */
interface Push {
  url: string;
  headers: Headers;
  body: Uint8Array<ArrayBuffer>;
}

/** Each request sent to a push service, and what the service answers by endpoint: 201 if unsaid. */
const pushes: Push[] = [];
const answers = new Map<string, (signal?: AbortSignal | null) => Response | Promise<Response>>();

type Visitor = Awaited<ReturnType<typeof openLobby>>;

// Every lobby socket a test opens, closed after it, since all tests share the one lobby.
const visitors: Visitor[] = [];

// D1 keeps its rows from one test to the next in a file: each test starts with no accounts, and
// so, by their foreign keys, with no sign-ins and no subscriptions.
beforeEach(async () => {
  await env.DB.batch(
    ["accounts", "challenges", "retired_names"].map((table) =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const sent = new Request(input, init);
    if (new URL(sent.url).hostname !== PUSH_HOST) return real(sent);
    pushes.push({
      url: sent.url,
      headers: sent.headers,
      body: new Uint8Array(await sent.arrayBuffer()),
    });
    return answers.get(sent.url)?.(init?.signal) ?? new Response(null, { status: 201 });
  });
});

afterEach(async () => {
  for (const visitor of visitors.splice(0)) {
    if (visitor.socket.readyState === WebSocket.OPEN) visitor.socket.close(1000);
    await visitor.closed;
  }
  vi.restoreAllMocks();
  vi.useRealTimers();
  pushes.length = 0;
  answers.clear();
});

/** Posts a subscription with this session, and gives the answer. */
function post(cookie: string | null, body: unknown, headers: Record<string, string> = {}) {
  return request("/api/push", { cookie, body, headers });
}

/** The hash D1 keeps this session by. */
function sessionHash(cookie: string): Promise<string> {
  return hashOf(cookie.split("=")[1] ?? "");
}

interface Row {
  session_hash: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  added_at: number;
  seen_at: number;
}

/** The subscriptions D1 holds, by endpoint. */
function kept(): Promise<Row[]> {
  return rows<Row>("SELECT * FROM push_subscriptions ORDER BY endpoint");
}

async function endpoints(): Promise<string[]> {
  return (await kept()).map(({ endpoint }) => endpoint);
}

interface Device {
  browser: Browser;
  endpoint: string;
}

/** A browser signed in with this session that turned notifications on, at the endpoint named. */
async function device(cookie: string, name: string | number): Promise<Device> {
  const browser = await newBrowser();
  const endpoint = `${CHROME}${name}`;
  expect((await post(cookie, subscriptionOf(browser, endpoint))).status).toBe(204);
  return { browser, endpoint };
}

/** The notice in a push, as the service worker of the browser it was sent to reads it. */
async function noticeIn(push: Push | undefined, { browser }: Device): Promise<PushNotice | null> {
  if (!push) throw new Error("no push was sent");
  return readNotice(await readAsBrowser(push.body, browser));
}

/** The `Topic` a push about this room carries, with the test server's key. */
function topic(room: string): Promise<string> {
  return topicOf(room, JSON.parse(env.VAPID_KEY ?? "") as JsonWebKey);
}

/** The Worker's bindings on a server whose owner has set no VAPID key. */
function keyless(): Env {
  const bindings = { ...env };
  delete bindings.VAPID_KEY;
  return bindings;
}

/** Waits until the push services have been sent this many requests. */
function sentPushes(count: number): Promise<void> {
  return vi.waitFor(() => expect(pushes).toHaveLength(count), { timeout: 5 * SECOND });
}

describe("the push routes", () => {
  // Plan, test 11.
  it("GET /api/push gives a signed-in page the public key, and says push-off without one", async () => {
    const { cookie } = await signUp("keltz");
    const response = await request("/api/push", { method: "GET", cookie });
    expect(response.status).toBe(200);
    const point = publicKeyOf(JSON.parse(env.VAPID_KEY ?? "") as JsonWebKey);
    expect(await read(response)).toEqual({ key: base64url(new Uint8Array(point)) });

    expect(await problemOf(await request("/api/push", { method: "GET" }))).toEqual([
      401,
      "signed-out",
    ]);

    const off = await apiRoute(
      new Request("https://spirecrown.com/api/push", { headers: withSession(cookie) }),
      keyless(),
    );
    expect(off && (await problemOf(off))).toEqual([503, "push-off"]);
  });

  // Plan, test 12.
  it("POST /api/push keeps one subscription for this sign-in, and a second replaces it", async () => {
    const { cookie } = await signUp("keltz");
    const session_hash = await sessionHash(cookie);
    vi.useFakeTimers({ toFake: ["Date"] });
    const at = Date.now();

    const first = await newBrowser();
    expect((await post(cookie, subscriptionOf(first, `${CHROME}1`))).status).toBe(204);
    expect(await kept()).toEqual([
      { session_hash, endpoint: `${CHROME}1`, ...first.shown, added_at: at, seen_at: at },
    ]);

    vi.setSystemTime(at + SECOND);
    const second = await newBrowser();
    const replaced = {
      session_hash,
      endpoint: `${CHROME}2`,
      ...second.shown,
      added_at: at + SECOND,
      seen_at: at + SECOND,
    };
    expect((await post(cookie, subscriptionOf(second, `${CHROME}2`))).status).toBe(204);
    expect(await kept()).toEqual([replaced]);

    vi.setSystemTime(at + 2 * SECOND);
    expect((await post(cookie, subscriptionOf(second, `${CHROME}2`))).status).toBe(204);
    expect(await kept()).toEqual([{ ...replaced, seen_at: at + 2 * SECOND }]);
  });

  // Plan, test 13.
  it("POST /api/push refuses a guest, another site, and an unknown push service", async () => {
    const { cookie } = await signUp("keltz");
    const browser = await newBrowser();
    const chrome = subscriptionOf(browser, `${CHROME}1`);
    expect(await problemOf(await post(null, chrome))).toEqual([401, "signed-out"]);
    expect((await post(cookie, chrome, { Origin: "https://evil.example" })).status).toBe(403);
    const stranger = subscriptionOf(browser, "https://evil.example/x");
    expect(await problemOf(await post(cookie, stranger))).toEqual([400, "push-service"]);
    expect(await problemOf(await post(cookie, {}))).toEqual([400, "malformed"]);
    expect(await kept()).toEqual([]);
  });

  // Plan, test 14.
  it("an endpoint posted under a new sign-in moves to it", async () => {
    const { cookie: a, passkey } = await signUp("keltz");
    const b = await signIn(passkey);
    const subscription = subscriptionOf(await newBrowser(), `${CHROME}1`);
    expect((await post(a, subscription)).status).toBe(204);
    expect((await post(b, subscription)).status).toBe(204);
    expect(await kept()).toMatchObject([
      { session_hash: await sessionHash(b), endpoint: `${CHROME}1` },
    ]);
  });

  // Plan, test 15.
  it("DELETE /api/push removes this sign-in's subscription only", async () => {
    const { cookie: a, passkey } = await signUp("keltz");
    const b = await signIn(passkey);
    await device(a, 1);
    await device(b, 2);
    const remove = () => request("/api/push", { method: "DELETE", cookie: a });
    expect((await remove()).status).toBe(204);
    expect(await kept()).toMatchObject([
      { session_hash: await sessionHash(b), endpoint: `${CHROME}2` },
    ]);
    expect((await remove()).status).toBe(204);
    expect(await endpoints()).toEqual([`${CHROME}2`]);
  });

  // Plan, test 16.
  it("signing out, signing out elsewhere, and deleting the account remove subscriptions", async () => {
    const { cookie: a, passkey } = await signUp("keltz");
    const b = await signIn(passkey);
    const c = await signIn(passkey);
    await device(a, 1);
    await device(b, 2);
    await device(c, 3);

    expect((await request("/api/sign-out", { cookie: a })).status).toBe(204);
    expect(await endpoints()).toEqual([`${CHROME}2`, `${CHROME}3`]);
    expect((await request("/api/sign-out/others", { cookie: b })).status).toBe(204);
    expect(await endpoints()).toEqual([`${CHROME}2`]);
    expect((await request("/api/account", { method: "DELETE", cookie: b })).status).toBe(204);
    expect(await endpoints()).toEqual([]);
  });

  // Plan, test 23.
  it('"Download my data" lists the notification devices', async () => {
    const { cookie } = await signUp("keltz");
    vi.useFakeTimers({ toFake: ["Date"] });
    const at = Date.now();
    const subscription = subscriptionOf(await newBrowser(), `${CHROME}1`);
    expect((await post(cookie, subscription)).status).toBe(204);
    vi.setSystemTime(at + MINUTE);
    expect((await post(cookie, subscription)).status).toBe(204);

    const response = await request("/api/account/data", { method: "GET", cookie });
    expect(response.status).toBe(200);
    expect((await read<AccountData>(response)).notifications).toEqual([
      {
        endpoint: `${CHROME}1`,
        addedAt: new Date(at).toISOString(),
        seenAt: new Date(at + MINUTE).toISOString(),
      },
    ]);
  });
});

describe("sending a notice", () => {
  // Plan, test 17.
  it("notify sends the newest five, each encrypted for its browser, with the notice's TTL and topic", async () => {
    const { cookie, passkey } = await signUp("keltz");
    const id = await idOf("keltz");
    const devices = [await device(cookie, 1)];
    for (let each = 2; each <= 6; each++) devices.push(await device(await signIn(passkey), each));
    for (const [index, { endpoint }] of devices.entries()) {
      await run(
        "UPDATE push_subscriptions SET seen_at = ? WHERE endpoint = ?",
        index + 1,
        endpoint,
      );
    }
    const newest = devices.slice(1);

    await notify(env, id, TURN, NOW);
    expect(pushes.map(({ url }) => url).sort()).toEqual(newest.map(({ endpoint }) => endpoint));
    for (const sent of newest) {
      const push = pushes.find(({ url }) => url === sent.endpoint);
      expect(push?.headers.get("TTL")).toBe("95");
      expect(push?.headers.get("Urgency")).toBe("high");
      expect(push?.headers.get("Topic")).toBe(await topic(ID));
      expect(await noticeIn(push, sent)).toEqual(TURN);
    }

    // An arena notice lives as long as the paired room waits for its players.
    pushes.length = 0;
    const sat: PushNotice = { kind: "sat", room: ID, opponent: null, rated: false };
    await notify(env, id, sat, NOW);
    expect(pushes.map(({ headers }) => headers.get("TTL"))).toEqual(newest.map(() => "60"));
    for (const sent of newest) {
      expect(
        await noticeIn(
          pushes.find(({ url }) => url === sent.endpoint),
          sent,
        ),
      ).toEqual(sat);
    }

    // A turn whose deadline has come still asks for a positive TTL, which Apple requires.
    pushes.length = 0;
    await notify(env, id, { ...TURN, deadline: NOW - SECOND }, NOW);
    expect(pushes.map(({ headers }) => headers.get("TTL"))).toEqual(newest.map(() => "1"));
  });

  // Plan, test 18.
  it("a 404 or 410 removes a subscription, and other failures keep it", async () => {
    const { cookie, passkey } = await signUp("keltz");
    const id = await idOf("keltz");
    await device(cookie, 1);
    for (let each = 2; each <= 5; each++) await device(await signIn(passkey), each);
    for (const [index, status] of [404, 410, 429, 500].entries()) {
      answers.set(`${CHROME}${index + 1}`, () => new Response(null, { status }));
    }
    answers.set(`${CHROME}5`, () => {
      throw new TypeError("Failed to fetch");
    });
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(notify(env, id, TURN, NOW)).resolves.toBeUndefined();
    expect(pushes).toHaveLength(5);
    expect(await endpoints()).toEqual([`${CHROME}3`, `${CHROME}4`, `${CHROME}5`]);
    expect(warned.mock.calls).toEqual(
      expect.arrayContaining([
        ["push: web answered 429"],
        ["push: web answered 500"],
        ["push: web failed: Failed to fetch"],
      ]),
    );

    // Nor does a database that can't be read stop the room or the lobby that sends it.
    const down = new Error("D1 is down");
    const prepare = () => {
      throw down;
    };
    const unread = { ...env, DB: { prepare } } as unknown as Env;
    await expect(notify(unread, id, TURN, NOW)).resolves.toBeUndefined();
    expect(logged).toHaveBeenLastCalledWith(
      expect.objectContaining({
        event: "server-error",
        where: "push",
        message: "Error: D1 is down",
      }),
    );
  });

  // Review: a push service that never answers doesn't hold up the room or the lobby.
  it("a push service that doesn't answer in time is given up on", async () => {
    const { cookie } = await signUp("keltz");
    const id = await idOf("keltz");
    await device(cookie, 1);
    const late = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(late.signal);
    answers.set(
      `${CHROME}1`,
      (signal) =>
        new Promise((_resolve, reject) =>
          signal?.addEventListener("abort", () => reject(signal.reason as Error)),
        ),
    );
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const sending = notify(env, id, TURN, NOW);
    await sentPushes(1);
    expect(timeout).toHaveBeenCalledWith(PUSH_TIMEOUT_MS);
    const gaveUp = new DOMException("The push service took too long", "TimeoutError");
    late.abort(gaveUp);
    await expect(sending).resolves.toBeUndefined();
    expect(warned).toHaveBeenCalledWith("push: web failed: The push service took too long");
    expect(await endpoints()).toEqual([`${CHROME}1`]);
  });

  // Review: a secret that isn't JSON, such as a truncated paste, turns notifications off.
  it("a VAPID key that isn't JSON sends nothing and answers push-off", async () => {
    const { cookie } = await signUp("keltz");
    const id = await idOf("keltz");
    await device(cookie, 1);
    const garbled = { ...env, VAPID_KEY: '{"kty":"EC","crv":"P-256"' } as Env;
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(notify(garbled, id, TURN, NOW)).resolves.toBeUndefined();
    expect(pushes).toEqual([]);
    const off = await apiRoute(
      new Request("https://spirecrown.com/api/push", { headers: withSession(cookie) }),
      garbled,
    );
    expect(off && (await problemOf(off))).toEqual([503, "push-off"]);
  });

  // Plan, test 19.
  it("notify sends nothing to a closed account, an expired sign-in, or without a key", async () => {
    const mod = await moderator("mira");
    const { cookie } = await signUp("keltz");
    const id = await idOf("keltz");
    await device(cookie, 1);
    /** How many requests a notice to keltz sends, on a server with these bindings. */
    const sends = async (bindings: Env = env) => {
      pushes.length = 0;
      await notify(bindings, id, TURN, NOW);
      return pushes.length;
    };
    const expires = (at: number) =>
      run("UPDATE sessions SET expires_at = ? WHERE account_id = ?", at, id);
    expect(await sends()).toBe(1);

    const closed = await act(mod.cookie, { account: id, action: "close", term: "conduct" });
    expect(closed.status).toBe(200);
    expect(await sends()).toBe(0);
    expect((await act(mod.cookie, { account: id, action: "reopen" })).status).toBe(200);
    expect(await sends()).toBe(1);

    await expires(NOW - 1);
    expect(await sends()).toBe(0);
    await expires(NOW + MINUTE);
    expect(await sends()).toBe(1);

    expect(await sends(keyless())).toBe(0);
  });
});

describe("who is away", () => {
  /** A game between these two signed-in players that South, who joined last, begins. */
  async function southBegins(cookies: [string, string]): Promise<Started> {
    for (;;) {
      const game = await startedGame(undefined, cookieHeaders(cookies));
      if (game.syncs[0]?.state.toMove === "south") return game;
      for (const client of game.clients) client.socket.close(1000);
    }
  }

  /** Waits until the room has this many open sockets, as once one has closed. */
  function socketsIn(room: string, count: number): Promise<void> {
    return vi.waitFor(async () => {
      const sockets = await runInDurableObject(
        env.ROOMS.getByName(room),
        (_instance, state) =>
          state.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN).length,
      );
      expect(sockets).toBe(count);
    });
  }

  // Plan, test 20.
  it("a player away from a room hears that their turn began, and one at the board does not", async () => {
    const keltz = await signUp("keltz");
    const mira = await signUp("mira");
    const north = await device(keltz.cookie, "north");
    const south = await device(mira.cookie, "south");
    const { room, players, tokens } = await southBegins([keltz.cookie, mira.cookie]);
    /** This side passes its turn, with `at` commands played, and North, always there, hears it. */
    const pass = async (from: { send: typeof players.south.send }, at: number) => {
      from.send({ type: "command", command: { type: "pass" }, at });
      await players.north.nextOfType("played");
    };

    // Both are at the board as the game begins and as South's first turn ends.
    await pass(players.south, 0);
    players.south.socket.close(1000);
    await players.south.closed;
    await socketsIn(room, 1);
    await pass(players.north, 1);
    await sentPushes(1);

    const record = await runInDurableObject(env.ROOMS.getByName(room), (_instance, state) =>
      state.storage.get<RoomRecord>("room"),
    );
    expect(pushes[0]?.url).toBe(south.endpoint);
    expect(pushes[0]?.headers.get("Topic")).toBe(await topic(room));
    expect(await noticeIn(pushes[0], south)).toEqual({
      kind: "turn",
      room,
      opponent: "keltz",
      deadline: record?.game?.deadline,
    });

    // South comes back and passes: the turn begins for North, who has a subscription and is
    // there. Then South leaves again and North passes, so that a push to North would come first.
    const back = await open(room, { Cookie: mira.cookie });
    back.send({ type: "hello", token: tokens[1] ?? null });
    await back.nextOfType("sync");
    await pass(back, 2);
    back.socket.close(1000);
    await back.closed;
    await socketsIn(room, 1);
    await pass(players.north, 3);
    await sentPushes(2);
    expect(pushes.map(({ url }) => url)).toEqual([south.endpoint, south.endpoint]);
    expect(pushes.map(({ url }) => url)).not.toContain(north.endpoint);
  });

  /**
   * A signed-in player's casual arena, open, whose page then says these things of being hidden;
   * once the lobby has read them, this visitor sits. The room the lobby made for the two.
   */
  async function satAt(owner: string, away: boolean[], sitter: Visitor): Promise<string> {
    const host = await visit(owner);
    host.send({ type: "seek", options: CASUAL });
    const { seek } = await host.nextOfType("seeking");
    for (const each of away) host.send({ type: "away", away: each });
    // The lobby answers a socket in order, so its refusal of this says it has read the rest.
    host.send({ type: "sit", seek: seek.id });
    expect(await host.nextOfType("refused")).toEqual({ type: "refused", reason: "own" });
    sitter.send({ type: "sit", seek: seek.id });
    const [paired] = await Promise.all([host.nextOfType("paired"), sitter.nextOfType("paired")]);
    return paired.room;
  }

  async function visit(cookie: string | null = null): Promise<Visitor> {
    const visitor = await openLobby(undefined, cookie);
    visitors.push(visitor);
    // The first message is always the whole lobby.
    await visitor.nextOfType("lobby");
    return visitor;
  }

  // Plan, test 21.
  it("the lobby tells an away arena owner that someone sat, and not one who is looking", async () => {
    const keltz = await signUp("keltz");
    const mira = await signUp("mira");
    const owner = await device(keltz.cookie, "owner");

    const hidden = await satAt(keltz.cookie, [true], await visit());
    await sentPushes(1);
    expect(pushes[0]?.url).toBe(owner.endpoint);
    expect(pushes[0]?.headers.get("TTL")).toBe("60");
    expect(pushes[0]?.headers.get("Topic")).toBe(await topic(hidden));
    expect(await noticeIn(pushes[0], owner)).toEqual({
      kind: "sat",
      room: hidden,
      opponent: null,
      rated: false,
    });

    // Shown again before the guest sits: nothing. A third arena, hidden, then brings the next
    // push, so that one for the second would have come before it.
    await satAt(keltz.cookie, [true, false], await visit());
    const named = await satAt(keltz.cookie, [true], await visit(mira.cookie));
    await sentPushes(2);
    expect(await noticeIn(pushes[1], owner)).toEqual({
      kind: "sat",
      room: named,
      opponent: "mira",
      rated: false,
    });
  });

  // Plan, test 22.
  it("an away message is answered with nothing and changes no seat, and a guest's isn't kept", async () => {
    const host = await visit();
    host.send({ type: "seek", options: CASUAL });
    const { seek } = await host.nextOfType("seeking");
    host.send({ type: "away", away: false });
    host.send({ type: "away", away: true });
    // Apart from the counts, the next thing the socket hears answers what it sends next.
    host.send({ type: "sit", seek: seek.id });
    let heard: LobbyServerMessage;
    do heard = JSON.parse(await host.nextText()) as LobbyServerMessage;
    while (heard.type === "counts");
    expect(heard).toEqual({ type: "refused", reason: "own" });
    // Review: only a signed-in player is ever told, so the guest's hidden page is kept nowhere.
    const kept = await runInDurableObject(lobbyStub(env), (_instance, state) =>
      state.getWebSockets().map((ws) => (ws.deserializeAttachment() as { away: boolean }).away),
    );
    expect(kept).toContain(false);
    expect(kept).not.toContain(true);

    const second = await openLobby();
    visitors.push(second);
    expect((await second.nextOfType("lobby")).seeks).toEqual([seek]);
    expect(host.socket.readyState).toBe(WebSocket.OPEN);
  });
});
