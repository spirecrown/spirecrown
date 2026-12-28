import { env, exports } from "cloudflare:workers";
import {
  abortAllDurableObjects,
  applyD1Migrations,
  evictDurableObject,
  reset,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isRoomId } from "@spirecrown/protocol";
import type {
  LobbyClientMessage,
  LobbyServerMessage,
  RatedPlayer,
  SeekOptions,
} from "@spirecrown/protocol";
import { TEAM } from "../../protocol/tests/helpers";
import { COUNTS_MS, HEARTBEAT_MS } from "../src/limits";
import { lobbyStub } from "../src/lobby-object";
import { ACCOUNT_HEADER } from "../src/room-object";
import {
  act,
  cookieHeaders,
  createRoom,
  idOf,
  listen,
  LOBBY,
  MINUTE_LIMITED,
  moderator,
  newAddress,
  open,
  openLobby,
  ORIGIN,
  RATED,
  ratedGame,
  ratedPair,
  request,
  signUp,
  startedGame,
  storedKeys,
  surrender,
} from "./clients";
import { drawToken } from "./helpers";

type Visitor = Awaited<ReturnType<typeof openLobby>>;

// Every lobby socket a test opens, closed after it, since all tests share the one lobby.
const opened: Visitor[] = [];

/** A new lobby socket, with the whole lobby it heard first, as every socket does. */
async function visit(address?: string) {
  const visitor = await openLobby(address);
  opened.push(visitor);
  return { ...visitor, snapshot: await visitor.nextOfType("lobby") };
}

afterEach(async () => {
  vi.useRealTimers();
  for (const visitor of opened.splice(0)) {
    if (visitor.socket.readyState === WebSocket.OPEN) visitor.socket.close(1000);
    await visitor.closed;
  }
  await reset();
  // And what the objects keep in memory, such as when the lobby last sent the counts.
  await abortAllDurableObjects();
  // A finished room writes its game to D1 before it may expire, so the tables reset wiped are
  // made again.
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});

function lobbyAt(headers: Record<string, string>): Promise<Response> {
  return exports.default.fetch(LOBBY, {
    headers: { "cf-connecting-ip": newAddress(), ...headers },
  });
}

/**
 * The first socket in a fresh lobby, once the counts its arrival changed have gone out at the real
 * time, so that the lobby's next alarm is a sweep's, 30 seconds off, and none runs as a test moves
 * the clock.
 */
async function firstVisit() {
  const visitor = await visit();
  expect((await visitor.nextOfType("counts")).counts.players).toBe(1);
  return visitor;
}

/** The counts a socket opened now hears first. */
async function counts() {
  return (await visit()).snapshot.counts;
}

const CASUAL: SeekOptions = { turnTime: "standard", rated: false };
const LONG: SeekOptions = { turnTime: "long", rated: false };

/** Two visitors who sought casual Standard turns and were paired, with the room they were sent. */
async function paired() {
  const [a, b] = [await visit(), await visit()];
  a.send({ type: "seek", options: CASUAL });
  const { seek } = await a.nextOfType("seeking");
  b.send({ type: "seek", options: CASUAL });
  const [toA, toB] = await Promise.all([a.nextOfType("paired"), b.nextOfType("paired")]);
  return { a, b, seek, toA, toB };
}

/** Gives the object behind this stub other bindings, until it is evicted or given them back. */
function rebind(stub: DurableObjectStub, bindings: Partial<Env>): Promise<void> {
  return runInDurableObject(stub, (instance: object) => {
    Object.assign(instance, { env: { ...env, ...bindings } });
  });
}

/** A wait for a fake binding, polled until the test opens it. */
function gate() {
  let opened = false;
  return {
    open() {
      opened = true;
    },
    async pass() {
      while (!opened) await new Promise((resolve) => setTimeout(resolve, 10));
    },
  };
}

