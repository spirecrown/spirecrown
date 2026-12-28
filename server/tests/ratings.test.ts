// Ratings in workerd, with the migrations applied: the archive's write that changes both ratings
// with the game, what the players and the spectators hear of it, which games change none, and
// what a deleted account leaves. Each test names the test of the ratings plan it is.
import { env } from "cloudflare:workers";
import { runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Result, Side } from "@spirecrown/engine";
import { GAME_ID } from "@spirecrown/protocol";
import type {
  ArchivedGame,
  Glicko,
  RatingChange,
  RatingOutcome,
  RatingView,
} from "@spirecrown/protocol";
import { insertGame } from "../src/archive";
import { rateGame, START } from "../src/glicko";
import type { Rated } from "../src/glicko";
import {
  accountSeat,
  bothMove,
  cookieHeaders,
  heardArchived,
  idOf,
  openWatcher,
  playedOut,
  ratedAndArchived,
  ratedGame,
  read,
  request,
  rowOf,
  rows,
  run,
  signUp,
  startedGame,
} from "./clients";

const SIDES = ["north", "south"] as const;
/** Who holds each side of a rated game, as `ratedGame` seats them. */
const NAMES: Record<Side, string> = { north: "keltz", south: "mira" };
const NORTH_WON: Result = { kind: "win", winner: "north", by: "surrender" };
/** An account that has never been rated, and how its rating reads. */
const FRESH: Rated = { ...START, ratedAt: null };
const UNRATED = { ...START, rated_at: null };
const FRESH_VIEW: RatingView = { rating: 1500, provisional: true };
/** What two new players' first rated game, won by North, shows of each rating. */
const FIRST_GAME: Record<Side, RatingChange> = {
  north: { before: FRESH_VIEW, after: { rating: 1742, provisional: true } },
  south: { before: FRESH_VIEW, after: { rating: 1258, provisional: true } },
};

// D1 keeps its rows from one test to the next in a file: each test starts with no accounts and no
// games, and so, by their foreign keys, with no rating changes.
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

interface Rating extends Glicko {
  rated_at: number | null;
}

/** The rating the account with this name has in D1. */
async function ratingOf(name: string): Promise<Rating> {
  const [row] = await rows<Rating>(
    "SELECT rating, deviation, volatility, rated_at FROM accounts WHERE name = ?",
    name,
  );
  if (!row) throw new Error(`no account ${name}`);
  return row;
}

interface Change extends Glicko {
  account_id: string;
  at: number;
  side: Side;
  rating_before: number;
  deviation_before: number;
  volatility_before: number;
}

/** The rating changes D1 holds for this game, or for every game, North's first. */
function changesOf(game?: string): Promise<Change[]> {
  const columns =
    "account_id, at, side, rating_before, deviation_before, volatility_before, rating, " +
    "deviation, volatility";
  return game === undefined
    ? rows<Change>(`SELECT ${columns} FROM rating_changes ORDER BY side`)
    : rows<Change>(`SELECT ${columns} FROM rating_changes WHERE game_id = ? ORDER BY side`, game);
}

/** The change row a side's account gets for a game that ended at `at`. */
async function changeOf(
  side: Side,
  at: number,
  { before, after }: { before: Glicko; after: Glicko },
): Promise<Change> {
  return {
    account_id: await idOf(NAMES[side]),
    at,
    side,
    rating_before: before.rating,
    deviation_before: before.deviation,
    volatility_before: before.volatility,
    ...after,
  };
}

/** Whether the archive holds each game as one that changed ratings, oldest first. */
async function ratedMarks(): Promise<number[]> {
  const games = await rows<{ rated: number }>("SELECT rated FROM games ORDER BY ended_at");
  return games.map((game) => game.rated);
}

async function archived(id: string): Promise<ArchivedGame> {
  const response = await request(`/api/games/${id}`, { method: "GET" });
  expect(response.status).toBe(200);
  return read<ArchivedGame>(response);
}

