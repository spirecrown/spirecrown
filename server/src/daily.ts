// Daily games: the routes that start and list them, and the index each daily room keeps in D1.
import { DAILY_GAMES, newRoomId, parseDailyRequest } from "@spirecrown/protocol";
import type {
  AccountData,
  DailyArenas,
  DailyGames,
  DailyListing,
  DailyStart,
  DailyTurnTime,
} from "@spirecrown/protocol";
import { ARRIVAL_MS, DAILY_WAITING_MS, DAY_MS } from "./limits";
import type { IndexRow } from "./room";
import { initRoom, randomBytes } from "./rooms";
import { answer, malformed, problem } from "./routes";
import type { Context, Route } from "./routes";

/**
 * The account's slot in a daily room, if it has fewer than ?5 rows; a second call for the same
 * room changes nothing. One statement on D1's one writer, so two at once can't pass ?5. The row
 * is open in the arenas only once the room writes that its player is seated, so a slot whose seat
 * isn't taken yet, or whose game has just begun, is never handed out.
 */
const RESERVE = `INSERT INTO daily_games (account_id, room, turn_time, arena, since)
  SELECT ?1, ?2, ?3, 0, ?4 WHERE (SELECT count(*) FROM daily_games WHERE account_id = ?1) < ?5
  ON CONFLICT (account_id, room) DO NOTHING`;

/**
 * The open arenas Quick game may hand account ?1 at ?2: not its own, its player's account open,
 * and not handed to a sitter in the last ?3 ms.
 */
const OPEN = `FROM daily_games d JOIN accounts a ON a.id = d.account_id
  WHERE d.arena = 1 AND d.begun = 0 AND d.account_id != ?1 AND a.closed_at IS NULL
    AND (d.offered_at IS NULL OR d.offered_at <= ?2 - ?3)`;

/** The oldest open arena with the turn time ?4, held for its sitter. */
const SIT = `UPDATE daily_games SET offered_at = ?2 WHERE (account_id, room) = (
    SELECT d.account_id, d.room ${OPEN} AND d.turn_time = ?4 ORDER BY d.since LIMIT 1)
  RETURNING room`;

/** The account's games, its turns first by deadline, then theirs, then those waiting. */
const MINE = `SELECT d.room, d.turn_time, d.arena, d.since, d.begun, d.to_move, d.deadline,
    o.name AS opponent
  FROM daily_games d LEFT JOIN accounts o ON o.id = d.opponent_id
  WHERE d.account_id = ?1
  ORDER BY d.begun DESC, d.to_move DESC, d.deadline, d.since DESC`;

const WAITING = `SELECT d.turn_time, count(*) AS n ${OPEN} GROUP BY d.turn_time`;

/**
 * One seat's row as the room has it now. An opponent whose account was deleted since is written as
 * none, as its deletion left the row.
 */
const INDEX = `UPDATE daily_games SET opponent_id = (SELECT id FROM accounts WHERE id = ?3),
    arena = ?4, begun = ?5, to_move = ?6, deadline = ?7
  WHERE account_id = ?1 AND room = ?2`;

interface MineRow {
  room: string;
  turn_time: DailyTurnTime;
  arena: number;
  since: number;
  begun: number;
  to_move: number;
  deadline: number | null;
  opponent: string | null;
}

