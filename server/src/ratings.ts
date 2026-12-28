// The ratings in D1: a rated game's changes, written with the game in the archive's one batch and
// guarded against a rating changed since it was read; the changes read back; a moderator's reset;
// and the data download's part.
import { SIDES } from "@spirecrown/engine";
import type { Side } from "@spirecrown/engine";
import type { AccountData, Glicko, RatingChange, RatingOutcome } from "@spirecrown/protocol";
import { rateGame, START, viewOf } from "./glicko";
import type { Rated } from "./glicko";
import type { ArchivedRow } from "./room";

/** An account's rating columns, as every read of a rating selects them. */
export const RATING_COLUMNS = "rating, deviation, volatility, rated_at";

export interface RatingRow {
  rating: number;
  deviation: number;
  volatility: number;
  rated_at: number | null;
}

export function ratedOf({ rating, deviation, volatility, rated_at }: RatingRow): Rated {
  return { rating, deviation, volatility, ratedAt: rated_at };
}

const CHANGE_COLUMNS = `game_id, at, side, rating_before, deviation_before, volatility_before,
  rating, deviation, volatility`;

/** A change's values: the rating before the game, then after. */
export interface ChangeValues extends Glicko {
  rating_before: number;
  deviation_before: number;
  volatility_before: number;
}

/** A change row. */
interface ChangeRow extends ChangeValues {
  game_id: string;
  at: number;
  side: Side;
}

function beforeOf(row: ChangeValues): Glicko {
  return {
    rating: row.rating_before,
    deviation: row.deviation_before,
    volatility: row.volatility_before,
  };
}

function afterOf({ rating, deviation, volatility }: ChangeValues): Glicko {
  return { rating, deviation, volatility };
}

/** A change as the page sees it. */
export function changeView(row: ChangeValues): RatingChange {
  return { before: viewOf(beforeOf(row)), after: viewOf(afterOf(row)) };
}

/** Whether each player gave a command other than surrender before the game ended. */
export function bothMoved(record: ArchivedRow["record"]): boolean {
  return SIDES.every((side) =>
    record.some(({ by, command }) => by === side && command.type !== "surrender"),
  );
}

/**
 * What a change guarded by a rating no longer stored, or by an account deleted since, fails with:
 * its account_id is null.
 */
export const STALE = /NOT NULL constraint failed: rating_changes\.account_id/;

/**
 * Rates a rated game from both accounts' ratings as stored now, at the game's end: for each side,
 * the change row, written only while the account still exists with the rating read, and the
 * account's new rating. The two guarded rows come before both updates, so each guard reads the
 * account as it was. No statements if either account no longer exists.
 */
export async function rateRow(
  db: D1Database,
  row: ArchivedRow,
): Promise<{ statements: D1PreparedStatement[]; outcome: RatingOutcome }> {
  const ids = { north: row.seats.north.account, south: row.seats.south.account };
  const { results } = await db
    .prepare(`SELECT id, ${RATING_COLUMNS} FROM accounts WHERE id IN (?, ?)`)
    .bind(ids.north, ids.south)
    .all<RatingRow & { id: string }>();
  const north = results.find(({ id }) => id === ids.north);
  const south = results.find(({ id }) => id === ids.south);
  if (!north || !south) return { statements: [], outcome: { kind: "unrated", why: "deleted" } };
  const stored = { north, south };
  const rated = rateGame({ north: ratedOf(north), south: ratedOf(south) }, row.result, row.endedAt);

  const guarded = SIDES.map((side) => {
    const { id, rating, deviation, volatility, rated_at } = stored[side];
    const { before, after } = rated[side];
    return db
      .prepare(
        `INSERT INTO rating_changes (game_id, account_id, at, side, rating_before,
           deviation_before, volatility_before, rating, deviation, volatility)
         VALUES (?1, (SELECT id FROM accounts WHERE id = ?2 AND rating = ?5 AND deviation = ?6
           AND volatility = ?7 AND rated_at IS ?8), ?3, ?4, ?9, ?10, ?11, ?12, ?13, ?14)`,
      )
      .bind(
        row.id,
        id,
        row.endedAt,
        side,
        rating,
        deviation,
        volatility,
        rated_at,
        before.rating,
        before.deviation,
        before.volatility,
        after.rating,
        after.deviation,
        after.volatility,
      );
  });
  const updates = SIDES.map((side) => {
    const { id, rated_at } = stored[side];
    const { rating, deviation, volatility } = rated[side].after;
    return db
      .prepare(
        "UPDATE accounts SET rating = ?, deviation = ?, volatility = ?, rated_at = ? WHERE id = ?",
      )
      .bind(rating, deviation, volatility, Math.max(rated_at ?? row.endedAt, row.endedAt), id);
  });
  const change = (side: Side): RatingChange => ({
    before: viewOf(rated[side].before),
    after: viewOf(rated[side].after),
  });
  return {
    statements: [...guarded, ...updates],
    outcome: { kind: "rated", changes: { north: change("north"), south: change("south") } },
  };
}

/**
 * A rated game's changes as the page sees them: null for a side whose account was deleted since.
 */
export async function changesOf(
  db: D1Database,
  gameId: string,
): Promise<Record<Side, RatingChange | null>> {
  const { results } = await db
    .prepare(`SELECT ${CHANGE_COLUMNS} FROM rating_changes WHERE game_id = ?`)
    .bind(gameId)
    .all<ChangeRow>();
  const change = (side: Side): RatingChange | null => {
    const row = results.find((each) => each.side === side);
    return row ? changeView(row) : null;
  };
  return { north: change("north"), south: change("south") };
}

/**
 * A moderator's reset, to bind to START's values and the time: the start's rating, never rated,
 * and when it was reset, which a profile's chart starts after.
 */
export const RESET =
  "rating = ?, deviation = ?, volatility = ?, rated_at = NULL, rating_reset_at = ?";

/**
 * The data download's rating, with when a moderator last reset it, and each rated game's change to
 * it, oldest first.
 */
export async function ratingData(
  db: D1Database,
  accountId: string,
): Promise<Pick<AccountData, "rating" | "ratingChanges">> {
  const [stored, changes] = await Promise.all([
    db
      .prepare(`SELECT ${RATING_COLUMNS}, rating_reset_at FROM accounts WHERE id = ?`)
      .bind(accountId)
      .first<RatingRow & { rating_reset_at: number | null }>(),
    db
      .prepare(`SELECT ${CHANGE_COLUMNS} FROM rating_changes WHERE account_id = ? ORDER BY at`)
      .bind(accountId)
      .all<ChangeRow>(),
  ]);
  const row = stored ?? { ...START, rated_at: null, rating_reset_at: null };
  const { ratedAt, ...rating } = ratedOf(row);
  const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString());
  return {
    rating: { ...rating, ratedAt: iso(ratedAt), resetAt: iso(row.rating_reset_at) },
    ratingChanges: changes.results.map((row) => ({
      game: row.game_id,
      at: new Date(row.at).toISOString(),
      side: row.side,
      before: beforeOf(row),
      after: afterOf(row),
    })),
  };
}
