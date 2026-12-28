// The leaderboard in workerd, with the migrations applied: who a refresh lists and in what order,
// what it writes, what `GET /api/leaderboard` answers between refreshes, and which Cron Trigger
// runs it. Each test names the test of the leaderboard plan it is.
//
// Changed from the plan, whose accounts have their names in capitals as ids: a moderator's action
// takes only an id of 26 characters of the lowercase id alphabet, so test 8's moderator could act
// on none of them. Each account's id is drawn as a sign-up draws one.
import { env } from "cloudflare:workers";
import { createScheduledController } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEADERBOARD_SIZE, nameKeys, newId } from "@spirecrown/protocol";
import type { Leader, Leaderboard } from "@spirecrown/protocol";
import { PROVISIONAL_DEVIATION, ratingView } from "../src/glicko";
import { leadersAt, refreshLeaderboard } from "../src/leaderboard";
import { DAY_MS, LEADERBOARD_CRON, SWEEP_CRON } from "../src/limits";
import { RATING_COLUMNS, ratedOf } from "../src/ratings";
import type { RatingRow } from "../src/ratings";
import worker from "../src/worker";
import {
  act,
  MINUTE_LIMITED,
  moderator,
  newAddress,
  problemOf,
  read,
  request,
  rows,
  run,
} from "./clients";
import { HOUR } from "./helpers";

const MINUTE = 60 * 1000;
const WEEK = 7 * DAY_MS;
/**
 * The clock stands at 14:30 UTC on 10 December 2026, whenever the tests run: the time given to
 * leadersAt and refreshLeaderboard, and the time a Cron Trigger's run reads for itself.
 */
const NOW = Date.UTC(2026, 11, 10, 14, 30);