function deleteAccount(cookie: string | undefined): Promise<Response> {
  return request("/api/account", { method: "DELETE", cookie: cookie ?? null });
}

/**
 * keltz and mira signed up, and the row a rated room queues for their game: each passed a turn,
 * and South surrendered.
 */
async function ratedRow() {
  await signUp(NAMES.north);
  await signUp(NAMES.south);
  return rowOf(
    {
      rated: true,
      seats: {
        north: accountSeat(await idOf(NAMES.north)),
        south: accountSeat(await idOf(NAMES.south)),
      },
    },
    [{ type: "pass" }, { type: "pass" }],
  );
}

/** The database, with this statement run once, just before its first batch is. */
function racing(sql: string, ...values: unknown[]): D1Database {
  let raced = false;
  return new Proxy(env.DB, {
    get(target, key) {
      if (key === "batch") {
        return async (statements: D1PreparedStatement[]) => {
          if (!raced) {
            raced = true;
            await run(sql, ...values);
          }
          return target.batch(statements);
        };
      }
      const value: unknown = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

describe("a rated game's write", () => {
  // Plan, test 28. A batch is one transaction, so the game, both changes, and both ratings are
  // there together.
  it("a rated game changes both ratings and archives the game in one write", async () => {
    const { id } = await ratedAndArchived();
    const [game, ...more] = await rows<{ rated: number; ended_at: number }>(
      "SELECT rated, ended_at FROM games WHERE id = ?",
      id,
    );
    if (!game) throw new Error("the game is not in the archive");
    expect(more).toEqual([]);
    expect(game.rated).toBe(1);

    const at = game.ended_at;
    const wanted = rateGame({ north: FRESH, south: FRESH }, NORTH_WON, at);
    expect(wanted.north.after.rating).toBeCloseTo(1741.62, 1);
    expect(wanted.south.after.rating).toBeCloseTo(1258.38, 1);
    for (const side of SIDES) {
      expect(wanted[side].before).toEqual(START);
      expect(await ratingOf(NAMES[side])).toEqual({ ...wanted[side].after, rated_at: at });
    }
    expect(await changesOf(id)).toEqual([
      await changeOf("north", at, wanted.north),
      await changeOf("south", at, wanted.south),
    ]);
  });

  // Plan, test 29. A rated game's spectators see it a round behind, and hear its end with the
  // players.
  it("both players and the spectators hear the changes", async () => {
    const game = await ratedGame();
    const watcher = await openWatcher(game.room);
    const heard = await playedOut(game);
    expect(heard).toEqual({
      type: "archived",
      game: expect.stringMatching(GAME_ID) as string,
      ratings: { kind: "rated", changes: FIRST_GAME },
    });
    expect(await watcher.nextOfType("archived")).toEqual(heard);
  });

  // Plan, test 30. Rule 8.8: a player who stops playing loses by the turn timer. South passed a
  // turn before, so this turn's timeout finds no command and is South's surrender (rule 3.17).
  it("an abandoned rated game counts as a loss by rule 8.8", async () => {
    const game = await ratedGame();
    await bothMove(game, "south");
    game.players.south.socket.close(1000);
    await game.players.south.closed;

    // The alarm is for South's deadline plus the grace; the room checks the clock when it runs.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 10 * 60 * 1000);
    expect(await runDurableObjectAlarm(env.ROOMS.getByName(game.room))).toBe(true);

    const { entry, state } = await game.players.north.nextOfType("played");
    expect(entry).toEqual({ by: "clock", command: { type: "timeout" }, rolls: [] });
    expect(state.result).toEqual(NORTH_WON);
    const { ratings } = await game.players.north.nextOfType("archived");
    expect(ratings).toEqual({ kind: "rated", changes: FIRST_GAME });
    expect((await ratingOf(NAMES.north)).rating).toBeGreaterThan(1500);
    expect((await ratingOf(NAMES.south)).rating).toBeLessThan(1500);
    expect(await ratedMarks()).toEqual([1]);
  });

  // Plan, test 31. Lichess aborts a game that ends before both players have moved.
  it("a rated game that ends before both players have moved changes no rating", async () => {
    const unmoved: RatingOutcome = { kind: "unrated", why: "unmoved" };
    const game = await ratedGame();
    game.players.north.send({ type: "command", command: { type: "surrender" }, at: 0 });
    expect((await heardArchived(game.clients)).ratings).toEqual(unmoved);

    // One player's command is not both players'.
    const again = await ratedGame(["wren", "ann"]);
    const first = again.syncs[0]?.state.toMove;
    if (!first) throw new Error("no sync");
    again.players[first].send({ type: "command", command: { type: "pass" }, at: 0 });
    await Promise.all(again.clients.map((client) => client.nextOfType("played")));
    again.players[first].send({ type: "command", command: { type: "surrender" }, at: 1 });
    expect((await heardArchived(again.clients)).ratings).toEqual(unmoved);

    for (const name of ["keltz", "mira", "wren", "ann"]) {
      expect(await ratingOf(name)).toEqual(UNRATED);
    }
    expect(await ratedMarks()).toEqual([0, 0]);
    expect(await changesOf()).toEqual([]);
  });

  // Plan, test 32. The race the guard exists for: a rating that changes after the write read it,
  // as a moderator's reset or the player's other game would change it.
  it("a rating changed between the read and the write is read again, not overwritten", async () => {
    const row = await ratedRow();
    const north = await idOf(NAMES.north);
    const db = racing("UPDATE accounts SET rating = 1700 WHERE id = ?", north);
    const wanted = rateGame(
      { north: { ...FRESH, rating: 1700 }, south: FRESH },
      NORTH_WON,
      row.endedAt,
    );

    expect(await insertGame(db, row)).toEqual({
      held: true,
      ratings: {
        kind: "rated",
        changes: {
          north: {
            before: { rating: 1700, provisional: true },
            after: { rating: 1875, provisional: true },
          },
          south: { before: FRESH_VIEW, after: { rating: 1325, provisional: true } },
        },
      },
    });
    expect(await changesOf(row.id)).toEqual([
      await changeOf("north", row.endedAt, wanted.north),
      await changeOf("south", row.endedAt, wanted.south),
    ]);
    expect(wanted.north.before.rating).toBe(1700);
    for (const side of SIDES) {
      expect(await ratingOf(NAMES[side])).toEqual({
        ...wanted[side].after,
        rated_at: row.endedAt,
      });
    }
    expect(await ratedMarks()).toEqual([1]);
  });

  // Plan, test 33. The outbox delivers a game at least once, so a write whose answer was lost is
  // sent again.
  it("a game written twice changes ratings once", async () => {
    const row = await ratedRow();
    const wanted = rateGame({ north: FRESH, south: FRESH }, NORTH_WON, row.endedAt);
    const first = await insertGame(env.DB, row);
    expect(first).toEqual({ held: true, ratings: { kind: "rated", changes: FIRST_GAME } });
    expect(await insertGame(env.DB, row)).toEqual(first);

    expect(await ratedMarks()).toEqual([1]);
    expect(await changesOf()).toHaveLength(2);
    for (const side of SIDES) {
      expect(await ratingOf(NAMES[side])).toEqual({
        ...wanted[side].after,
        rated_at: row.endedAt,
      });
    }
  });
});

describe("games that change no rating", () => {
  // Plan, test 34. The seat keeps the account until the game ends, but the write finds none.
  it("a rated game whose player deleted their account during it changes no rating", async () => {
    const game = await ratedGame();
    const at = await bothMove(game);
    expect((await deleteAccount(game.cookies[1])).status).toBe(204);
    game.players.north.send({ type: "command", command: { type: "surrender" }, at });

    const { ratings } = await game.players.north.nextOfType("archived");
    expect(ratings).toEqual({ kind: "unrated", why: "deleted" });
    expect(await ratingOf(NAMES.north)).toEqual(UNRATED);
    expect(await ratedMarks()).toEqual([0]);
    expect(await changesOf()).toEqual([]);
  });

  // Plan, test 37. Only the arenas pair for rated games: two friends could trade wins in a room
  // of their own.
  it("an invite game between two accounts is never rated", async () => {
    const keltz = await signUp(NAMES.north);
    const mira = await signUp(NAMES.south);
    const game = await startedGame(undefined, cookieHeaders([keltz.cookie, mira.cookie]));
    const heard = await playedOut(game);
    expect(heard.ratings).toBeNull();

    for (const side of SIDES) expect(await ratingOf(NAMES[side])).toEqual(UNRATED);
    expect(await ratedMarks()).toEqual([0]);
    expect(await changesOf()).toEqual([]);
    expect((await archived(heard.game)).ratings).toBeNull();
  });
});

describe("reading a rated game", () => {
  // Plan, test 35. The game stays, since it is the opponent's too.
  it("deleting an account deletes its rating changes, and the opponent's stay", async () => {
    const { id, cookies } = await ratedAndArchived();
    const north = await idOf(NAMES.north);
    expect((await changesOf(id)).map((change) => change.account_id)).toContain(north);

    expect((await deleteAccount(cookies[0])).status).toBe(204);

    expect((await changesOf(id)).map((change) => change.side)).toEqual(["south"]);
    expect(await rows("SELECT game_id FROM rating_changes WHERE account_id = ?", north)).toEqual(
      [],
    );
    const game = await archived(id);
    expect(game.players.north).toEqual({ kind: "deleted" });
    expect(game.ratings).toEqual({ north: null, south: FIRST_GAME.south });
  });

  // Plan, test 36.
  it("the game's API answer carries each side's change; a casual game's has none", async () => {
    const rated = await ratedAndArchived();
    expect((await archived(rated.id)).ratings).toEqual(FIRST_GAME);

    const casual = await startedGame();
    expect((await archived((await playedOut(casual)).game)).ratings).toBeNull();

    // A rated game that changed no rating has none to show either.
    const unmoved = await ratedGame(["wren", "ann"]);
    unmoved.players.north.send({ type: "command", command: { type: "surrender" }, at: 0 });
    const { game } = await heardArchived(unmoved.clients);
    expect((await archived(game)).ratings).toBeNull();
  });
});

// The review of the build.
describe("ratings: what the review found", () => {
  // The guard read the account in a SELECT that a deleted account left empty, so the other side
  // was rated alone.
  it("an account deleted between the read and the write changes no rating", async () => {
    const row = await ratedRow();
    const db = racing("DELETE FROM accounts WHERE id = ?", await idOf(NAMES.south));

    expect(await insertGame(db, row)).toEqual({
      held: true,
      ratings: { kind: "unrated", why: "deleted" },
    });
    expect(await ratingOf(NAMES.north)).toEqual(UNRATED);
    expect(await ratedMarks()).toEqual([0]);
    expect(await changesOf()).toEqual([]);
  });

  // A game written again after one player's account was deleted was read back as unrated.
  it("a rated game written again after a player was deleted keeps the other's change", async () => {
    const row = await ratedRow();
    await insertGame(env.DB, row);
    await run("DELETE FROM accounts WHERE id = ?", await idOf(NAMES.south));

    expect(await insertGame(env.DB, row)).toEqual({
      held: true,
      ratings: { kind: "rated", changes: { north: FIRST_GAME.north, south: null } },
    });
  });

  // A rematch kept the ratings the seats were taken with, so its bar showed them from before.
  it("a rematch in a rated room shows each player's rating after the game before", async () => {
    const game = await ratedGame();
    await playedOut(game);
    for (const client of game.clients) client.send({ type: "rematch" });
    await Promise.all(game.clients.map((client) => client.nextOfType("sync")));

    const watcher = await openWatcher(game.room);
    expect((await watcher.nextOfType("room")).seats).toMatchObject({
      north: { name: NAMES.south, rating: FIRST_GAME.south.after },
      south: { name: NAMES.north, rating: FIRST_GAME.north.after },
    });
  });
});
