// The game archive in workerd, with the migrations applied: a room's write to D1 through its
// outbox, the routes that read a game and an account's history, who keeps what, the page's head,
// and the picture. Each test names the test of the game archive plan it is.
import { env, exports } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apply, createGame, otherSide, RULES_VERSION } from "@spirecrown/engine";
import type { Result, Side } from "@spirecrown/engine";
import {
  checkDice,
  commitTo,
  GAME_ID,
  gameFacts,
  newGameId,
  PICTURE,
  pictureAlt,
  RECOVERY_CODES,
  replay,
} from "@spirecrown/protocol";
import type {
  AccountData,
  ArchivedGame,
  GameHistory,
  GameListing,
  Player,
} from "@spirecrown/protocol";
import { DUEL, duelRound, setupOf } from "../../protocol/tests/helpers";
import { sweep } from "../src/accounts";
import { insertGame, readGame } from "../src/archive";
import { withMeta } from "../src/game-page";
import { DAY_MS, GUEST_GAME_MS, RETRY_MS, SEAT_HASH_MS } from "../src/limits";
import type { ArchivedRow, RoomRecord } from "../src/room";
import {
  act,
  archivedAs,
  archivedGame,
  finishedGame,
  idOf,
  MINUTE_LIMITED,
  moderator,
  newAddress,
  ORIGIN,
  problemOf,
  read,
  request,
  rows,
  run,
  signUp,
  startedGame,
} from "./clients";
import type { Client } from "./clients";
import { drawToken, HOUR, ID } from "./helpers";

const GUEST: Player = { kind: "guest" };
const DELETED: Player = { kind: "deleted" };
const SURRENDER = { type: "surrender", side: "south" } as const;

