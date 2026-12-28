// The leaderboard in D1: the list a refresh makes from the accounts every 10 minutes, and what the
// page reads of it.
import { LEADERBOARD_SIZE } from "@spirecrown/protocol";
import type { Leader, Leaderboard } from "@spirecrown/protocol";
import { PROVISIONAL_DEVIATION, ratingView } from "./glicko";
import { LISTED_MS } from "./limits";
import { RATING_COLUMNS, ratedOf } from "./ratings";
import type { RatingRow } from "./ratings";
import type { Route } from "./routes";

/**
 * The accounts listed at `now`, highest first: open, with a rated game in the last 7 days, and a
 * settled rating. The query filters by the stored deviation, never above the live one, and the
 * live deviation decides the rest.
 */
export async function leadersAt(
  db: D1Database,
  now: number,
): Promise<{ id: string; rating: number }[]> {
  const { results } = await db
    .prepare(
      `SELECT id, ${RATING_COLUMNS} FROM accounts
       WHERE closed_at IS NULL AND rated_at > ?1 AND deviation <= ?2
       ORDER BY rating DESC, rated_at DESC, name_key`,
    )
    .bind(now - LISTED_MS, PROVISIONAL_DEVIATION)
    .all<RatingRow & { id: string }>();
  return results
    .flatMap((row) => {
      const view = ratingView(ratedOf(row), now);
      return view.provisional ? [] : [{ id: row.id, rating: view.rating }];
    })
    .slice(0, LEADERBOARD_SIZE);
}

/**
 * Writes the list as it is at `now`, in one transaction, and answers how many of its rows
 * changed: only the ranks whose player or rating moved are written, and the ranks past the new
 * end deleted. The time is always written.
 */
export async function refreshLeaderboard(db: D1Database, now: number): Promise<number> {
  const leaders = await leadersAt(db, now);
  // `WHERE true` keeps SQLite from reading the ON CONFLICT as a join's.
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO leaderboard (rank, account_id, rating)
         SELECT key + 1, json_extract(value, '$.id'), json_extract(value, '$.rating')
         FROM json_each(?1) WHERE true
         ON CONFLICT (rank) DO UPDATE SET account_id = excluded.account_id, rating = excluded.rating
         WHERE account_id != excluded.account_id OR rating != excluded.rating`,
      )
      .bind(JSON.stringify(leaders)),
    db.prepare("DELETE FROM leaderboard WHERE rank > ?1").bind(leaders.length),
    db
      .prepare(
        `INSERT INTO leaderboard_refreshed (id, at) VALUES (1, ?1)
         ON CONFLICT (id) DO UPDATE SET at = excluded.at`,
      )
      .bind(now),
  ]);
  // The list's rows: the upsert's and the delete's, not the time's.
  return results.slice(0, 2).reduce((sum, { meta }) => sum + meta.changes, 0);
}

/**
 * The list as the page gets it. A closed, reset, or deleted account is left out at once, and each
 * player is named as spelled now. A reset account stays out until a refresh made after the reset,
 * so that a rated game played in between doesn't bring back the rating the reset took away.
 */
export async function leaderboardOf(db: D1Database): Promise<Leaderboard> {
  const [players, refreshed] = (await db.batch([
    db.prepare(
      `SELECT accounts.name, leaderboard.rating FROM leaderboard
       JOIN accounts ON accounts.id = leaderboard.account_id
       WHERE accounts.closed_at IS NULL
         AND (accounts.rating_reset_at IS NULL
           OR accounts.rating_reset_at < (SELECT at FROM leaderboard_refreshed))
       ORDER BY leaderboard.rank`,
    ),
    db.prepare("SELECT at FROM leaderboard_refreshed"),
  ])) as [D1Result<Leader>, D1Result<{ at: number }>];
  return { refreshedAt: refreshed.results[0]?.at ?? null, players: players.results };
}

export const LEADERBOARD_ROUTES: Record<string, Route> = {
  "GET /api/leaderboard": {
    limited: "ARCHIVE_LIMIT",
    handle: async ({ db }) =>
      Response.json(await leaderboardOf(db), { headers: { "Cache-Control": "no-cache" } }),
  },
};
