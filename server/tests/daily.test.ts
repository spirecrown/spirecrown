// Daily games in workerd, with the migrations applied: the routes that start and list them, the
// limit, Quick game, the index each daily room keeps in D1, calling off, the notices, and the
// migration. Each test names the test of the daily games plan it is.
//
// The push services are stood in (push-services.ts). Where the plan leaves a detail open, the
// tests fix this much:
//   - A game whose pushes are counted is one North begins. South joined last, so its socket is
//     the one that began the game, and North is told of the first turn at once.
//   - An arena handed to a sitter is free again ten minutes later.
import { env } from "cloudflare:workers";
import {
  applyD1Migrations,
  reset,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { otherSide } from "@spirecrown/engine";
import type { Side } from "@spirecrown/engine";
import { DAILY_GAMES } from "@spirecrown/protocol";
import type {
  AccountData,
  DailyArenas,
  DailyGames,
  DailyListing,
  DailyStart,
  DailyTurnTime,
  ServerMessage,
} from "@spirecrown/protocol";
import { TEAM } from "../../protocol/tests/helpers";
import { sweep } from "../src/accounts";
import type { RoomRecord } from "../src/room";
import {
  archivedAs,
  cookieHeaders,
  idOf,
  open,
  openLobby,
  problemOf,
  read,
  report,
  request,
  rows,
  run,
  signUp,
  startedGame,
  surrender,
} from "./clients";
import type { Client, Started } from "./clients";
import { drawToken } from "./helpers";
import {
  answers,
  device,
  noticeIn,
  pushes,
  sentPushes,
  standInPushServices,
} from "./push-services";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

interface Asked {
  turnTime: DailyTurnTime;
  arena: boolean;
}

const INVITE: Asked = { turnTime: "day", arena: false };
const ARENA: Asked = { turnTime: "day", arena: true };

// Every room socket a test opens, closed after it.
const sockets: Client[] = [];

standInPushServices();

// Each test starts with no accounts, no rooms, and an empty index.
afterEach(async () => {
  vi.useRealTimers();
  for (const client of sockets.splice(0)) {
    if (client.socket.readyState === WebSocket.OPEN) client.socket.close(1000);
    await client.closed;
  }
  await reset();
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});

/** Asks to start a daily game with this session, and gives the answer. */
function ask(cookie: string | null, body: unknown = INVITE): Promise<Response> {
  return request("/api/daily", { cookie, body });
}

/** The room a daily request gives this session, and as what; the request must succeed. */
async function started(cookie: string, body: Asked = INVITE): Promise<DailyStart> {
  const response = await ask(cookie, body);
  expect(response.ok).toBe(true);
  return read<DailyStart>(response);
}

/** A socket to the room with this session that said hello, and the room as it heard it. */
async function enter(room: string, cookie: string) {
  const client = await open(room, { Cookie: cookie });
  sockets.push(client);
  client.send({ type: "hello", token: null });
  return { client, heard: await client.nextOfType("room") };
}

/** What a room answers a join with: the room, with the seat taken, or its refusal. */
async function answerTo(client: Client) {
  for (;;) {
    const message = JSON.parse(await client.nextText()) as ServerMessage;
    if (message.type === "room" || message.type === "refused") return message;
  }
}

/** Sends this session's join to the room on a new socket: the socket, and the room's answer. */
async function joinAs(room: string, cookie: string) {
  const { client } = await enter(room, cookie);
  client.send({ type: "join", team: TEAM, token: drawToken() });
  return { client, answer: await answerTo(client) };
}

/** A daily game between two signed-in players, in a room the first opened and sits North in. */
async function dailyGame(cookies: [string, string], body: Asked = INVITE): Promise<Started> {
  const { room } = await started(cookies[0], body);
  const game = await startedGame(room, cookieHeaders(cookies));
  sockets.push(...game.clients);
  return game;
}

/** A daily game, as dailyGame starts one, that North begins; a game South begins is ended. */
async function northBegins(cookies: [string, string]): Promise<Started> {
  for (;;) {
    const game = await dailyGame(cookies);
    if (game.syncs[0]?.state.toMove === "north") return game;
    game.players.south.send({ type: "command", command: { type: "surrender" }, at: 0 });
    await archivedAs(game.clients);
    for (const client of game.clients) client.socket.close(1000);
  }
}

/** Closes each socket of the game, and waits until the room has none. */
async function leave({ room, clients }: Started): Promise<void> {
  for (const client of clients) {
    client.socket.close(1000);
    await client.closed;
  }
  await vi.waitFor(async () => {
    const open = await runInDurableObject(
      env.ROOMS.getByName(room),
      (_instance, state) =>
        state.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN).length,
    );
    expect(open).toBe(0);
  });
}