describe("the lobby's route", () => {
  it("GET /api/lobby with an allowed Origin opens a socket that first hears the lobby", async () => {
    const visitor = await openLobby();
    opened.push(visitor);
    const first = JSON.parse(await visitor.nextText()) as unknown;
    expect(first).toMatchObject({ type: "lobby", seeks: [], yours: null });
    const { counts: heard } = first as { counts: { players: number } };
    expect(heard.players).toBeGreaterThanOrEqual(1);
  });

  it("GET /api/lobby needs an allowed Origin and an upgrade", async () => {
    expect((await lobbyAt({ Upgrade: "websocket", Origin: "https://evil.example" })).status).toBe(
      403,
    );
    expect((await lobbyAt({ Upgrade: "websocket" })).status).toBe(403);
    const plain = await lobbyAt({ Origin: ORIGIN });
    expect(plain.status).toBe(426);
    expect(await plain.text()).toBe("Expected a WebSocket upgrade.");
  });

  it(
    "the 21st lobby connection in a minute from one address gets 429",
    MINUTE_LIMITED,
    async () => {
      const address = newAddress();
      for (let count = 0; count < 20; count++) await visit(address);
      const refused = await exports.default.fetch(LOBBY, {
        headers: { Upgrade: "websocket", Origin: ORIGIN, "cf-connecting-ip": address },
      });
      expect(refused.status).toBe(429);
      expect(await refused.text()).toBe("Too many lobby connections; try again in a minute.");
    },
  );
});

describe("pairing", () => {
  it("two sockets seeking Standard are paired into one room, and both can join it", async () => {
    const { a, b, toA, toB } = await paired();
    expect(toA).toEqual(toB);
    expect(toA.options).toEqual(CASUAL);
    expect(isRoomId(toA.room)).toBe(true);
    expect(await a.closed).toBe(1000);
    expect(await b.closed).toBe(1000);
    expect(await a.reason).toBe("Paired");

    const { syncs } = await startedGame(toA.room);
    expect(syncs[0]).toEqual(syncs[1]);
  });

  it("players being paired can't seek or sit until their room is made", async () => {
    // The lobby is running, so that it can be given other bindings.
    await visit();
    const made = gate();
    const ROOMS = {
      getByName: (name: string) => ({
        fetch: async (url: string, init: RequestInit) => {
          await made.pass();
          return env.ROOMS.getByName(name).fetch(url, init);
        },
      }),
    } as unknown as Env["ROOMS"];
    await rebind(lobbyStub(env), { ROOMS });
    const [a, b, c] = [await visit(), await visit(), await visit()];
    c.send({ type: "seek", options: LONG });
    const { seek } = await c.nextOfType("seeking");
    a.send({ type: "seek", options: CASUAL });
    await a.nextOfType("seeking");
    b.send({ type: "seek", options: CASUAL });
    // All three hear A's seat taken, and the lobby is waiting for the room.
    await Promise.all([a, b, c].map((visitor) => visitor.nextOfType("closed")));

    a.send({ type: "sit", seek: seek.id });
    b.send({ type: "seek", options: LONG });
    for (const player of [a, b]) {
      expect(await player.nextOfType("refused")).toEqual({ type: "refused", reason: "pairing" });
    }
    made.open();
    const [toA, toB] = await Promise.all([a.nextOfType("paired"), b.nextOfType("paired")]);
    expect(toA.room).toBe(toB.room);
    // C's seat was promised to no one.
    c.send({ type: "cancel" });
    expect(await c.nextOfType("closed")).toEqual({
      type: "closed",
      seek: seek.id,
      why: "cancelled",
    });
    await rebind(lobbyStub(env), {});
  });

  it("a third socket sees the seat open and close", async () => {
    const watcher = await visit();
    const { seek } = await paired();
    expect(await watcher.nextOfType("opened")).toEqual({ type: "opened", seek });
    expect(await watcher.nextOfType("closed")).toEqual({
      type: "closed",
      seek: seek.id,
      why: "taken",
    });
  });

  it("a seat closes when its socket closes", async () => {
    const [a, b] = [await visit(), await visit()];
    a.send({ type: "seek", options: LONG });
    const { seek } = await b.nextOfType("opened");
    a.socket.close(1000);
    expect(await b.nextOfType("closed")).toEqual({ type: "closed", seek: seek.id, why: "left" });
  });

  it("the alarm closes a quiet socket and its seat", async () => {
    const a = await firstVisit();
    a.send({ type: "seek", options: LONG });
    const { seek } = await a.nextOfType("seeking");

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + HEARTBEAT_MS + 1);
    // Heard just now, so only A is quiet; B sees A's seat until the sweep closes it.
    const b = await visit();
    expect(b.snapshot.seeks).toEqual([seek]);
    expect(await runDurableObjectAlarm(lobbyStub(env))).toBe(true);
    expect(await a.closed).toBe(1001);
    expect(await a.reason).toBe("No heartbeat");
    expect(await b.nextOfType("closed")).toEqual({ type: "closed", seek: seek.id, why: "left" });
  });

  // Review: a quiet owner's seat was hidden but left open until the alarm, so a seek with the
  // same options opened a second seat beside it, and the two never paired.
  it("a message sweeps first: a quiet owner's seat closes, and a seek opens its own", async () => {
    const a = await firstVisit();
    a.send({ type: "seek", options: CASUAL });
    const { seek } = await a.nextOfType("seeking");

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + HEARTBEAT_MS + 1);
    const b = await visit();
    b.send({ type: "seek", options: CASUAL });
    expect(JSON.parse(await b.nextText())).toEqual({ type: "closed", seek: seek.id, why: "left" });
    expect(JSON.parse(await b.nextText())).toMatchObject({ type: "seeking" });
    expect(await a.closed).toBe(1001);
  });

  it("after evictDurableObject the lobby keeps its seats and pairs", async () => {
    const a = await visit();
    a.send({ type: "seek", options: CASUAL });
    await a.nextOfType("seeking");
    await evictDurableObject(lobbyStub(env), { webSockets: "hibernate" });

    const b = await visit();
    b.send({ type: "seek", options: CASUAL });
    const [toA, toB] = await Promise.all([a.nextOfType("paired"), b.nextOfType("paired")]);
    expect(toA.room).toBe(toB.room);
  });

  it("a paired room nobody joins expires after 60 seconds", async () => {
    const { toA } = await paired();
    const room = env.ROOMS.getByName(toA.room);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 60_001);
    expect(await runDurableObjectAlarm(room)).toBe(true);
    expect(await storedKeys(room)).toEqual([]);
  });
});