/** How many daily games the account is in. */
async function countOf(db: D1Database, accountId: string): Promise<number> {
  const row = await db
    .prepare("SELECT count(*) AS n FROM daily_games WHERE account_id = ?")
    .bind(accountId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * Starts a daily game: with `arena`, at the oldest arena Quick game may hand out, or else in a new
 * room, listed in the arenas with `arena`. The account's slot is taken first, so every room it
 * opens and every arena it is handed counts within DAILY_GAMES; the seat itself is taken by the
 * player's join, and a join the room refuses gives the slot back.
 */
async function start({ body, db, env, now, signed }: Context): Promise<Response> {
  const request = parseDailyRequest(body);
  if (!request) return malformed();
  const { id } = signed.account;
  if ((await countOf(db, id)) >= DAILY_GAMES) return problem(409, "daily-limit");
  const { turnTime, arena } = request;
  const sat = arena
    ? await db.prepare(SIT).bind(id, now, ARRIVAL_MS, turnTime).first<{ room: string }>()
    : null;
  const room = sat?.room ?? newRoomId(randomBytes);
  if ((await reserve(db, id, room, turnTime, now)) === "over") return problem(409, "daily-limit");
  if (sat) return answer({ room, role: "paired" } satisfies DailyStart);
  // A room id drawn twice is too rare to draw again for.
  if ((await initRoom(env, room, { turnTime }, arena ? { listed: true } : {})) !== 201) {
    await release(db, id, room);
    return new Response(null, { status: 500 });
  }
  return answer({ room, role: "host" } satisfies DailyStart, 201);
}

/** The account's daily games, and the limit. */
async function mine({ db, signed }: Context): Promise<Response> {
  const { results } = await db.prepare(MINE).bind(signed.account.id).all<MineRow>();
  const games = results.map((row): DailyListing => ({
    room: row.room,
    turnTime: row.turn_time,
    arena: row.arena === 1,
    since: row.since,
    begun: row.begun === 1,
    yourTurn: row.to_move === 1,
    deadline: row.deadline,
    opponent: opponentOf(row),
  }));
  return answer({ games, limit: DAILY_GAMES } satisfies DailyGames);
}

/** The opponent: none while waiting, and deleted once begun with no account. */
function opponentOf({ begun, opponent }: MineRow): DailyListing["opponent"] {
  if (opponent !== null) return { kind: "account", name: opponent };
  return begun === 1 ? { kind: "deleted" } : null;
}

/** How many daily arenas Quick game could seat the account at now, at each turn time. */
async function arenas({ db, now, signed }: Context): Promise<Response> {
  const { results } = await db
    .prepare(WAITING)
    .bind(signed.account.id, now, ARRIVAL_MS)
    .all<{ turn_time: DailyTurnTime; n: number }>();
  const counts: DailyArenas = { day: 0, "three-days": 0 };
  for (const { turn_time, n } of results) counts[turn_time] = n;
  return answer(counts);
}

export const DAILY_ROUTES: Record<string, Route> = {
  "POST /api/daily": { needs: "session", perAccount: true, handle: start },
  "GET /api/daily": { needs: "session", handle: mine },
  "GET /api/daily/arenas": { limited: "ARCHIVE_LIMIT", needs: "session", handle: arenas },
};

/** A slot taken: `new` for one just taken, `had` for one already held, `over` at the limit. */
export type Reserved = "new" | "had" | "over";

/** Takes the account's slot in a daily room in the index, within DAILY_GAMES. */
export async function reserve(
  db: D1Database,
  accountId: string,
  room: string,
  turnTime: DailyTurnTime,
  now: number,
): Promise<Reserved> {
  const { meta } = await db
    .prepare(RESERVE)
    .bind(accountId, room, turnTime, now, DAILY_GAMES)
    .run();
  if (meta.changes === 1) return "new";
  const held = await db
    .prepare("SELECT 1 FROM daily_games WHERE account_id = ? AND room = ?")
    .bind(accountId, room)
    .first();
  return held ? "had" : "over";
}

/** Gives back a slot in the index whose join took no seat. */
export async function release(db: D1Database, accountId: string, room: string): Promise<void> {
  await db
    .prepare("DELETE FROM daily_games WHERE account_id = ? AND room = ?")
    .bind(accountId, room)
    .run();
}

/** Writes the room's rows as the room has them; null deletes them. */
export async function writeIndex(
  db: D1Database,
  room: string,
  rows: IndexRow[] | null,
): Promise<void> {
  if (!rows) {
    await db.prepare("DELETE FROM daily_games WHERE room = ?").bind(room).run();
    return;
  }
  if (rows.length === 0) return;
  await db.batch(
    rows.map((row) =>
      db
        .prepare(INDEX)
        .bind(
          row.account,
          room,
          row.opponent,
          Number(row.arena),
          Number(row.begun),
          Number(row.toMove),
          row.deadline,
        ),
    ),
  );
}

/**
 * Deletes the rows no room holds any longer, a day after the latest its room would have deleted
 * them: a slot whose game hasn't begun outlives the room's wait, and a game in play its turn's
 * deadline. A failed write, or a join as its room was deleted, can leave one behind.
 */
export function sweepDaily(db: D1Database, now: number): D1PreparedStatement {
  return db
    .prepare(
      "DELETE FROM daily_games WHERE (begun = 0 AND since <= ?) OR (begun = 1 AND deadline <= ?)",
    )
    .bind(now - DAILY_WAITING_MS - DAY_MS, now - DAY_MS);
}

/** The account's daily games, for "Download my data". */
export async function dailyData(db: D1Database, accountId: string): Promise<AccountData["daily"]> {
  const { results } = await db
    .prepare(
      "SELECT room, turn_time, arena, since FROM daily_games WHERE account_id = ? ORDER BY since",
    )
    .bind(accountId)
    .all<{ room: string; turn_time: DailyTurnTime; arena: number; since: number }>();
  return results.map((row) => ({
    room: row.room,
    turnTime: row.turn_time,
    arena: row.arena === 1,
    since: new Date(row.since).toISOString(),
  }));
}
