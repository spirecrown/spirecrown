// The archive of finished online games in D1: the room's write, which changes a rated game's
// ratings with it and keeps each side's unit types for profiles, a game read with its players'
// names as they are now, an account's history, and what deleting, making, and exporting an
// account does to its games.
import { otherSide, SIDES } from "@spirecrown/engine";
import { HISTORY_PAGE, isGameId, tournamentName } from "@spirecrown/protocol";
import type {
  AccountData,
  ArchivedGame,
  TournamentKind,
  GameHistory,
  GameListing,
  Player,
  RatingOutcome,
  SignUp,
} from "@spirecrown/protocol";
import type { Result, Side } from "@spirecrown/engine";
import { GUEST_GAME_MS } from "./limits";
import { bothMoved, changesOf, changeView, rateRow, STALE } from "./ratings";
import type { ChangeValues } from "./ratings";
import { hashOf } from "./recovery";
import type { ArchivedRow } from "./room";
import { answer, malformed, problem } from "./routes";
import type { Context, Route } from "./routes";

/** What the history's cursor looks like: the last listed game's end and id. */
const CURSOR = /^(\d+)-(\w+)$/;

/** What the blob holds: everything a replay needs that no column has. */
type Stored = Pick<ArchivedGame, "setup" | "seed" | "commitment" | "record" | "final">;

/** A game's row with both seats' current names, as every read selects it. */
interface GameRow {
  id: string;
  ended_at: number;
  expires_at: number | null;
  rules: number;
  turn_time: ArchivedGame["turnTime"];
  turns: number;
  result: string;
  north_id: string | null;
  south_id: string | null;
  north_signed: number;
  south_signed: number;
  north_name: string | null;
  south_name: string | null;
  rated: number;
}

/** The account's own change in a listed game, every value null for a game that changed none. */
type ListedChange = ChangeValues | Record<keyof ChangeValues, null>;

const COLUMNS = `games.id, ended_at, expires_at, rules, games.turn_time, turns, result, north_id,
  south_id, north_signed, south_signed, north.name AS north_name, south.name AS south_name,
  games.rated`;
const JOINED = `games LEFT JOIN accounts AS north ON north.id = north_id
  LEFT JOIN accounts AS south ON south.id = south_id`;

function gzip(text: string): Promise<ArrayBuffer> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