/** A lobby binding whose every report fails. */
const AWAY = {
  getByName: () => ({
    report: async () => {
      throw new Error("The lobby is away.");
    },
  }),
} as unknown as Env["LOBBY"];

describe("failures", () => {
  it("a room that can't be made refuses both players unavailable, and they stay", async () => {
    // The lobby is running, so that it can be given other bindings.
    await visit();
    const ROOMS = {
      getByName: () => ({ fetch: async () => new Response(null, { status: 500 }) }),
    } as unknown as Env["ROOMS"];
    await rebind(lobbyStub(env), { ROOMS });
    const [a, b] = [await visit(), await visit()];
    a.send({ type: "seek", options: CASUAL });
    await a.nextOfType("seeking");
    b.send({ type: "seek", options: CASUAL });
    for (const visitor of [a, b]) {
      expect(await visitor.nextOfType("refused")).toEqual({
        type: "refused",
        reason: "unavailable",
      });
      expect(visitor.socket.readyState).toBe(WebSocket.OPEN);
    }
    a.send({ type: "seek", options: LONG });
    await a.nextOfType("seeking");
    await rebind(lobbyStub(env), {});
  });

  it("a slow lobby doesn't hold up the room's replies", async () => {
    const room = await createRoom();
    const stub = env.ROOMS.getByName(room);
    const answered = gate();
    let reported = false;
    const SLOW = {
      getByName: () => ({
        report: async () => {
          await answered.pass();
          reported = true;
        },
      }),
    } as unknown as Env["LOBBY"];
    await rebind(stub, { LOBBY: SLOW });
    const { syncs } = await startedGame(room);
    expect(syncs).toHaveLength(2);
    expect(reported).toBe(false);

    answered.open();
    await vi.waitFor(() => {
      expect(reported).toBe(true);
    });
    await rebind(stub, {});
  });

  it("a report that fails is sent again by the room's alarm 10 seconds later", async () => {
    const room = await createRoom();
    const stub = env.ROOMS.getByName(room);
    await rebind(stub, { LOBBY: AWAY });
    const before = Date.now();
    await startedGame(room);
    const [alarm, reported] = await runInDurableObject(stub, async (_instance, state) => [
      await state.storage.getAlarm(),
      await state.storage.get("reported"),
    ]);
    expect(alarm).toBeGreaterThanOrEqual(before + 10_000);
    expect(alarm).toBeLessThan(before + 60_000);
    expect(reported).toBeUndefined();
    expect((await counts()).games).toBe(0);

    await rebind(stub, {});
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect((await counts()).games).toBe(1);
  });

  it("forgetting a push address the service calls gone keeps a failed report's retry", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response(null, { status: 410 }));
    try {
      const room = await createRoom();
      const stub = env.ROOMS.getByName(room);
      await rebind(stub, { LOBBY: AWAY });
      const { players, first } = await startedGame(room);
      const target = { service: "apns-sandbox", token: "a1b2c3d4" } as const;
      const seat = () =>
        runInDurableObject(stub, async (_instance, state) => {
          const record = await state.storage.get<{ seats: Record<string, { push: unknown }> }>(
            "room",
          );
          return record?.seats[first]?.push;
        });
      players[first].send({ type: "push", target });
      await vi.waitFor(async () => expect(await seat()).toEqual(target));

      // Away, the player is sent a push, its address is gone, and the room saves forgetting it.
      players[first].socket.close(1000);
      await vi.waitFor(async () => expect(await seat()).toBeNull());
      const alarm = await runInDurableObject(stub, (_instance, state) => state.storage.getAlarm());
      expect(alarm).toBeLessThanOrEqual(Date.now() + 10_000);
    } finally {
      spy.mockRestore();
    }
  });

  it("an expired room whose last report failed is deleted only once the lobby knows", async () => {
    const game = await startedGame();
    const stub = env.ROOMS.getByName(game.room);
    await rebind(stub, { LOBBY: AWAY });
    await surrender(game);
    expect((await counts()).games).toBe(1);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 60 * 60 * 1000 + 1);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await storedKeys(stub)).toEqual(["reported", "room"]);

    await rebind(stub, {});
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await storedKeys(stub)).toEqual([]);
    expect((await counts()).games).toBe(0);
  });
});