/** The room's record as its storage holds it. */
function recordOf(room: string): Promise<RoomRecord | undefined> {
  return runInDurableObject(env.ROOMS.getByName(room), (_instance, state) =>
    state.storage.get<RoomRecord>("room"),
  );
}

/** The deadline of the room's turn in play. */
async function deadlineOf(room: string): Promise<number> {
  const deadline = (await recordOf(room))?.game?.deadline;
  if (deadline === undefined) throw new Error("the game has not begun");
  return deadline;
}

/** Moves the deadline of the room's turn in play, in its storage. */
function moveDeadline(room: string, deadline: number): Promise<void> {
  return runInDurableObject(env.ROOMS.getByName(room), async (_instance, state) => {
    const record = await state.storage.get<RoomRecord>("room");
    if (!record?.game) throw new Error("the game has not begun");
    record.game.deadline = deadline;
    await state.storage.put("room", record);
  });
}

/** The keys of the room's storage: none once the room is deleted. */
function keysOf(room: string): Promise<string[]> {
  return runInDurableObject(env.ROOMS.getByName(room), async (_instance, state) => [
    ...(await state.storage.list()).keys(),
  ]);
}

interface IndexRow {
  account_id: string;
  opponent_id: string | null;
  begun: number;
  to_move: number;
  deadline: number | null;
}

/** The index rows of a room, the mover's first. */
function indexOf(room: string): Promise<IndexRow[]> {
  return rows<IndexRow>(
    `SELECT account_id, opponent_id, begun, to_move, deadline FROM daily_games
     WHERE room = ? ORDER BY to_move DESC`,
    room,
  );
}

/** Waits until the index says the room's game has begun, for both players. */
function indexedAsBegun(room: string): Promise<void> {
  return vi.waitFor(async () => {
    expect((await indexOf(room)).map(({ begun }) => begun)).toEqual([1, 1]);
  });
}

/** The rooms the index holds for this account. */
async function roomsOf(name: string): Promise<string[]> {
  const held = await rows<{ room: string }>(
    "SELECT room FROM daily_games WHERE account_id = ? ORDER BY room",
    await idOf(name),
  );
  return held.map(({ room }) => room);
}

interface Filler {
  room: string;
  turnTime?: DailyTurnTime;
  arena?: boolean;
  since?: number;
  opponent?: string;
  toMove?: boolean;
  deadline?: number;
}