// D1 keeps its rows from one test to the next in a file: each test starts with no accounts, so,
// by its foreign key, with no list, and with no refresh's time.
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await env.DB.batch(
    ["accounts", "challenges", "retired_names", "leaderboard_refreshed"].map((table) =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

interface Ranked {
  rating: number;
  deviation: number;
  volatility?: number;
  /** How long before NOW the account's last rated game ended; null for never. */
  ratedAgo: number | null;
  closed?: boolean;
}

/** An account as leadersAt lists one. */
type Listed = Awaited<ReturnType<typeof leadersAt>>[number];

/** An account made by SQL with this rating, as leadersAt would list it. */
async function ranked(
  name: string,
  { rating, deviation, volatility = 0.06, ratedAgo, closed = false }: Ranked,
): Promise<Listed> {
  const id = newId((bytes) => crypto.getRandomValues(new Uint8Array(bytes)), 26);
  await run(
    `INSERT INTO accounts (id, name, name_key, look_key, created_at, rating, deviation,
       volatility, rated_at, closed_at)
     VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
    id,
    name,
    ...nameKeys(name),
    rating,
    deviation,
    volatility,
    ratedAgo === null ? null : NOW - ratedAgo,
    closed ? NOW : null,
  );
  return { id, rating };
}

/**
 * The plan's test 1 accounts. ana, bo, and gus are listed, in that order: bo's game ended a
 * millisecond inside the 7 days, and gus's deviation is the 110 at which a rating is settled. The
 * rest are not: cy's game ended exactly 7 days ago, di's rating is provisional, ed is closed, and
 * fay never played a rated game.
 */
async function seeded() {
  const ana = await ranked("ana", { rating: 1700, deviation: 60, ratedAgo: DAY_MS });
  const bo = await ranked("bo", { rating: 1650, deviation: 60, ratedAgo: WEEK - 1 });
  const gus = await ranked("gus", { rating: 1600, deviation: 110, ratedAgo: 0 });
  await ranked("cy", { rating: 1800, deviation: 60, ratedAgo: WEEK });
  await ranked("di", { rating: 1900, deviation: 150, ratedAgo: 0 });
  await ranked("ed", { rating: 1750, deviation: 60, ratedAgo: DAY_MS, closed: true });
  await ranked("fay", { rating: 1500, deviation: 500, ratedAgo: null });
  return { ana, bo, gus };
}

/** seeded()'s list as the page gets it. */
const LEADERS: Leader[] = [
  { name: "ana", rating: 1700 },
  { name: "bo", rating: 1650 },
  { name: "gus", rating: 1600 },
];

/** The list as D1 holds it, by rank. */
function stored() {
  return rows<Listed & { rank: number }>(
    "SELECT rank, account_id AS id, rating FROM leaderboard ORDER BY rank",
  );
}

/** These accounts as the list holds them, the first at rank 1. */
function ranks(leaders: Listed[]) {
  return leaders.map((leader, index) => ({ rank: index + 1, ...leader }));
}

/** When the list was last made, as D1 holds it: one row, or none before the first refresh. */
function refreshed() {
  return rows<{ at: number }>("SELECT at FROM leaderboard_refreshed");
}

/** `GET /api/leaderboard`, signed out, as anyone may ask; from its own address unless one is given. */
function listAt(address = newAddress()): Promise<Response> {
  return request("/api/leaderboard", {
    method: "GET",
    headers: { "cf-connecting-ip": address },
  });
}

/** The list the API answers. */
async function listed(): Promise<Leaderboard> {
  const response = await listAt();
  expect(response.status).toBe(200);
  return read<Leaderboard>(response);
}

describe("who is listed", () => {
  // Plan, test 1. Each rule at its boundary: 7 days less a millisecond and 7 days exactly, a
  // deviation of 110 and one above it, a closed account, and one never rated.
  it("the list holds open, settled accounts with a rated game in the last 7 days, highest first", async () => {
    const { ana, bo, gus } = await seeded();
    expect(await leadersAt(env.DB, NOW)).toEqual([ana, bo, gus]);
  });

  // Plan, test 2. hal's stored deviation passes the query's filter, so ratingView decides: six
  // quiet days at a volatility of 0.09 grow 109.9 past 110, and an hour doesn't.
  it("the live deviation decides: one grown past 110 since the last game is left off", async () => {
    const hal = await ranked("hal", {
      rating: 1650,
      deviation: 109.9,
      volatility: 0.09,
      ratedAgo: 6 * DAY_MS,
    });
    expect(await leadersAt(env.DB, NOW)).toEqual([]);
    const [row] = await rows<RatingRow>(
      `SELECT ${RATING_COLUMNS} FROM accounts WHERE id = ?`,
      hal.id,
    );
    if (!row) throw new Error("no account hal");
    expect(row.deviation).toBeLessThanOrEqual(PROVISIONAL_DEVIATION);
    expect(ratingView(ratedOf(row), NOW).provisional).toBe(true);

    await run("UPDATE accounts SET rated_at = ? WHERE id = ?", NOW - HOUR, hal.id);
    expect(await leadersAt(env.DB, NOW)).toEqual([hal]);
  });

  // Plan, test 3. lee is made before kim, so the order they were made in is not the names' order.
  it("equal ratings go to the more recent rated game, then to the name", async () => {
    const lee = await ranked("lee", { rating: 1650, deviation: 60, ratedAgo: DAY_MS });
    const jo = await ranked("jo", { rating: 1650, deviation: 60, ratedAgo: 2 * DAY_MS });
    const kim = await ranked("kim", { rating: 1650, deviation: 60, ratedAgo: DAY_MS });
    expect(await leadersAt(env.DB, NOW)).toEqual([kim, lee, jo]);
  });

  // Plan, test 4. 101 accounts, one at each rating from 1600 to 1700.
  it("at most 100 are listed", async () => {
    for (let rating = 1600; rating <= 1700; rating++) {
      await ranked(`p${rating}`, { rating, deviation: 60, ratedAgo: DAY_MS });
    }
    const leaders = await leadersAt(env.DB, NOW);
    expect(LEADERBOARD_SIZE).toBe(100);
    expect(leaders).toHaveLength(100);
    expect(leaders[0]?.rating).toBe(1700);
    expect(leaders.at(-1)?.rating).toBe(1601);
  });
});

describe("a refresh", () => {
  // Plan, test 5. Changed from the plan, which runs the second refresh at NOW + 1: by then bo's
  // game ended exactly 7 days ago, so bo would leave the list and the refresh would change it.
  // The second refresh runs at NOW too, after the stored time is wound back, so that its write of
  // the time shows.
  it("a refresh writes the list and its time, and a refresh with nothing new changes no row of it", async () => {
    const { ana, bo, gus } = await seeded();
    expect(await refreshLeaderboard(env.DB, NOW)).toBe(3);
    expect(await stored()).toEqual(ranks([ana, bo, gus]));
    expect(await refreshed()).toEqual([{ at: NOW }]);

    await run("UPDATE leaderboard_refreshed SET at = ?", NOW - 10 * MINUTE);
    expect(await refreshLeaderboard(env.DB, NOW)).toBe(0);
    expect(await stored()).toEqual(ranks([ana, bo, gus]));
    expect(await refreshed()).toEqual([{ at: NOW }]);
  });

  // Plan, test 6. bo passes ana, and gus's last rated game is now outside the 7 days: ranks 1 and
  // 2 are rewritten and rank 3 is deleted, three rows changed.
  it("a refresh changes only what moved, and drops the ranks past the new end", async () => {
    const { ana, bo, gus } = await seeded();
    await refreshLeaderboard(env.DB, NOW);
    await run("UPDATE accounts SET rating = 1710 WHERE id = ?", bo.id);
    await run("UPDATE accounts SET rated_at = ? WHERE id = ?", NOW - 8 * DAY_MS, gus.id);

    expect(await refreshLeaderboard(env.DB, NOW)).toBe(3);
    expect(await stored()).toEqual(ranks([{ ...bo, rating: 1710 }, ana]));
  });
});

describe("reading the list", () => {
  // Plan, test 7. The list keeps the account, not its name, so a rename shows before the next
  // refresh.
  it("GET /api/leaderboard answers the list, names as spelled now, uncached", async () => {
    await seeded();
    await refreshLeaderboard(env.DB, NOW);
    const response = await listAt();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-cache");
    expect(await read(response)).toEqual({
      refreshedAt: NOW,
      players: LEADERS,
    } satisfies Leaderboard);

    await run(
      "UPDATE accounts SET name = 'Anabel', name_key = ?, look_key = ? WHERE name = 'ana'",
      ...nameKeys("Anabel"),
    );
    expect((await listed()).players[0]).toEqual({ name: "Anabel", rating: 1700 });
  });

  // Plan, test 8. The closure and the reset are a moderator's, as moderation's tests do them; no
  // refresh runs after the first. The list keeps ana's and bo's rows, which its read leaves out,
  // and gus's row goes with the account.
  it("between refreshes, a closed, reset, or deleted account is gone at once", async () => {
    const { ana, bo, gus } = await seeded();
    await refreshLeaderboard(env.DB, NOW);
    const mod = await moderator("wren");

    const closed = await act(mod.cookie, { account: ana.id, action: "close", term: "conduct" });
    expect(closed.status).toBe(200);
    expect((await listed()).players).toEqual(LEADERS.slice(1));

    const reset = await act(mod.cookie, {
      account: bo.id,
      action: "reset-rating",
      term: "fair-play",
    });
    expect(reset.status).toBe(200);
    expect((await listed()).players).toEqual(LEADERS.slice(2));

    await run("DELETE FROM accounts WHERE id = ?", gus.id);
    expect(await listed()).toEqual({ refreshedAt: NOW, players: [] });
    expect(await stored()).toEqual(ranks([ana, bo]));
  });

  // Review: a rated game after a reset sets rated_at again, which brought the reset player back
  // at the rating the reset took away. bo is reset and then plays before the next refresh, which
  // lists the rating earned since.
  it("a reset account that plays again stays off the list until the next refresh", async () => {
    const ana = await ranked("ana", { rating: 1700, deviation: 60, ratedAgo: DAY_MS });
    const bo = await ranked("bo", { rating: 1650, deviation: 60, ratedAgo: DAY_MS });
    await refreshLeaderboard(env.DB, NOW);
    const mod = await moderator("wren");
    const reset = await act(mod.cookie, {
      account: bo.id,
      action: "reset-rating",
      term: "fair-play",
    });
    expect(reset.status).toBe(200);
    await run(
      "UPDATE accounts SET rating = 1550, deviation = 60, rated_at = ? WHERE id = ?",
      NOW,
      bo.id,
    );
    expect((await listed()).players).toEqual([{ name: "ana", rating: 1700 }]);

    await refreshLeaderboard(env.DB, NOW + MINUTE);
    expect(await stored()).toEqual(ranks([ana, { ...bo, rating: 1550 }]));
    expect((await listed()).players).toEqual([
      { name: "ana", rating: 1700 },
      { name: "bo", rating: 1550 },
    ]);
  });

  // Plan, test 9.
  it("before any refresh the list is empty and has no time", async () => {
    expect(await listed()).toEqual({ refreshedAt: null, players: [] });
  });

  // Plan, test 10.
  it("ARCHIVE_LIMIT counts leaderboard reads", MINUTE_LIMITED, async () => {
    const address = newAddress();
    for (let count = 0; count < 60; count++) expect((await listAt(address)).status).toBe(200);
    expect(await problemOf(await listAt(address))).toEqual([429, "rate"]);
    expect((await listAt()).status).toBe(200);
  });
});

describe("the Cron Triggers", () => {
  // Plan, test 11. The expression no job has fires first, while the sweep and the refresh each
  // have work to do. The sweep runs a minute after the refresh, so a time it wrote would show.
  it("the ten-minute cron refreshes the list, the daily cron sweeps, and another does nothing", async () => {
    const { ana } = await seeded();
    await run(
      `INSERT INTO sessions (hash, account_id, created_at, expires_at, verified_at)
       VALUES ('expired', ?, 0, ?, 0)`,
      ana.id,
      NOW - 1,
    );
    const fire = (cron: string) => worker.scheduled(createScheduledController({ cron }), env);
    const held = async () => ({
      listed: (await stored()).length,
      refreshed: await refreshed(),
      sessions: (await rows("SELECT hash FROM sessions")).length,
    });

    await fire("0 0 * * 0");
    expect(await held()).toEqual({ listed: 0, refreshed: [], sessions: 1 });

    await fire(LEADERBOARD_CRON);
    expect(await held()).toEqual({ listed: 3, refreshed: [{ at: NOW }], sessions: 1 });

    vi.setSystemTime(NOW + MINUTE);
    await fire(SWEEP_CRON);
    expect(await held()).toEqual({ listed: 3, refreshed: [{ at: NOW }], sessions: 0 });
  });
});