describe("the counts", () => {
  it("the games count follows a room from start to end", async () => {
    expect((await counts()).games).toBe(0);
    const game = await startedGame();
    const before = await counts();
    expect(before.games).toBe(1);
    expect(before.players).toBeGreaterThanOrEqual(2 + 2);

    await surrender(game);
    expect((await counts()).games).toBe(0);
  });

  it("the games count survives eviction", async () => {
    await startedGame();
    await evictDurableObject(lobbyStub(env), { webSockets: "hibernate" });
    expect((await counts()).games).toBe(1);
  });

  // Review: every new instance counted the counts as changed, so each wake from an eviction sent
  // them unchanged to everyone 10 seconds later, an extra wake-up each time.
  it("after an eviction the counts go out only if they changed before it", async () => {
    const lobby = lobbyStub(env);
    const a = await firstVisit();
    // A second socket changes them, and they are due 10 seconds after they last went out.
    await visit();
    await evictDurableObject(lobby, { webSockets: "hibernate" });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 10_000);
    expect(await runDurableObjectAlarm(lobby)).toBe(true);
    expect((await a.nextOfType("counts")).counts.players).toBe(2);

    // Nothing changed since, so a new instance sets only the next sweep.
    await evictDurableObject(lobby, { webSockets: "hibernate" });
    vi.setSystemTime(Date.now() + 30_000);
    expect(await runDurableObjectAlarm(lobby)).toBe(true);
    const alarm = await runInDurableObject(lobby, (_instance, state) => state.storage.getAlarm());
    expect(alarm).toBe(Date.now() + 30_000);
  });

  it("a report sent twice counts once", async () => {
    await runInDurableObject(lobbyStub(env), async (instance) => {
      await instance.report("k7m2q9xr4t", ARENA);
      await instance.report("k7m2q9xr4t", ARENA);
    });
    expect((await counts()).games).toBe(1);
  });
});