/** Puts this account in a daily game by SQL: one waiting, or begun against `opponent`. */
async function seat(name: string, game: Filler): Promise<void> {
  const opponent = game.opponent === undefined ? null : await idOf(game.opponent);
  await run(
    `INSERT INTO daily_games
       (account_id, room, turn_time, arena, since, opponent_id, begun, to_move, deadline)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    await idOf(name),
    game.room,
    game.turnTime ?? "day",
    Number(game.arena ?? false),
    game.since ?? Date.now(),
    opponent,
    Number(opponent !== null),
    Number(game.toMove ?? false),
    game.deadline ?? null,
  );
}

/** Puts this account in 19 daily games by SQL, one short of the most. */
async function nearlyFull(name: string): Promise<void> {
  for (let game = 1; game < DAILY_GAMES; game++) await seat(name, { room: `waiting${game}` });
  expect(await roomsOf(name)).toHaveLength(DAILY_GAMES - 1);
}

/** The daily arenas Quick game could seat this session at now, by turn time. */
async function arenasWaiting(cookie: string): Promise<DailyArenas> {
  const response = await request("/api/daily/arenas", { method: "GET", cookie });
  expect(response.status).toBe(200);
  return read<DailyArenas>(response);
}

describe("starting a daily game", () => {
  // Plan, test 19.
  it("POST /api/daily opens an invite room for a signed-in player, and refuses the rest", async () => {
    const { cookie } = await signUp("keltz");
    const response = await ask(cookie);
    expect(response.status).toBe(201);
    const { room, role } = await read<DailyStart>(response);
    expect(role).toBe("host");
    const { heard } = await enter(room, cookie);
    expect(heard.options).toEqual({ turnTime: "day" });

    expect((await ask(null)).status).toBe(401);
    const live = await ask(cookie, { turnTime: "standard", arena: false });
    expect(await problemOf(live)).toEqual([400, "malformed"]);
    expect((await request("/api/rooms", { body: { turnTime: "day" } })).status).toBe(400);
  });

  // Plan, test 23. No arena is seated when A, B, and C ask, a second apart and A first, so each
  // opens its own and then sits in it.
  it("Quick game sits at the oldest arena with the same turn time, or opens one", async () => {
    const cookies: string[] = [];
    for (const name of ["anna", "bram", "cleo", "dara", "enzo", "faye"]) {
      cookies.push((await signUp(name)).cookie);
    }
    const [a = "", b = "", c = "", d = "", e = "", f = ""] = cookies;
    vi.useFakeTimers({ toFake: ["Date"] });
    const at = Date.now();

    const arenas: string[] = [];
    for (const [index, [cookie, turnTime]] of (
      [
        [a, "day"],
        [b, "day"],
        [c, "three-days"],
      ] as const
    ).entries()) {
      vi.setSystemTime(at + index * SECOND);
      const { room, role } = await started(cookie, { turnTime, arena: true });
      expect(role).toBe("host");
      arenas.push(room);
    }
    const [first = "", second = "", third = ""] = arenas;
    for (const [index, cookie] of [a, b, c].entries()) {
      const { answer } = await joinAs(arenas[index] ?? "", cookie);
      expect(answer).toMatchObject({ type: "room", you: "north" });
    }
    // Each arena opens in the index once its room has written that its player sat.
    await vi.waitFor(async () =>
      expect(await arenasWaiting(d)).toEqual({ day: 2, "three-days": 1 }),
    );
    // A player's own arena is not one Quick game seats them at.
    expect(await arenasWaiting(a)).toEqual({ day: 1, "three-days": 1 });

    // A's arena is held for D, who was handed it, so within the minute E is handed B's, and F
    // finds none free.
    vi.setSystemTime(at + 10 * SECOND);
    expect(await started(d, ARENA)).toEqual({ room: first, role: "paired" });
    vi.setSystemTime(at + 20 * SECOND);
    expect(await started(e, ARENA)).toEqual({ room: second, role: "paired" });
    const opened = await ask(f, ARENA);
    expect(opened.status).toBe(201);
    const own = await read<DailyStart>(opened);
    expect(own.role).toBe("host");
    expect([first, second, third]).not.toContain(own.room);

    // Both arenas are free again, and A's is still the oldest: A is handed B's, never its own.
    vi.setSystemTime(at + 10 * MINUTE);
    expect(await started(a, ARENA)).toEqual({ room: second, role: "paired" });

    // A moderator has closed A's account, so D is no longer handed A's arena, nor counts it.
    await run("UPDATE accounts SET closed_at = ? WHERE id = ?", Date.now(), await idOf("anna"));
    vi.setSystemTime(at + 20 * MINUTE);
    expect(await arenasWaiting(d)).toEqual({ day: 1, "three-days": 1 });
    expect(await started(d, ARENA)).toEqual({ room: second, role: "paired" });
  });
});

describe("the limit", () => {
  // Plan, test 20.
  it("joining a daily room takes a slot in the index, and the twenty-first is refused", async () => {
    const keltz = await signUp("keltz");
    const mira = await signUp("mira");
    await nearlyFull("keltz");

    const taken = await started(mira.cookie);
    const seated = await joinAs(taken.room, keltz.cookie);
    expect(seated.answer).toMatchObject({ type: "room", you: "north" });
    const held = await roomsOf("keltz");
    expect(held).toHaveLength(DAILY_GAMES);
    expect(held).toContain(taken.room);

    const free = await started(mira.cookie);
    const refused = await joinAs(free.room, keltz.cookie);
    expect(refused.answer).toEqual({ type: "refused", reason: "daily-limit" });
    expect(await roomsOf("keltz")).toEqual(held);
    const { heard } = await enter(free.room, mira.cookie);
    expect(heard.seats.north.taken).toBe(false);

    expect(await problemOf(await ask(keltz.cookie))).toEqual([409, "daily-limit"]);
  });

  // Plan, test 21.
  it("two joins at once can't pass twenty", async () => {
    const keltz = await signUp("keltz");
    const mira = await signUp("mira");
    await nearlyFull("keltz");
    const rooms = [await started(mira.cookie), await started(mira.cookie)];
    const entered = await Promise.all(rooms.map(({ room }) => enter(room, keltz.cookie)));

    for (const { client } of entered) {
      client.send({ type: "join", team: TEAM, token: drawToken() });
    }
    const answered = await Promise.all(entered.map(({ client }) => answerTo(client)));

    const refusals = answered.filter((answer) => answer.type === "refused");
    expect(refusals).toEqual([{ type: "refused", reason: "daily-limit" }]);
    expect(answered.filter((answer) => answer.type === "room")).toMatchObject([{ you: "north" }]);
    expect(await roomsOf("keltz")).toHaveLength(DAILY_GAMES);
  });

  // Plan, test 22.
  it("a refused join gives its slot back", async () => {
    const keltz = await signUp("keltz");
    const mira = await signUp("mira");
    const wren = await signUp("wren");
    const { room } = await dailyGame([keltz.cookie, mira.cookie]);

    const { answer } = await joinAs(room, wren.cookie);
    expect(answer).toEqual({ type: "refused", reason: "full" });
    await vi.waitFor(async () => expect(await roomsOf("wren")).toEqual([]));
    expect(await roomsOf("keltz")).toEqual([room]);
  });

  // Review: a room opened, or an arena handed out, took no slot until a join, so one account
  // could open rooms without end.
  it("POST /api/daily takes the slot as it opens a room or hands out an arena", async () => {
    const keltz = await signUp("keltz");
    const mira = await signUp("mira");
    await nearlyFull("keltz");
    const { room } = await started(keltz.cookie);
    expect(await roomsOf("keltz")).toContain(room);
    expect(await roomsOf("keltz")).toHaveLength(DAILY_GAMES);
    expect(await problemOf(await ask(keltz.cookie))).toEqual([409, "daily-limit"]);
    expect(await problemOf(await ask(keltz.cookie, ARENA))).toEqual([409, "daily-limit"]);
    expect(await roomsOf("keltz")).toHaveLength(DAILY_GAMES);

    // The host joins the room it opened in the slot it took.
    const host = await joinAs(room, keltz.cookie);
    expect(host.answer).toMatchObject({ type: "room", you: "north" });
    expect(await roomsOf("keltz")).toHaveLength(DAILY_GAMES);

    const wren = await signUp("wren");
    const arena = await started(wren.cookie, ARENA);
    await joinAs(arena.room, wren.cookie);
    await vi.waitFor(async () =>
      expect(await arenasWaiting(mira.cookie)).toEqual({ day: 1, "three-days": 0 }),
    );
    expect(await started(mira.cookie, ARENA)).toEqual({ room: arena.room, role: "paired" });
    expect(await roomsOf("mira")).toEqual([arena.room]);
  });

  // Review: a sitter's slot whose arena someone else took by its link is given back.
  it("an arena's sitter refused a full room gives its slot back", async () => {
    const keltz = await signUp("keltz");
    const mira = await signUp("mira");
    const wren = await signUp("wren");
    const { room } = await started(keltz.cookie, ARENA);
    await joinAs(room, keltz.cookie);
    await vi.waitFor(async () =>
      expect(await started(mira.cookie, ARENA)).toEqual({ room, role: "paired" }),
    );
    expect(await roomsOf("mira")).toEqual([room]);

    const linked = await joinAs(room, wren.cookie);
    expect(linked.answer).toMatchObject({ type: "room", you: "south" });
    const late = await joinAs(room, mira.cookie);
    expect(late.answer).toEqual({ type: "refused", reason: "full" });
    await vi.waitFor(async () => expect(await roomsOf("mira")).toEqual([]));
  });

  // Review: a D1 failure as the slot was taken left the join with no answer.
  it("a join whose slot can't be taken closes the socket, so the page joins again", async () => {
    const keltz = await signUp("keltz");
    const mira = await signUp("mira");
    const { room } = await started(mira.cookie);
    await run("ALTER TABLE daily_games RENAME TO daily_games_away");
    const { client } = await enter(room, keltz.cookie);
    client.send({ type: "join", team: TEAM, token: drawToken() });
    expect(await client.closed).toBe(1011);

    await run("ALTER TABLE daily_games_away RENAME TO daily_games");
    const again = await joinAs(room, keltz.cookie);
    expect(again.answer).toMatchObject({ type: "room", you: "north" });
    expect(await roomsOf("keltz")).toEqual([room]);
  });
});

describe("the index", () => {
  // Plan, test 24.
  it("the index follows the game: begun, each turn, and gone at the end", async () => {
    const keltz = await signUp("keltz");
    const mira = await signUp("mira");
    const ids: Record<Side, string> = { north: await idOf("keltz"), south: await idOf("mira") };
    const game = await dailyGame([keltz.cookie, mira.cookie]);
    const { room, players } = game;
    const first = game.syncs[0]?.state.toMove;
    if (!first) throw new Error("no sync");
    /** Waits until the index holds the two rows of a game in which this side is to move. */
    const indexed = (mover: Side) =>
      vi.waitFor(async () => {
        const deadline = await deadlineOf(room);
        expect(await indexOf(room)).toEqual(
          [mover, otherSide(mover)].map((side) => ({
            account_id: ids[side],
            opponent_id: ids[otherSide(side)],
            begun: 1,
            to_move: Number(side === mover),
            deadline,
          })),
        );
      });

    await indexed(first);
    const began = await deadlineOf(room);

    // The clock stands still but for vi.waitFor, which moves it on by its interval at each try.
    vi.useFakeTimers({ toFake: ["Date"] });
    const passed = Date.now() + HOUR;
    vi.setSystemTime(passed);
    players[first].send({ type: "command", command: { type: "pass" }, at: 0 });
    await players.north.nextOfType("played");
    await indexed(otherSide(first));
    expect(await deadlineOf(room)).toBe(passed + DAY);
    expect(await deadlineOf(room)).not.toBe(began);

    players.north.send({ type: "command", command: { type: "surrender" }, at: 1 });
    const id = await archivedAs(game.clients);
    await vi.waitFor(async () => expect(await indexOf(room)).toEqual([]));
    // A game between two accounts keeps no room in the archive.
    expect(await rows("SELECT room, turn_time FROM games WHERE id = ?", id)).toEqual([
      { room: null, turn_time: "day" },
    ]);
  });

  // Plan, test 25.
  it("calling off a daily room deletes it and frees the slot", async () => {
    const { cookie } = await signUp("keltz");
    const mira = await signUp("mira");
    const { room } = await started(cookie, ARENA);
    const { client, answer } = await joinAs(room, cookie);
    expect(answer).toMatchObject({ type: "room", you: "north" });
    expect(await roomsOf("keltz")).toEqual([room]);
    await vi.waitFor(async () =>
      expect(await arenasWaiting(mira.cookie)).toEqual({ day: 1, "three-days": 0 }),
    );

    client.send({ type: "cancel" });
    expect(await client.nextOfType("cancelled")).toEqual({ type: "cancelled" });
    await client.closed;
    expect(await keysOf(room)).toEqual([]);
    expect(await roomsOf("keltz")).toEqual([]);
    expect(await arenasWaiting(mira.cookie)).toEqual({ day: 0, "three-days": 0 });
  });

  // Review: a slot the room never wrote, as when its join came as the room was deleted, stayed.
  it("the daily sweep deletes the rows no room can still hold", async () => {
    await signUp("keltz");
    await signUp("mira");
    const now = Date.now();
    const waited = now - 15 * DAY;
    await seat("keltz", { room: "gone", since: waited - 1 });
    await seat("keltz", { room: "waiting", since: waited + HOUR });
    await seat("keltz", { room: "ended", opponent: "mira", deadline: now - DAY - 1 });
    await seat("keltz", { room: "late", opponent: "mira", deadline: now - HOUR });
    await sweep(env.DB, now);
    expect(await roomsOf("keltz")).toEqual(["late", "waiting"]);
  });

  // Plan, test 28. The rows are put in by SQL, in an order that isn't the list's.
  it("GET /api/daily lists the player's games, their turn first", async () => {
    const { cookie } = await signUp("keltz");
    await signUp("mira");
    await signUp("wren");
    const now = Date.now();
    const since = now - 3 * DAY;
    const mira = { kind: "account", name: "mira" } as const;
    const wren = { kind: "account", name: "wren" } as const;
    const mine = { turnTime: "day", arena: false, since, begun: true, yourTurn: true } as const;
    const listed: DailyListing[] = [
      { ...mine, room: "oneday", deadline: now + DAY, opponent: wren },
      { ...mine, room: "twodays", turnTime: "three-days", deadline: now + 2 * DAY, opponent: mira },
      { ...mine, room: "theirs", yourTurn: false, deadline: now + HOUR, opponent: mira },
      {
        ...mine,
        room: "arena",
        arena: true,
        begun: false,
        yourTurn: false,
        deadline: null,
        opponent: null,
      },
    ];
    for (const each of [...listed].reverse()) {
      await seat("keltz", {
        room: each.room,
        turnTime: each.turnTime,
        arena: each.arena,
        since: each.since,
        toMove: each.yourTurn,
        ...(each.opponent?.kind === "account" && { opponent: each.opponent.name }),
        ...(each.deadline !== null && { deadline: each.deadline }),
      });
    }

    const response = await request("/api/daily", { method: "GET", cookie });
    expect(response.status).toBe(200);
    expect(await read<DailyGames>(response)).toEqual({ games: listed, limit: 20 });

    expect((await request("/api/daily", { method: "GET" })).status).toBe(401);
  });

  // Review: an arena's slot is open in the arenas only once its player sits, so neither a room
  // its host hasn't joined nor a sitter's slot is handed out or counted.
  it("an arena is open in the index only once its player is seated", async () => {
    const keltz = await signUp("keltz");
    const mira = await signUp("mira");
    const wren = await signUp("wren");
    const { room } = await started(keltz.cookie, ARENA);
    expect(await arenasWaiting(wren.cookie)).toEqual({ day: 0, "three-days": 0 });
    expect((await started(wren.cookie, ARENA)).role).toBe("host");

    await joinAs(room, keltz.cookie);
    await vi.waitFor(async () =>
      expect(await arenasWaiting(mira.cookie)).toEqual({ day: 1, "three-days": 0 }),
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    const at = Date.now();
    expect(await started(mira.cookie, ARENA)).toEqual({ room, role: "paired" });
    // Once the hold has passed, the arena is counted once, for its host, and not for its sitter.
    vi.setSystemTime(at + 10 * MINUTE);
    const [sitter] = await rows<{ arena: number }>(
      "SELECT arena FROM daily_games WHERE room = ? AND account_id = ?",
      room,
      await idOf("mira"),
    );
    expect(sitter).toEqual({ arena: 0 });
    const reader = await signUp("zara");
    expect(await arenasWaiting(reader.cookie)).toEqual({ day: 1, "three-days": 0 });
  });

  // Review: a report needed the seat token, which a device holding a daily seat by its account
  // hasn't got. A report waits for the game's end, as every report does.
  it("a daily player reports their opponent by their account, with no token", async () => {
    const keltz = await signUp("keltz");
    const mira = await signUp("mira");
    const game = await dailyGame([keltz.cookie, mira.cookie]);
    const { room } = game;
    expect((await report(mira.cookie, { room, token: null, reason: "conduct" })).status).toBe(409);
    await surrender(game, "north");
    await archivedAs(game.clients);
    const sent = await report(mira.cookie, { room, token: null, reason: "conduct" });
    expect(sent.status).toBe(201);
    expect(await read(sent)).toEqual({ reportedName: "keltz" });
  });

  // Plan, test 29. A deleted opponent is listed as one (plan, "Protocol", DailyListing).
  it("the daily games are in Download my data, and leave with the account", async () => {
    const keltz = await signUp("keltz");
    const mira = await signUp("mira");
    const { room } = await dailyGame([keltz.cookie, mira.cookie]);
    await indexedAsBegun(room);
    const [row] = await rows<{ since: number }>(
      "SELECT since FROM daily_games WHERE room = ? AND account_id = ?",
      room,
      await idOf("keltz"),
    );
    if (!row) throw new Error("keltz has no row for the game");

    const response = await request("/api/account/data", { method: "GET", cookie: keltz.cookie });
    expect(response.status).toBe(200);
    expect((await read<AccountData>(response)).daily).toEqual([
      { room, turnTime: "day", arena: false, since: new Date(row.since).toISOString() },
    ]);

    // Signing up proved the account just now, so deleting needs no confirmation.
    const deleted = await request("/api/account", { method: "DELETE", cookie: keltz.cookie });
    expect(deleted.status).toBe(204);
    expect(
      await rows("SELECT account_id, opponent_id FROM daily_games WHERE room = ?", room),
    ).toEqual([{ account_id: await idOf("mira"), opponent_id: null }]);
    const mine = await request("/api/daily", { method: "GET", cookie: mira.cookie });
    const { games } = await read<DailyGames>(mine);
    expect(games.map(({ opponent }) => opponent)).toEqual([{ kind: "deleted" }]);
  });

  // Plan, test 31. The game is an arena one, which a live room would list.
  it("a daily room isn't counted or listed in the lobby", async () => {
    /** The games the lobby counts and lists for a socket opened now. */
    const lobby = async () => {
      const visitor = await openLobby();
      const { counts, live } = await visitor.nextOfType("lobby");
      visitor.socket.close(1000);
      await visitor.closed;
      return { games: counts.games, live };
    };
    const keltz = await signUp("keltz");
    const mira = await signUp("mira");
    const before = await lobby();

    const { room } = await started(keltz.cookie, ARENA);
    const host = await joinAs(room, keltz.cookie);
    expect(host.answer).toMatchObject({ type: "room", you: "north" });
    expect(await started(mira.cookie, ARENA)).toEqual({ room, role: "paired" });
    const sitter = await joinAs(room, mira.cookie);
    expect(sitter.answer).toMatchObject({ type: "room", you: "south" });
    await sitter.client.nextOfType("sync");
    await indexedAsBegun(room);

    expect(await lobby()).toEqual(before);
  });
});

describe("a daily game with nobody there", () => {
  // Plan, test 26. North gave no command, so the timer surrenders the game for North.
  it("a daily game survives without a connection and times out by its alarm", async () => {
    const keltz = await signUp("keltz");
    const mira = await signUp("mira");
    const north = await device(keltz.cookie, "north");
    const south = await device(mira.cookie, "south");
    const game = await northBegins([keltz.cookie, mira.cookie]);
    const { room } = game;
    // Games North began are archived on the way, so this game is the one archived after them.
    const keltzId = await idOf("keltz");
    const earlier = JSON.stringify(
      (await rows<{ id: string }>("SELECT id FROM games WHERE north_id = ?", keltzId)).map(
        ({ id }) => id,
      ),
    );
    const thisGame = () =>
      rows<{ id: string; result: string }>(
        "SELECT id, result FROM games WHERE north_id = ? AND id NOT IN (SELECT value FROM json_each(?))",
        keltzId,
        earlier,
      );
    await sentPushes(1);
    await leave(game);
    expect((await recordOf(room))?.game?.state.result).toBeNull();

    // What the archive holds of the room as each later push reaches its push service.
    const archivedWhenTold: number[] = [];
    for (const { endpoint } of [north, south]) {
      answers.set(endpoint, async () => {
        archivedWhenTold.push((await thisGame()).length);
        return new Response(null, { status: 201 });
      });
    }
    await moveDeadline(room, Date.now() - HOUR);
    expect(await runDurableObjectAlarm(env.ROOMS.getByName(room))).toBe(true);

    await sentPushes(3);
    const [archived] = await thisGame();
    if (!archived) throw new Error("the archive doesn't hold the game");
    expect(JSON.parse(archived.result)).toEqual({ kind: "win", winner: "south", by: "surrender" });
    expect(await indexOf(room)).toEqual([]);

    const over = { kind: "over", room, game: archived.id };
    const told = pushes.slice(1);
    const toNorth = told.find(({ url }) => url === north.endpoint);
    const toSouth = told.find(({ url }) => url === south.endpoint);
    expect(await noticeIn(toNorth, north)).toEqual({ ...over, opponent: "mira", outcome: "lost" });
    expect(await noticeIn(toSouth, south)).toEqual({ ...over, opponent: "keltz", outcome: "won" });
    expect(archivedWhenTold).toEqual([1, 1]);
  });

  // Plan, test 27. Four fifths of a one-day turn have passed once an hour of it is left.
  it("each turn of a daily game notifies the mover, and the alarm reminds them", async () => {
    const keltz = await signUp("keltz");
    const mira = await signUp("mira");
    const north = await device(keltz.cookie, "north");
    const south = await device(mira.cookie, "south");
    const { room, players } = await northBegins([keltz.cookie, mira.cookie]);
    await sentPushes(1);
    /** The notice of this kind that the room's turn in play sends, against this opponent. */
    const about = async (kind: "turn" | "hurry", opponent: string) => ({
      kind,
      room,
      opponent,
      deadline: await deadlineOf(room),
    });
    expect(await noticeIn(pushes[0], north)).toEqual(await about("turn", "mira"));

    players.north.send({ type: "command", command: { type: "pass" }, at: 0 });
    await sentPushes(2);
    expect(await noticeIn(pushes[1], south)).toEqual(await about("turn", "keltz"));

    players.south.send({ type: "command", command: { type: "pass" }, at: 1 });
    await sentPushes(3);
    expect(await noticeIn(pushes[2], north)).toEqual(await about("turn", "mira"));

    vi.useFakeTimers({ toFake: ["Date"] });
    await moveDeadline(room, Date.now() + HOUR);
    expect(await runDurableObjectAlarm(env.ROOMS.getByName(room))).toBe(true);
    await sentPushes(4);
    expect(await noticeIn(pushes[3], north)).toEqual(await about("hurry", "mira"));
    expect(pushes[3]?.headers.get("TTL")).toBe(String(HOUR / SECOND));

    // Each push went to the player whose turn it was, never to the one who passed.
    expect(pushes.map(({ url }) => url)).toEqual([
      north.endpoint,
      south.endpoint,
      north.endpoint,
      north.endpoint,
    ]);
  });
});

describe("the migration", () => {
  const INDEXES = [
    "games_by_north",
    "games_by_south",
    "games_by_room",
    "games_expiring",
    "games_with_tokens",
  ];
  const KEPT = ["games", "rating_changes", "game_units"];
  const db = () => env.MIGRATION_DB;

  /** A finished game between the account `a` and a guest, written as the archive writes one. */
  function game(id: string, turnTime: string) {
    return db()
      .prepare(
        `INSERT INTO games (id, room, ended_at, expires_at, rules, turn_time, turns, result,
           north_id, south_id, north_signed, south_signed, north_token, south_token, game, rated)
         VALUES (?, 'k7m2q9xr4t', 1000, NULL, 1, ?, 12, '{"kind":"draw"}',
           'a', NULL, 1, 0, NULL, 'hash', ?, 1)`,
      )
      .bind(id, turnTime, new Uint8Array([31, 139, 8]));
  }

  /** Every row of the tables 0009 must keep, in an order that doesn't change. */
  async function kept() {
    const tables = [];
    for (const table of KEPT) {
      const { results } = await db().prepare(`SELECT * FROM ${table} ORDER BY 1, 2, 3`).all();
      tables.push(results);
    }
    return tables;
  }

  // Plan, test 30. Dropping games would take its rating changes and units with it, by their
  // foreign keys.
  it("0009 widens the turn times and keeps every row that points at a game", async () => {
    const earlier = env.TEST_MIGRATIONS.filter(({ name }) => name < "0009");
    expect(earlier).toHaveLength(8);
    await applyD1Migrations(db(), earlier);
    const games = ["g000000001", "g000000002"];
    await db().batch([
      db().prepare(
        `INSERT INTO accounts (id, name, name_key, look_key, created_at)
         VALUES ('a', 'keltz', 'keltz', 'keltz', 1000)`,
      ),
      game("g000000001", "standard"),
      game("g000000002", "long"),
      ...games.map((id) =>
        db()
          .prepare(
            `INSERT INTO rating_changes (game_id, account_id, at, side, rating_before,
               deviation_before, volatility_before, rating, deviation, volatility)
             VALUES (?, 'a', 1000, 'north', 1500, 500, 0.09, 1600, 400, 0.09)`,
          )
          .bind(id),
      ),
      ...games.flatMap((id) =>
        ["knight", "cleric"].map((unit) =>
          db()
            .prepare("INSERT INTO game_units (game_id, side, unit) VALUES (?, 'north', ?)")
            .bind(id, unit),
        ),
      ),
    ]);
    const before = await kept();
    expect(before.map((table) => table.length)).toEqual([2, 2, 4]);

    // Through 0009 alone: a later migration may add columns to these rows.
    await applyD1Migrations(
      db(),
      env.TEST_MIGRATIONS.filter(({ name }) => name < "0010"),
    );

    expect(await kept()).toEqual(before);
    const { results: indexes } = await db()
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'games'")
      .all<{ name: string }>();
    expect(indexes.map(({ name }) => name)).toEqual(expect.arrayContaining(INDEXES));
    // The sweep clears a game's room once no guest seat's token hash is kept.
    await db().prepare("UPDATE games SET room = NULL WHERE id = 'g000000001'").run();

    await game("g000000003", "day").run();
    await game("g000000004", "three-days").run();
    await expect(game("g000000005", "week").run()).rejects.toThrow(/CHECK constraint/);
    const { results: turnTimes } = await db()
      .prepare("SELECT turn_time FROM games ORDER BY id")
      .all<{ turn_time: string }>();
    expect(turnTimes.map((row) => row.turn_time)).toEqual([
      "standard",
      "long",
      "day",
      "three-days",
    ]);
  });
});