function gunzip(bytes: ArrayBuffer | number[]): Promise<string> {
  const stream = new Blob([new Uint8Array(bytes)])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

/** The seat's player: the account's name now, a deleted player, or a guest. */
function playerOf(row: GameRow, side: Side): Player {
  const name = row[`${side}_name`];
  if (name !== null) return { kind: "account", name };
  return row[`${side}_signed`] === 1 ? { kind: "deleted" } : { kind: "guest" };
}

function outcomeFor(side: Side, result: Result): GameListing["outcome"] {
  if (result.kind === "draw") return "drew";
  return result.winner === side ? "won" : "lost";
}

/** The game as this account's list shows it, from the side it played, with its own change. */
function listingOf(row: GameRow & ListedChange, accountId: string): GameListing {
  const side: Side = row.north_id === accountId ? "north" : "south";
  return {
    id: row.id,
    endedAt: row.ended_at,
    side,
    opponent: playerOf(row, otherSide(side)),
    outcome: outcomeFor(side, JSON.parse(row.result) as Result),
    turns: row.turns,
    turnTime: row.turn_time,
    rating: row.rating_before === null ? null : changeView(row),
  };
}

/** What the archive's write did: whether it holds the game, and what it did to the ratings. */
export interface Archived {
  held: boolean;
  /** Null for a casual game. */
  ratings: RatingOutcome | null;
}

/**
 * The statement that writes the game, at most once: a game written before is left as it is. Each
 * seat's account is kept only if it still exists, the room only with a guest seat's token hash,
 * for a sign-up's claim, a guest's game expires GUEST_GAME_MS after it ends, a game whose
 * signed-in players have all deleted their accounts is not written, and a tournament's game names
 * its tournament while it exists.
 */
async function gameRow(
  db: D1Database,
  row: ArchivedRow,
  rated: boolean,
): Promise<D1PreparedStatement> {
  const { north, south } = row.seats;
  const hashed = (token: string | null) => (token === null ? null : hashOf(token));
  const { setup, seed, commitment, record, final } = row;
  const stored: Stored = { setup, seed, commitment, record, final };
  return db
    .prepare(
      `WITH seat (north_id, south_id) AS (
         SELECT (SELECT id FROM accounts WHERE id = ?9), (SELECT id FROM accounts WHERE id = ?10)
       )
       INSERT INTO games (id, room, ended_at, expires_at, rules, turn_time, turns, result, north_id,
         south_id, north_signed, south_signed, north_token, south_token, game, rated,
         tournament_id)
       SELECT ?1, CASE WHEN coalesce(?13, ?14) IS NOT NULL THEN ?2 END, ?3,
         CASE WHEN north_id IS NULL AND south_id IS NULL THEN ?3 + ?4 END,
         ?5, ?6, ?7, ?8, north_id, south_id, ?11, ?12, ?13, ?14, ?15, ?16,
         (SELECT id FROM tournaments WHERE id = ?17)
       FROM seat
       WHERE (?11 = 0 AND ?12 = 0) OR north_id IS NOT NULL OR south_id IS NOT NULL
       ON CONFLICT (id) DO NOTHING`,
    )
    .bind(
      row.id,
      row.room,
      row.endedAt,
      GUEST_GAME_MS,
      row.rules,
      row.turnTime,
      row.turns,
      JSON.stringify(row.result),
      north.account,
      south.account,
      north.account === null ? 0 : 1,
      south.account === null ? 0 : 1,
      await hashed(north.token),
      await hashed(south.token),
      await gzip(JSON.stringify(stored)),
      rated ? 1 : 0,
      row.tournament ?? null,
    );
}

/** Whether the archive holds this game, and if so whether it changed ratings; null if not held. */
function held(db: D1Database, id: string): Promise<{ rated: number } | null> {
  return db.prepare("SELECT rated FROM games WHERE id = ?").bind(id).first<{ rated: number }>();
}

/**
 * For each side, a row of each unit type its team fielded, written only while the archive holds
 * the game, so that a declined game fails no foreign key, and once, so that a second write adds
 * none.
 */
function unitsRows(db: D1Database, row: ArchivedRow): D1PreparedStatement[] {
  return SIDES.map((side) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO game_units (game_id, side, unit)
         SELECT ?1, ?2, value FROM json_each(?3) WHERE EXISTS (SELECT 1 FROM games WHERE id = ?1)`,
      )
      .bind(row.id, side, JSON.stringify([...new Set(row.setup[side].map(({ type }) => type))])),
  );
}

/**
 * Writes the game's row, its unit types, and these statements in one batch, and says whether the
 * archive holds it.
 */
async function write(
  db: D1Database,
  row: ArchivedRow,
  rated: boolean,
  statements: D1PreparedStatement[] = [],
): Promise<boolean> {
  const [written] = await db.batch([
    await gameRow(db, row, rated),
    ...unitsRows(db, row),
    ...statements,
  ]);
  if ((written?.meta.changes ?? 0) > 0) return true;
  // Written before, as when a write's answer was lost, or declined.
  return (await held(db, row.id)) !== null;
}

/** A game that changed no rating: unmoved if a player never moved, else for a deleted account. */
function unrated(row: ArchivedRow): RatingOutcome {
  return { kind: "unrated", why: bothMoved(row.record) ? "deleted" : "unmoved" };
}

/**
 * Writes a finished game, at most once, and for a rated game in which both players moved, both
 * ratings in the same batch. A rating changed between the read and the write fails the batch,
 * which is tried again from a fresh read. A rated game written before has its changes read back,
 * as the archive marked it when it was written.
 */
export async function insertGame(db: D1Database, row: ArchivedRow): Promise<Archived> {
  if (!row.rated) return { held: await write(db, row, false), ratings: null };
  const before = await held(db, row.id);
  if (before) {
    const ratings: RatingOutcome = before.rated
      ? { kind: "rated", changes: await changesOf(db, row.id) }
      : unrated(row);
    return { held: true, ratings };
  }
  if (!bothMoved(row.record)) return { held: await write(db, row, false), ratings: unrated(row) };
  for (;;) {
    const { statements, outcome } = await rateRow(db, row);
    try {
      return { held: await write(db, row, statements.length > 0, statements), ratings: outcome };
    } catch (error) {
      if (!STALE.test(String(error))) throw error;
    }
  }
}

/** A game's row with its tournament, its kind, and its creator's name now; all null for none. */
interface TournamentColumns {
  tournament_id: string | null;
  tournament_kind: TournamentKind | null;
  tournament_creator: string | null;
}

/**
 * The game with this id, its players and its tournament named as they are now, or null if the
 * archive has none.
 */
export async function readGame(db: D1Database, id: string): Promise<ArchivedGame | null> {
  const row = await db
    .prepare(
      `SELECT ${COLUMNS}, game, tournament_id, tournament.kind AS tournament_kind,
         creator.name AS tournament_creator
       FROM ${JOINED}
         LEFT JOIN tournaments AS tournament ON tournament.id = tournament_id
         LEFT JOIN accounts AS creator ON creator.id = tournament.created_by
       WHERE games.id = ?`,
    )
    .bind(id)
    .first<GameRow & TournamentColumns & { game: ArrayBuffer | number[] }>();
  if (!row) return null;
  const { tournament_id: tournament, tournament_kind: kind, tournament_creator: creator } = row;
  const stored = JSON.parse(await gunzip(row.game)) as Stored;
  return {
    id: row.id,
    endedAt: row.ended_at,
    keptUntil: row.expires_at,
    rules: row.rules,
    turnTime: row.turn_time,
    turns: row.turns,
    players: { north: playerOf(row, "north"), south: playerOf(row, "south") },
    ...stored,
    result: JSON.parse(row.result) as Result,
    ratings: row.rated ? await changesOf(db, id) : null,
    tournament: tournament && kind ? { id: tournament, name: tournamentName(kind, creator) } : null,
  };
}

/**
 * This account's games, newest first, ended before the cursor's game if there is one, each with
 * the account's own rating change.
 */
async function listed(
  db: D1Database,
  accountId: string,
  before: [number, string] | null,
  limit = -1,
): Promise<(GameRow & ListedChange)[]> {
  const after = before ? "AND (ended_at, games.id) < (?2, ?3)" : "";
  const { results } = await db
    .prepare(
      `SELECT ${COLUMNS}, change.rating_before, change.deviation_before, change.volatility_before,
         change.rating, change.deviation, change.volatility
       FROM ${JOINED}
         LEFT JOIN rating_changes AS change ON change.game_id = games.id AND change.account_id = ?1
       WHERE (north_id = ?1 OR south_id = ?1) ${after}
       ORDER BY ended_at DESC, games.id DESC LIMIT ?4`,
    )
    .bind(accountId, ...(before ?? [null, null]), limit)
    .all<GameRow & ListedChange>();
  return results;
}

/** `GET /api/games/:id`: the game, which may change only by a rename or a deletion. */
async function showGame({ db, params }: Context): Promise<Response> {
  const id = params["id"] ?? "";
  if (!isGameId(id)) return malformed();
  const game = await readGame(db, id);
  if (!game) return problem(404, "no-game");
  return Response.json(game, { headers: { "Cache-Control": "no-cache" } });
}

/**
 * A page of the account's games, ended before `?before=<endedAt>-<id>` if it is given: the
 * account page's history, and a profile's games.
 */
export async function historyPage(db: D1Database, accountId: string, url: URL): Promise<Response> {
  const cursor = url.searchParams.get("before");
  const parsed = cursor === null ? null : CURSOR.exec(cursor);
  if (cursor !== null && !parsed) return malformed();
  const before: [number, string] | null = parsed ? [Number(parsed[1]), parsed[2] ?? ""] : null;
  // One more than a page, to know whether there is a next.
  const rows = await listed(db, accountId, before, HISTORY_PAGE + 1);
  const games = rows.slice(0, HISTORY_PAGE).map((row) => listingOf(row, accountId));
  const last = games.at(-1);
  const next = rows.length > HISTORY_PAGE && last ? `${last.endedAt}-${last.id}` : null;
  return answer({ games, next } satisfies GameHistory);
}

/** `GET /api/account/games`: a page of the signed-in account's history. */
function history({ db, url, signed }: Context): Promise<Response> {
  return historyPage(db, signed.account.id, url);
}

export const ARCHIVE_ROUTES: Record<string, Route> = {
  "GET /api/games/:id": { limited: "ARCHIVE_LIMIT", handle: showGame },
  "GET /api/account/games": {
    limited: "ARCHIVE_LIMIT",
    needs: "session",
    forClosed: true,
    handle: history,
  },
};

/** Deletes the games in which this account is the only account, as deleting it does. */
export function deleteGamesOf(db: D1Database, accountId: string): D1PreparedStatement {
  return db
    .prepare(
      `DELETE FROM games WHERE (north_id = ?1 OR south_id = ?1)
         AND coalesce(north_id, ?1) = ?1 AND coalesce(south_id, ?1) = ?1`,
    )
    .bind(accountId);
}

/**
 * Puts the account on each finished guest seat a sign-up's tokens held, which then keeps the game
 * with the account; how many seats it took.
 */
export async function claimGames(
  db: D1Database,
  seats: SignUp["seats"],
  accountId: string,
): Promise<number> {
  if (seats.length === 0) return 0;
  const hashes = await Promise.all(seats.map(({ token }) => hashOf(token)));
  const results = await db.batch(
    seats.flatMap(({ room }, index) =>
      SIDES.map((side) =>
        db
          .prepare(
            `UPDATE games SET ${side}_id = ?1, ${side}_signed = 1, ${side}_token = NULL,
               expires_at = NULL
             WHERE room = ?2 AND ${side}_token = ?3 AND ${side}_id IS NULL`,
          )
          .bind(accountId, room, hashes[index]),
      ),
    ),
  );
  return results.reduce((sum, { meta }) => sum + meta.changes, 0);
}

/** The data download's games: each with its links, and its opponent only as a kind of player. */
export async function gamesData(db: D1Database, accountId: string): Promise<AccountData["games"]> {
  return (await listed(db, accountId, null)).map((row) => {
    // The export's ratingChanges already hold the account's change in each rated game.
    const { id, endedAt, side, opponent, outcome, turns, turnTime } = listingOf(row, accountId);
    return {
      id,
      page: `https://spirecrown.com/g/${id}`,
      record: `https://spirecrown.com/api/games/${id}`,
      endedAt: new Date(endedAt).toISOString(),
      side,
      opponent: opponent.kind,
      outcome,
      turns,
      turnTime,
      rules: row.rules,
    };
  });
}