/** An arena game with Standard turns, as its room reports it. */
const ARENA = { options: CASUAL, listed: true } as const;

/**
 * The live games a socket opened now hears first, with the counts and who the lobby takes it for:
 * a guest, or the player signed in with this cookie.
 */
async function welcome(cookie: string | null = null) {
  const visitor = await openLobby(undefined, cookie);
  opened.push(visitor);
  return visitor.nextOfType("lobby");
}

/** Runs the lobby's alarm once the counts may go out again. */
async function sendCounts(): Promise<void> {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + COUNTS_MS);
  await runDurableObjectAlarm(lobbyStub(env));
}

describe("the live games", () => {
  it("an arena game in play is listed for watching, and leaves the list when it ends", async () => {
    const { toA } = await paired();
    const { players, syncs } = await startedGame(toA.room);
    const third = await visit();
    const live = [{ room: toA.room, options: CASUAL }];
    await vi.waitFor(async () => {
      expect((await welcome()).live).toEqual(live);
    });
    await sendCounts();
    expect(await third.nextOfType("counts")).toMatchObject({ live });

    const first = syncs[0]?.state.toMove;
    if (!first) throw new Error("no sync");
    players[first].send({ type: "command", command: { type: "surrender" }, at: 0 });
    await players.north.nextOfType("reveal");
    await vi.waitFor(async () => {
      expect((await welcome()).live).toEqual([]);
    });
    await sendCounts();
    expect(await third.nextOfType("counts")).toMatchObject({ live: [] });
  });

  it("an invite game in play is counted but never listed", async () => {
    await startedGame();
    const third = await visit();
    await vi.waitFor(async () => {
      expect((await welcome()).counts.games).toBe(1);
    });
    await sendCounts();
    expect(await third.nextOfType("counts")).toMatchObject({ counts: { games: 1 }, live: [] });
  });

  it("the list holds the 15 newest arena games, newest first", async () => {
    const rooms = Array.from(
      { length: 16 },
      (_v, index) => `room${String(index).padStart(6, "0")}`,
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    await runInDurableObject(lobbyStub(env), async (instance) => {
      for (const room of rooms) {
        vi.setSystemTime(Date.now() + 1000);
        await instance.report(room, ARENA);
      }
    });
    const { live } = await welcome();
    expect(live.map(({ room }) => room)).toEqual(rooms.slice(1).reverse());
  });

  it("a new lobby socket's first message lists the live games", async () => {
    await runInDurableObject(lobbyStub(env), (instance) => instance.report("k7m2q9xr4t", ARENA));
    expect((await welcome()).live).toEqual([{ room: "k7m2q9xr4t", options: ARENA.options }]);
  });

  it("a game stored as in play before games were listed is counted and not listed", async () => {
    await runInDurableObject(lobbyStub(env), (_instance, state) =>
      state.storage.put("playing:k7m2q9xr4t", true),
    );
    const { counts: heard, live } = await welcome();
    expect(heard.games).toBe(1);
    expect(live).toEqual([]);
  });
});

describe("the lobby's limits", () => {
  it("a lobby holding 10,000 sockets answers 503", async () => {
    await visit();
    const response = await runInDurableObject(lobbyStub(env), async (instance, state) => {
      const full = Array.from({ length: 10_000 }, () => ({ readyState: WebSocket.OPEN }));
      Object.assign(state, { getWebSockets: () => full });
      try {
        return await instance.fetch(new Request(LOBBY));
      } finally {
        Reflect.deleteProperty(state, "getWebSockets");
      }
    });
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("The lobby is full right now; try again in a minute.");
  });

  it("a 21st lobby socket open at once from one address gets 429", async () => {
    // Twenty are as many as one address may open in a minute, so the 21st goes to the lobby
    // itself, past the Worker's limit on new connections.
    const address = newAddress();
    const first = await visit(address);
    for (let count = 1; count < 20; count++) await visit(address);
    const toLobby = () =>
      lobbyStub(env).fetch(LOBBY, {
        headers: { Upgrade: "websocket", Origin: ORIGIN, "cf-connecting-ip": address },
      });
    const refused = await toLobby();
    expect(refused.status).toBe(429);
    expect(await refused.text()).toBe(
      "Too many lobby connections from this address; close one first.",
    );

    first.socket.close(1000);
    await first.closed;
    const again = listen<LobbyServerMessage, LobbyClientMessage>(await toLobby());
    opened.push(again);
    expect(await again.nextOfType("lobby")).toMatchObject({ type: "lobby" });
  });

  it("a message that tells no one else reads only the caller's socket and those holding a seat", async () => {
    const [a, b] = [await visit(), await visit()];
    a.send({ type: "seek", options: LONG });
    const { seek } = await b.nextOfType("opened");
    let reads = 0;
    await runInDurableObject(lobbyStub(env), async (_instance, state) => {
      // No alarm runs while reads are counted.
      await state.storage.deleteAlarm();
      const all = state.getWebSockets.bind(state);
      Object.assign(state, {
        getWebSockets: (tag?: string) => {
          reads += 1;
          return all(tag);
        },
      });
    });
    b.send({ type: "sit", seek: "zzzzzzzz" });
    expect(await b.nextOfType("refused")).toEqual({ type: "refused", reason: "gone" });
    await runInDurableObject(lobbyStub(env), (_instance, state) => {
      Reflect.deleteProperty(state, "getWebSockets");
    });
    expect(reads).toBe(0);

    // The seat was read all the same.
    b.send({ type: "sit", seek: seek.id });
    await Promise.all([a.nextOfType("paired"), b.nextOfType("paired")]);
  });

  it("a lobby message over 4 KiB closes the socket with 1009, one unreadable is refused malformed, and the 21st in 10 seconds is refused rate", async () => {
    const big = await visit();
    big.send("x".repeat(4 * 1024 + 1));
    expect(await big.closed).toBe(1009);

    const unreadable = await visit();
    unreadable.send(JSON.stringify({ type: "seek", options: { turnTime: "blitz" } }));
    expect(await unreadable.nextOfType("refused")).toEqual({
      type: "refused",
      reason: "malformed",
    });

    const busy = await visit();
    for (let sent = 0; sent < 21; sent++) busy.send({ type: "cancel" });
    expect(await busy.nextOfType("refused")).toEqual({ type: "refused", reason: "rate" });
    expect(busy.socket.readyState).toBe(WebSocket.OPEN);
  });
});

// The ratings plan's tests 21 to 23, each named by its number: the lobby knows who is signed in,
// makes a rated room for the two accounts it paired, and lists which games in play are rated.
describe("rated arenas", () => {
  /** A new account as its rated seat shows it: 1500, and provisional. */
  const FRESH = { rating: 1500, provisional: true };

  // Plan, test 21. The Worker names the socket's account from its session, as it does for a room,
  // so a header the client sent itself names no one.
  it("a signed-in lobby socket hears its own name and rating first; a guest and a closed account hear null", async () => {
    const keltz = await signUp("keltz");
    const signedIn = await openLobby(undefined, keltz.cookie);
    opened.push(signedIn);
    const you: RatedPlayer = { name: "keltz", rating: FRESH };
    expect(JSON.parse(await signedIn.nextText())).toMatchObject({ type: "lobby", you });

    expect((await welcome()).you).toBeNull();
    const forged = listen<LobbyServerMessage, LobbyClientMessage>(
      await lobbyAt({
        Upgrade: "websocket",
        Origin: ORIGIN,
        [ACCOUNT_HEADER]: JSON.stringify({ id: await idOf("keltz"), ...you }),
      }),
    );
    opened.push(forged);
    expect((await forged.nextOfType("lobby")).you).toBeNull();

    const mod = await moderator("wren");
    const closed = await act(mod.cookie, {
      account: await idOf("keltz"),
      action: "close",
      term: "conduct",
    });
    expect(closed.status).toBe(200);
    expect((await welcome(keltz.cookie)).you).toBeNull();
    expect((await welcome(mod.cookie)).you).toEqual({ name: "wren", rating: FRESH });
  });

  // Plan, test 22. The strangers come while both seats are free, so that nothing but the room's
  // two accounts keeps them out.
  it("two signed-up players seeking Rated are paired into a rated room that takes only them", async () => {
    const { room, options, cookies } = await ratedPair();
    expect(options).toEqual(RATED);
    expect(isRoomId(room)).toBe(true);

    const wren = await signUp("wren");
    for (const headers of [{ Cookie: wren.cookie }, {}]) {
      const stranger = await open(room, headers);
      stranger.send({ type: "hello", token: null });
      expect(await stranger.nextOfType("room")).toMatchObject({ rated: true, you: null });
      stranger.send({ type: "join", team: TEAM, token: drawToken() });
      expect(await stranger.nextOfType("refused")).toEqual({
        type: "refused",
        reason: "rated-seat",
      });
      stranger.socket.close(1000);
    }

    const { players, tokens, syncs } = await startedGame(room, cookieHeaders(cookies));
    expect(syncs[0]).toEqual(syncs[1]);
    players.north.send({ type: "hello", token: tokens[0] ?? null });
    expect(await players.north.nextOfType("room")).toMatchObject({
      phase: "playing",
      you: "north",
      rated: true,
      delayed: true,
      seats: {
        north: { taken: true, name: "keltz", rating: FRESH },
        south: { taken: true, name: "mira", rating: FRESH },
      },
    });
  });

  // The review: the lobby read the account only as the socket opened, so a player who signed out
  // in another tab could still seek a rated game, which the room then refused.
  it("a session ended while the socket is open counts at the next seek", async () => {
    const keltz = await signUp("keltz");
    const visitor = await openLobby(undefined, keltz.cookie);
    opened.push(visitor);
    expect((await visitor.nextOfType("lobby")).you).toEqual({ name: "keltz", rating: FRESH });

    expect((await request("/api/sign-out", { cookie: keltz.cookie })).ok).toBe(true);
    visitor.send({ type: "seek", options: RATED });
    expect(await visitor.nextOfType("refused")).toEqual({ type: "refused", reason: "signed-out" });
    visitor.send({ type: "seek", options: CASUAL });
    expect((await visitor.nextOfType("seeking")).seek).toMatchObject({ options: CASUAL });
  });

  // The review: the session is read while the lobby holds every other event, and a read that
  // threw there would reset the one lobby, closing every socket in it.
  it("a session that can't be read keeps the account the socket holds", async () => {
    const keltz = await signUp("keltz");
    const visitor = await openLobby(undefined, keltz.cookie);
    opened.push(visitor);
    await visitor.nextOfType("lobby");
    const other = await visit();

    await env.DB.exec("ALTER TABLE sessions RENAME TO sessions_away");
    visitor.send({ type: "seek", options: RATED });
    expect((await visitor.nextOfType("seeking")).seek).toMatchObject({ options: RATED });
    expect(other.socket.readyState).toBe(WebSocket.OPEN);
  });

  // Plan, test 23.
  it("the live list says which games are rated", async () => {
    const rated = await ratedGame();
    const casual = await paired();
    await startedGame(casual.toA.room);
    await vi.waitFor(async () => {
      const { live } = await welcome();
      expect(live).toHaveLength(2);
      expect(live).toContainEqual({ room: rated.room, options: RATED });
      expect(live).toContainEqual({ room: casual.toA.room, options: CASUAL });
    });
  });
});