// D1 keeps its rows from one test to the next in a file: each test starts with no accounts and no
// games. A guest game names no account, so deleting the accounts leaves it.
beforeEach(async () => {
  await env.DB.batch(
    ["accounts", "challenges", "retired_names", "games"].map((table) =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

function named(name: string): Player {
  return { kind: "account", name };
}

function gameAt(id: string, headers: Record<string, string> = {}): Promise<Response> {
  return request(`/api/games/${id}`, { method: "GET", headers });
}

/** The game the archive answers for this id, which it must hold. */
async function archived(id: string): Promise<ArchivedGame> {
  const response = await gameAt(id);
  expect(response.status).toBe(200);
  return read<ArchivedGame>(response);
}

interface Stored {
  id: string;
  room: string | null;
  ended_at: number;
  expires_at: number | null;
  north_token: string | null;
  south_token: string | null;
}

/** The archive's rows for this id, without the game itself. */
function stored(id: string): Promise<Stored[]> {
  return rows<Stored>(
    "SELECT id, room, ended_at, expires_at, north_token, south_token FROM games WHERE id = ?",
    id,
  );
}

/** The one row for this id. */
async function storedOne(id: string): Promise<Stored> {
  const [row, ...more] = await stored(id);
  if (!row || more.length > 0) throw new Error(`expected exactly one game ${id}`);
  return row;
}

/** The finished games a room has yet to write. */
function outbox(room: string): Promise<ArchivedRow[]> {
  return runInDurableObject(
    env.ROOMS.getByName(room),
    async (_instance, state) => (await state.storage.get<RoomRecord>("room"))?.unarchived ?? [],
  );
}

/** The keys of everything a room has stored. */
function keysOf(room: string): Promise<string[]> {
  return runInDurableObject(env.ROOMS.getByName(room), async (_instance, state) => [
    ...(await state.storage.list()).keys(),
  ]);
}

/** Moves the clock past a finished room's hour, as the lobby's tests do before its alarm. */
function passTheEnd(): void {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + HOUR + 1);
}

/** The types of what a socket hears, up to and with the first of this type. */
async function heardUntil(client: Client, type: string): Promise<string[]> {
  const types: string[] = [];
  while (types.at(-1) !== type) {
    types.push((JSON.parse(await client.nextText()) as { type: string }).type);
  }
  return types;
}

function guestSeat() {
  return { account: null, token: drawToken() };
}

function accountSeat(account: string) {
  return { account, token: null };
}

/** A row as a room queues one: a game of the DUEL that South surrendered at once, between guests. */
function rowOf(over: Partial<ArchivedRow> = {}): ArchivedRow {
  const setup = setupOf(DUEL, DUEL);
  const final = apply(createGame(setup), SURRENDER).state;
  if (!final.result) throw new Error("the surrender did not end the game");
  return {
    id: newGameId((bytes) => crypto.getRandomValues(new Uint8Array(bytes))),
    room: ID,
    endedAt: Date.now(),
    rules: RULES_VERSION,
    turnTime: "standard",
    turns: final.turn,
    result: final.result,
    seats: { north: guestSeat(), south: guestSeat() },
    setup,
    seed: "a".repeat(64),
    commitment: commitTo("a".repeat(64)),
    record: [{ by: "south", command: SURRENDER, rolls: [] }],
    final,
    ...over,
  };
}

function history(cookie: string | null, before?: string): Promise<Response> {
  const query = before === undefined ? "" : `?before=${before}`;
  return request(`/api/account/games${query}`, { method: "GET", cookie });
}

function deleteAccount(cookie: string): Promise<Response> {
  return request("/api/account", { method: "DELETE", cookie });
}

describe("the room's write to the archive", () => {
  // Plan, test 22. The DUEL's first round draws a roll, so the dice check has something to check.
  it("a finished game is in D1 after its room is gone, and replays to the state the players saw", async () => {
    const { room, clients, players, syncs } = await startedGame(undefined, undefined, DUEL);
    const [sync] = syncs;
    if (!sync) throw new Error("no sync");
    const first = sync.setup.first;
    const sent = [...duelRound(first), { type: "surrender" } as const];
    let last = clients.map(() => sync.state);
    for (const [at, command] of sent.entries()) {
      players[first].send({ type: "command", command, at });
      const played = await Promise.all(clients.map((client) => client.nextOfType("played")));
      last = played.map((message) => message.state);
    }
    const id = await archivedAs(clients);

    passTheEnd();
    expect(await runDurableObjectAlarm(env.ROOMS.getByName(room))).toBe(true);
    expect(await keysOf(room)).toEqual([]);
    vi.useRealTimers();

    const game = await archived(id);
    expect(game.record).toHaveLength(sent.length);
    expect(game.record.some((entry) => entry.rolls.length > 0)).toBe(true);
    expect(replay(game.setup, game.record)).toEqual(game.final);
    expect(last).toEqual([game.final, game.final]);
    expect(game.final.result).toEqual({ kind: "win", winner: otherSide(first), by: "surrender" });
    expect(game.commitment).toBe(sync.commitment);
    expect(checkDice(game.seed, game.commitment, game.record)).toBe(true);
  });

  // Plan, test 23.
  it("both players hear archived once the game is written", async () => {
    const { clients } = await finishedGame();
    const heard = await Promise.all(clients.map((client) => client.nextOfType("archived")));
    const [first] = heard;
    expect(first?.game).toMatch(GAME_ID);
    expect(heard).toEqual([first, first]);
    expect(await stored(first?.game ?? "")).toHaveLength(1);
  });

  // Plan, test 24. A phrase sent after the end is answered after the write was tried, so what
  // comes before it is all the room said about the end.
  it("a failed write stays in the outbox, is tried again, and holds the room until it lands", async () => {
    await run("ALTER TABLE games RENAME TO games_away");
    let away = true;
    try {
      const { room, clients, players } = await finishedGame();
      const stub = env.ROOMS.getByName(room);
      players.north.send({ type: "phrase", phrase: "good-game" });
      expect(await heardUntil(players.north, "phrase")).not.toContain("archived");
      const [queued, ...more] = await outbox(room);
      expect(more).toEqual([]);
      const id = queued?.id ?? "";
      expect(id).toMatch(GAME_ID);

      passTheEnd();
      expect(await runDurableObjectAlarm(stub)).toBe(true);
      expect(await keysOf(room)).toContain("room");
      expect((await outbox(room)).map((row) => row.id)).toEqual([id]);

      await run("ALTER TABLE games_away RENAME TO games");
      away = false;
      expect(await runDurableObjectAlarm(stub)).toBe(true);
      expect(await stored(id)).toHaveLength(1);
      expect(await archivedAs(clients)).toBe(id);

      // The alarm that wrote the game may delete the room itself, or leave it to the next one.
      await runDurableObjectAlarm(stub);
      expect(await keysOf(room)).toEqual([]);
    } finally {
      if (away) await run("ALTER TABLE games_away RENAME TO games");
    }
  });

  // Plan, test 25.
  it("a game written twice is stored once", async () => {
    const row = rowOf();
    await insertGame(env.DB, row);
    await insertGame(env.DB, row);
    expect(await stored(row.id)).toHaveLength(1);
    expect(await rows("SELECT id FROM games")).toHaveLength(1);
  });
});

describe("reading a game", () => {
  // Plan, test 26.
  it("GET /api/games/:id: the game, 404 for none, 400 for a malformed id", async () => {
    const { id, room, syncs } = await archivedGame();
    const [sync] = syncs;
    if (!sync) throw new Error("no sync");
    const response = await gameAt(id);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-cache");
    const game = await read<ArchivedGame>(response);
    const { ended_at: endedAt } = await storedOne(id);
    expect(game).toEqual({
      id,
      endedAt,
      keptUntil: endedAt + GUEST_GAME_MS,
      rules: RULES_VERSION,
      turnTime: "standard",
      turns: sync.state.turn,
      players: { north: GUEST, south: GUEST },
      setup: sync.setup,
      seed: expect.any(String),
      commitment: sync.commitment,
      record: [{ by: "north", command: { type: "surrender", side: "north" }, rolls: [] }],
      // North surrendered, and rule 8.7 destroys every unit of the side that surrenders.
      final: expect.objectContaining({
        units: sync.state.units.filter((unit) => unit.side === "south"),
        result: game.result,
      }),
      result: { kind: "win", winner: "south", by: "surrender" },
    });
    expect(commitTo(game.seed)).toBe(sync.commitment);
    expect((await storedOne(id)).room).toBe(room);

    expect(await problemOf(await gameAt("nope"))).toEqual([400, "malformed"]);
    expect(await problemOf(await gameAt(ID.toUpperCase()))).toEqual([400, "malformed"]);
    expect(await problemOf(await gameAt("0000000000"))).toEqual([404, "no-game"]);
  });

  // Plan, test 27. The rename is a moderator's, as moderation's tests do it.
  it("names are read when the game is read", async () => {
    const keltz = await signUp("keltz");
    const ann = await signUp("ann");
    const { id } = await archivedGame([keltz.cookie, ann.cookie]);
    expect((await archived(id)).players).toEqual({ north: named("keltz"), south: named("ann") });

    const mod = await moderator("mira");
    const account = await idOf("keltz");
    const renamed = await act(mod.cookie, { account, action: "rename", term: "accounts" });
    expect(renamed.status).toBe(200);
    const [row] = await rows<{ name: string }>("SELECT name FROM accounts WHERE id = ?", account);
    const placeholder = row?.name ?? "";
    expect(placeholder).toMatch(/^Player-/);
    expect((await archived(id)).players.north).toEqual(named(placeholder));

    expect((await deleteAccount(ann.cookie)).status).toBe(204);
    expect((await archived(id)).players).toEqual({ north: named(placeholder), south: DELETED });

    const against = await archivedGame([keltz.cookie]);
    expect((await archived(against.id)).players).toEqual({
      north: named(placeholder),
      south: GUEST,
    });
  });

  // Plan, test 35.
  it("ARCHIVE_LIMIT counts reads per address", MINUTE_LIMITED, async () => {
    const row = rowOf();
    await insertGame(env.DB, row);
    const address = newAddress();
    const from = (ip: string) => gameAt(row.id, { "cf-connecting-ip": ip });
    for (let count = 0; count < 60; count++) expect((await from(address)).status).toBe(200);
    expect(await problemOf(await from(address))).toEqual([429, "rate"]);
    expect((await from(newAddress())).status).toBe(200);
  });
});

describe("who keeps what", () => {
  // Plan, test 28.
  it("a guest game is kept for 30 days and an account game is not set to expire", async () => {
    const guests = await archivedGame();
    const row = await storedOne(guests.id);
    expect(row.expires_at).toBe(row.ended_at + GUEST_GAME_MS);
    expect(GUEST_GAME_MS).toBe(30 * DAY_MS);
    expect((await archived(guests.id)).keptUntil).toBe(row.expires_at);

    const keltz = await signUp("keltz");
    const signedIn = await archivedGame([null, keltz.cookie]);
    expect((await storedOne(signedIn.id)).expires_at).toBeNull();
    expect((await archived(signedIn.id)).keptUntil).toBeNull();
  });

  // Plan, test 29.
  it("the daily sweep deletes expired games and nothing else", async () => {
    await signUp("keltz");
    const now = Date.now();
    const expired = rowOf({ endedAt: now - GUEST_GAME_MS - 1 });
    const recent = rowOf({ endedAt: now - DAY_MS });
    const old = rowOf({
      endedAt: now - 2 * 365 * DAY_MS,
      seats: { north: accountSeat(await idOf("keltz")), south: guestSeat() },
    });
    for (const row of [expired, recent, old]) await insertGame(env.DB, row);
    expect(await rows("SELECT id FROM games")).toHaveLength(3);

    await sweep(env.DB, now);

    const left = await rows<{ id: string }>("SELECT id FROM games");
    expect(left.map(({ id }) => id).sort()).toEqual([recent.id, old.id].sort());
  });

  // Plan, test 30. The deletion is right after the sign-up, so the session is fresh.
  it("deleting an account deletes its games against guests and keeps those against accounts", async () => {
    const keltz = await signUp("keltz");
    const ann = await signUp("ann");
    const alone = await archivedGame([keltz.cookie]);
    const shared = await archivedGame([keltz.cookie, ann.cookie]);
    expect((await archived(alone.id)).players).toEqual({ north: named("keltz"), south: GUEST });

    expect((await deleteAccount(keltz.cookie)).status).toBe(204);

    expect(await problemOf(await gameAt(alone.id))).toEqual([404, "no-game"]);
    expect(await stored(alone.id)).toEqual([]);
    const kept = await archived(shared.id);
    expect(kept.players).toEqual({ north: DELETED, south: named("ann") });
    expect(kept.keptUntil).toBeNull();
    expect((await storedOne(shared.id)).expires_at).toBeNull();
  });

  // Plan, test 31. The seat keeps the account until the game ends, but the archive finds none.
  it("a game whose only signed-in player was deleted before it ended is not archived", async () => {
    const keltz = await signUp("keltz");
    const { room, clients, players } = await startedGame(undefined, [{ Cookie: keltz.cookie }, {}]);
    expect((await deleteAccount(keltz.cookie)).status).toBe(204);
    players.south.send({ type: "command", command: { type: "surrender" }, at: 0 });
    await Promise.all(clients.map((client) => client.nextOfType("reveal")));

    await vi.waitFor(async () => {
      expect(await outbox(room)).toEqual([]);
    });
    expect(await rows("SELECT id FROM games WHERE room = ?", room)).toEqual([]);

    const guests = await archivedGame();
    expect(await stored(guests.id)).toHaveLength(1);
    expect(await rows("SELECT id FROM games")).toHaveLength(1);
  });

  // Plan, test 32. A rematch swaps the sides, so the same browser is North, then South.
  it("making an account claims this browser's finished guest games", async () => {
    const { room, clients, tokens, id: first } = await archivedGame();
    for (const client of clients) client.send({ type: "rematch" });
    await Promise.all(clients.map((client) => client.nextOfType("sync")));
    clients[0].send({ type: "command", command: { type: "surrender" }, at: 0 });
    await Promise.all(clients.map((client) => client.nextOfType("reveal")));
    const second = await archivedAs(clients);
    expect(second).not.toBe(first);
    const [mine = "", theirs = ""] = tokens;
    for (const id of [first, second]) {
      const row = await storedOne(id);
      expect(row.north_token).toMatch(/^[0-9a-f]{64}$/);
      expect(row.south_token).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(row)).not.toContain(mine);
      expect(JSON.stringify(row)).not.toContain(theirs);
    }

    const keltz = await signUp("keltz", { seats: [{ room, token: mine }] });
    expect(keltz.kept).toBe(2);

    const wasNorth = await archived(first);
    expect(wasNorth.players).toEqual({ north: named("keltz"), south: GUEST });
    expect(wasNorth.keptUntil).toBeNull();
    const wasSouth = await archived(second);
    expect(wasSouth.players).toEqual({ north: GUEST, south: named("keltz") });
    expect(wasSouth.keptUntil).toBeNull();
    expect(await storedOne(first)).toMatchObject({ expires_at: null, north_token: null });
    expect(await storedOne(second)).toMatchObject({ expires_at: null, south_token: null });

    const ann = await signUp("ann", { seats: [{ room, token: drawToken() }] });
    expect(ann.kept).toBe(0);
    expect((await archived(first)).players.south).toEqual(GUEST);
    expect((await archived(second)).players.north).toEqual(GUEST);
  });

  // The sign-up's other line counts the games in play that now show the name, which a finished
  // room's game no longer is.
  it("a finished game's room is kept with the account, not counted as a game in play", async () => {
    const { room, tokens } = await archivedGame();
    const keltz = await signUp("keltz", { seats: [{ room, token: tokens[0] ?? "" }] });
    expect([keltz.claimed, keltz.kept]).toEqual([0, 1]);
  });

  // A sign-up while the room's write is failing: the account is made whatever the archive does,
  // and the game in the outbox goes to the archive with the account, on the retry still due.
  it("a sign-up while the archive fails makes the account, and its queued game is written with it", async () => {
    await run("ALTER TABLE games RENAME TO games_away");
    let away = true;
    try {
      const { room, tokens } = await finishedGame();
      const stub = env.ROOMS.getByName(room);
      await vi.waitFor(async () => {
        expect(await outbox(room)).toHaveLength(1);
      });

      const keltz = await signUp("keltz", { seats: [{ room, token: tokens[0] ?? "" }] });
      expect([keltz.claimed, keltz.kept]).toEqual([0, 0]);
      expect(keltz.codes).toHaveLength(RECOVERY_CODES);
      const [queued] = await outbox(room);
      expect(queued?.seats.north).toEqual({ account: await idOf("keltz"), token: null });
      const alarm = await runInDurableObject(stub, (_instance, state) => state.storage.getAlarm());
      expect(alarm).toBeLessThanOrEqual(Date.now() + RETRY_MS);

      await run("ALTER TABLE games_away RENAME TO games");
      away = false;
      expect(await runDurableObjectAlarm(stub)).toBe(true);
      const game = await archived(queued?.id ?? "");
      expect(game.players).toEqual({ north: named("keltz"), south: GUEST });
      expect(game.keptUntil).toBeNull();
    } finally {
      if (away) await run("ALTER TABLE games_away RENAME TO games");
    }
  });

  // A browser keeps its seat tokens for SEAT_KEEP_DAYS, so no sign-up can claim with a hash after.
  it("the daily sweep forgets a guest seat's token hash and its room once no browser holds its token", async () => {
    await signUp("keltz");
    const keltz = accountSeat(await idOf("keltz"));
    const now = Date.now();
    const old = rowOf({
      endedAt: now - SEAT_HASH_MS - 1,
      seats: { north: keltz, south: guestSeat() },
    });
    const guests = rowOf({ endedAt: now - SEAT_HASH_MS - 1 });
    const recent = rowOf({ endedAt: now - DAY_MS, seats: { north: keltz, south: guestSeat() } });
    for (const row of [old, guests, recent]) await insertGame(env.DB, row);

    await sweep(env.DB, now);

    for (const row of [old, guests]) {
      expect(await storedOne(row.id)).toMatchObject({
        room: null,
        north_token: null,
        south_token: null,
      });
    }
    expect((await storedOne(guests.id)).expires_at).toBe(guests.endedAt + GUEST_GAME_MS);
    expect(await storedOne(recent.id)).toMatchObject({ room: ID });
    expect((await storedOne(recent.id)).south_token).toMatch(/^[0-9a-f]{64}$/);
  });

  // The room serves only the claim, so a game between two accounts never keeps it.
  it("a game with no guest seat keeps no room", async () => {
    for (const name of ["keltz", "ann"]) await signUp(name);
    const row = rowOf({
      seats: { north: accountSeat(await idOf("keltz")), south: accountSeat(await idOf("ann")) },
    });
    await insertGame(env.DB, row);
    expect(await storedOne(row.id)).toMatchObject({ room: null, north_token: null });
  });
});

describe("an account's history", () => {
  const RESULTS: Result[] = [
    { kind: "win", winner: "north", by: "surrender" },
    { kind: "win", winner: "south", by: "units" },
    { kind: "draw", by: "passes" },
  ];

  function outcomeFor(side: Side, result: Result): GameListing["outcome"] {
    if (result.kind === "draw") return "drew";
    return result.winner === side ? "won" : "lost";
  }

  // Plan, test 33. The 20th and 21st newest games ended at the same time, so the second page
  // begins inside a tie. An opponent's account that no longer exists reads as a deleted player.
  it("the history lists the account's games, newest first, 20 at a time", async () => {
    const keltz = await signUp("keltz");
    await signUp("ann");
    const [me, her] = [await idOf("keltz"), await idOf("ann")];
    const opponents: [ArchivedRow["seats"][Side], Player][] = [
      [guestSeat(), GUEST],
      [accountSeat(her), named("ann")],
      [accountSeat("0".repeat(26)), DELETED],
    ];
    const now = Date.now();
    const expected = new Map<string, GameListing>();
    for (let index = 0; index < 25; index++) {
      const side: Side = index % 2 === 0 ? "north" : "south";
      const result = RESULTS[index % 3];
      const opponent = opponents[Math.floor(index / 3) % 3];
      if (!result || !opponent) throw new Error("no result or opponent");
      const base = rowOf();
      const row: ArchivedRow = {
        ...base,
        endedAt: now - (index === 20 ? 19 : index) * HOUR,
        turnTime: index % 4 === 0 ? "long" : "standard",
        turns: index + 1,
        result,
        final: { ...base.final, result },
        seats: {
          north: side === "north" ? accountSeat(me) : opponent[0],
          south: side === "south" ? accountSeat(me) : opponent[0],
        },
      };
      await insertGame(env.DB, row);
      expected.set(row.id, {
        id: row.id,
        endedAt: row.endedAt,
        side,
        opponent: opponent[1],
        outcome: outcomeFor(side, result),
        turns: row.turns,
        turnTime: row.turnTime,
      });
    }
    // A game the account isn't in stays out of its history.
    await insertGame(env.DB, rowOf({ seats: { north: accountSeat(her), south: guestSeat() } }));

    const response = await history(keltz.cookie);
    expect(response.status).toBe(200);
    const first = await read<GameHistory>(response);
    expect(first.games).toHaveLength(20);
    const last = first.games.at(-1);
    expect(first.next).toBe(`${last?.endedAt}-${last?.id}`);

    const second = await read<GameHistory>(await history(keltz.cookie, first.next ?? ""));
    expect(second.games).toHaveLength(5);
    expect(second.next).toBeNull();

    const listed = [...first.games, ...second.games];
    expect(new Set(listed.map((game) => game.id)).size).toBe(25);
    for (const game of listed) expect(game).toEqual(expected.get(game.id));
    const ends = listed.map((game) => game.endedAt);
    expect(ends).toEqual([...ends].sort((a, b) => b - a));
    expect(ends[19]).toBe(ends[20]);
  });

  // Plan, test 34.
  it("the history needs a session, and a closed account can read it", async () => {
    expect(await problemOf(await history(null))).toEqual([401, "signed-out"]);

    const keltz = await signUp("keltz");
    const { id } = await archivedGame([keltz.cookie]);
    const mod = await moderator("mira");
    const closed = await act(mod.cookie, {
      account: await idOf("keltz"),
      action: "close",
      term: "conduct",
    });
    expect(closed.status).toBe(200);
    const response = await history(keltz.cookie);
    expect(response.status).toBe(200);
    expect((await read<GameHistory>(response)).games.map((game) => game.id)).toEqual([id]);
  });

  // Plan, test 39. North surrenders a finished game, so keltz lost the first and won the second.
  it("the data download lists the account's games without opponents' names", async () => {
    const keltz = await signUp("keltz");
    const ann = await signUp("ann");
    const shared = await archivedGame([keltz.cookie, ann.cookie]);
    const alone = await archivedGame([null, keltz.cookie]);

    const response = await request("/api/account/data", { method: "GET", cookie: keltz.cookie });
    expect(response.status).toBe(200);
    const text = await response.text();
    const { games } = JSON.parse(text) as AccountData;
    const turns = shared.syncs[0]?.state.turn;
    const listing = {
      endedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/),
      turns,
      turnTime: "standard",
      rules: RULES_VERSION,
    };
    expect([...games].sort((a, b) => (a.side < b.side ? -1 : 1))).toEqual([
      {
        ...listing,
        id: shared.id,
        page: `https://spirecrown.com/g/${shared.id}`,
        record: `https://spirecrown.com/api/games/${shared.id}`,
        side: "north",
        opponent: "account",
        outcome: "lost",
      },
      {
        ...listing,
        id: alone.id,
        page: `https://spirecrown.com/g/${alone.id}`,
        record: `https://spirecrown.com/api/games/${alone.id}`,
        side: "south",
        opponent: "guest",
        outcome: "won",
      },
    ]);
    expect(Date.parse(games.find((game) => game.id === shared.id)?.endedAt ?? "")).toBe(
      (await storedOne(shared.id)).ended_at,
    );
    expect(text).not.toContain("ann");
    expect(text).not.toMatch(/surrender|"rolls"|"command"|"setup"/);
  });
});

describe("the game's page and picture", () => {
  const PAGE =
    '<html><head><title>x</title><meta name="description" content="x"></head><body></body></html>';
  const ESCAPES: Record<string, string> = {
    "&quot;": '"',
    "&#34;": '"',
    "&#39;": "'",
    "&lt;": "<",
    "&gt;": ">",
    "&amp;": "&",
  };

  function unescaped(text: string): string {
    return text.replace(/&(quot|#34|#39|lt|gt|amp);/g, (escape) => ESCAPES[escape] ?? escape);
  }

  /** The head `withMeta` writes for this game, on spirecrown.com. */
  async function headFor(game: ArchivedGame): Promise<string> {
    const page = new Response(PAGE, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    const html = await withMeta(page, game, ORIGIN).text();
    const head = /<head>(.*)<\/head>/s.exec(html)?.[1];
    if (head === undefined) throw new Error("the page has no head");
    return head;
  }

  /**
   * Each `<meta>` and `<link>` of a head, as its attributes with their escapes read. A quoted
   * value may hold `>`, which an attribute needn't escape.
   */
  function tagsOf(head: string): Record<string, string>[] {
    const tag = /<(?:meta|link)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*\/?>/g;
    return [...head.matchAll(tag)].map(([, attributes = ""]) =>
      Object.fromEntries(
        [...attributes.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, name = "", value = ""]) => [
          name,
          unescaped(value),
        ]),
      ),
    );
  }

  /** The head's title, with its escapes read. */
  function titleOf(head: string): string {
    const title = /<title>([^<]*)<\/title>/.exec(head)?.[1];
    if (title === undefined) throw new Error("the head has no title of text alone");
    return unescaped(title);
  }

  /** The content of the one tag with this property or name. */
  function metaOf(tags: Record<string, string>[], key: string): string | undefined {
    const found = tags.filter((tag) => tag.property === key || tag.name === key);
    if (found.length !== 1) throw new Error(`expected exactly one ${key} tag: ${found.length}`);
    return found[0]?.content;
  }

  /** The Worker's answer to the method at the path, from an address of its own. */
  function fetched(path: string, method = "GET"): Promise<Response> {
    return exports.default.fetch(new URL(path, ORIGIN), {
      method,
      headers: { "cf-connecting-ip": newAddress() },
    });
  }

  // Plan, test 36. The tags are the Decisions table's.
  it("the page's head names the game for link previews", async () => {
    const keltz = await signUp("keltz");
    const { id } = await archivedGame([keltz.cookie]);
    const game = await readGame(env.DB, id);
    if (!game) throw new Error("the game was not archived");
    const head = await headFor(game);
    const tags = tagsOf(head);

    expect(titleOf(head)).toBe("keltz against Guest | Spirecrown");
    expect(metaOf(tags, "description")).toBe(gameFacts(game));
    expect(tags.filter((tag) => tag.rel === "canonical")).toEqual([
      { rel: "canonical", href: `https://spirecrown.com/g/${id}` },
    ]);
    const expected: Record<string, string> = {
      "og:type": "website",
      "og:site_name": "Spirecrown",
      "og:title": "keltz against Guest",
      "og:description": gameFacts(game),
      "og:url": `https://spirecrown.com/g/${id}`,
      "og:image": `https://spirecrown.com/g/${id}.png`,
      "og:image:type": "image/png",
      "og:image:width": "1200",
      "og:image:height": "630",
      "og:image:alt": pictureAlt(game.final),
      "twitter:card": "summary_large_image",
      "twitter:image:alt": pictureAlt(game.final),
    };
    for (const [key, content] of Object.entries(expected)) {
      expect(metaOf(tags, key), key).toBe(content);
    }

    const sharp = 'x"><script>';
    await run("UPDATE accounts SET name = ? WHERE id = ?", sharp, await idOf("keltz"));
    const renamed = await readGame(env.DB, id);
    if (!renamed) throw new Error("the game was not read");
    expect(renamed.players.north).toEqual(named(sharp));
    const escaped = await headFor(renamed);
    expect(escaped).not.toContain(sharp);
    expect(titleOf(escaped)).toBe(`${sharp} against Guest | Spirecrown`);
    expect(metaOf(tagsOf(escaped), "og:title")).toBe(`${sharp} against Guest`);
    expect(tagsOf(escaped)).toHaveLength(tags.length);
  });

  // Plan, test 37. A PNG begins with its signature and then IHDR, whose first fields are the
  // width and the height, 4 bytes each, from byte 16.
  it("a picture is a 1200 by 630 PNG cached for 10 days", async () => {
    const { id } = await archivedGame();
    const response = await fetched(`/g/${id}.png`);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=864000");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(new TextDecoder().decode(bytes.subarray(12, 16))).toBe("IHDR");
    const header = new DataView(bytes.buffer, bytes.byteOffset);
    // The size the page's og:image:width and og:image:height give, which the sprites are drawn at.
    expect([header.getUint32(16), header.getUint32(20)]).toEqual([PICTURE.width, PICTURE.height]);
    expect(PICTURE).toEqual({ width: 1200, height: 630 });
  });

  // A link checker or a preview's crawler may ask with HEAD first, as for every other page.
  it("a game's picture answers HEAD, and its page and picture refuse other methods", async () => {
    const { id } = await archivedGame();
    const head = await fetched(`/g/${id}.png`, "HEAD");
    expect(head.status).toBe(200);
    expect(head.headers.get("Content-Type")).toBe("image/png");
    expect(await head.text()).toBe("");
    for (const path of [`/g/${id}`, `/g/${id}.png`]) {
      const posted = await fetched(path, "POST");
      expect(posted.status, path).toBe(405);
      expect(posted.headers.get("Allow"), path).toBe("GET, HEAD");
    }
  });

  // Plan, test 38.
  it("a picture of no game, or with a query string, is 404", async () => {
    const { id } = await archivedGame();
    expect((await fetched("/g/0000000000.png")).status).toBe(404);
    expect((await fetched(`/g/${id}.png?x=1`)).status).toBe(404);
    expect((await fetched(`/g/${id}.png`)).status).toBe(200);
  });
});
