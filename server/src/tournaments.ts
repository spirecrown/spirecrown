// The tournaments in D1: the routes that make, list, read, and cancel them, the Weekly Arena, and an
// account's results.
import {
  isTournamentId,
  newTournamentId,
  parseTournamentRequest,
  RESULTS_SHOWN,
  STARTS_WITHIN_DAYS,
  tournamentName,
  TOURNAMENTS_PER_DAY,
  WEEKLY,
} from "@spirecrown/protocol";
import type {
  LiveTurnTime,
  StandingRow,
  TournamentInfo,
  TournamentKind,
  TournamentList,
  TournamentListing,
  TournamentPage,
  TournamentResult,
  TournamentStatus,
} from "@spirecrown/protocol";
import { DAY_MS } from "./limits";
import { initTournament, randomBytes, tournamentStub } from "./rooms";
import { answer, done, malformed, problem } from "./routes";
import type { Context, Route } from "./routes";
import { standingsPage } from "./tournament";
import type { TournamentRecord } from "./tournament";

const MINUTE = 60_000;

/**
 * The tournaments each part of the list shows, so that it stays readable however many are made:
 * the Weekly Arena and the soonest upcoming, the Weekly Arena and the earliest in progress, and
 * the last finished (a guess: two pages of lichess's list).
 */
const LIST_SHOWN = 20;

/**
 * A player's tournament, if the account made fewer than ?9 since ?10. A cancelled one counts, so
 * that cancelling doesn't make room for more.
 */
const CREATE = `INSERT INTO tournaments (id, kind, created_by, created_at, starts_at, minutes,
    turn_time, rated, listed)
  SELECT ?1, 'player', ?2, ?3, ?4, ?5, ?6, ?7, ?8
  WHERE (SELECT count(*) FROM tournaments WHERE created_by = ?2 AND created_at > ?10) < ?9`;

/** The Weekly Arena at ?2, once. */
const WEEKLY_ROW = `INSERT INTO tournaments (id, kind, created_at, starts_at, minutes, turn_time,
    rated, listed, rated_games)
  VALUES (?1, 'weekly', ?3, ?2, ?4, 'standard', 1, 1, ?5)
  ON CONFLICT (starts_at) WHERE kind = 'weekly' DO NOTHING`;

/** When a tournament ends: its start and its length. */
const ENDS_AT = `t.starts_at + t.minutes * ${MINUTE}`;

/**
 * A tournament with its creator's name and its winner, rank 1, once finished. A cancelled one's
 * row stays a day, for TOURNAMENTS_PER_DAY, and is read by none of the queries built on this.
 */
const TOURNAMENT = `SELECT t.id, t.kind, c.name AS creator, t.starts_at, t.minutes, t.turn_time,
    t.rated, t.listed, t.status, t.players, t.rated_games, w.name AS winner, p.points AS winner_points
  FROM tournaments t
    LEFT JOIN accounts c ON c.id = t.created_by
    LEFT JOIN tournament_players p ON p.tournament_id = t.id AND p.rank = 1
    LEFT JOIN accounts w ON w.id = p.account_id`;

/** The first LIST_SHOWN listed tournaments with the status ?1, in this order. */
const LISTED = (order: string) => `${TOURNAMENT} WHERE t.listed = 1 AND t.status = ?1
  ORDER BY ${order} LIMIT ${LIST_SHOWN}`;

/** The Weekly Arena first, then by start. */
const WEEKLY_FIRST = "t.kind <> 'weekly', t.starts_at";

/** A finished tournament's standings, by rank, with each player's name now. */
const STANDINGS = `SELECT a.name, p.rank, p.rating, p.provisional, p.points, p.results, p.fire
  FROM tournament_players p LEFT JOIN accounts a ON a.id = p.account_id
  WHERE p.tournament_id = ? ORDER BY p.rank`;

/** Account ?1's places in finished tournaments, newest first, at most ?2 (all for -1). */
const RESULTS = `SELECT t.id, t.kind, c.name AS creator, ${ENDS_AT} AS ended_at, t.players,
    p.rank, p.points
  FROM tournament_players p
    JOIN tournaments t ON t.id = p.tournament_id
    LEFT JOIN accounts c ON c.id = t.created_by
  WHERE p.account_id = ?1 ORDER BY ended_at DESC LIMIT ?2`;

interface TournamentRow {
  id: string;
  kind: TournamentKind;
  creator: string | null;
  starts_at: number;
  minutes: number;
  turn_time: LiveTurnTime;
  rated: number;
  listed: number;
  status: TournamentStatus;
  players: number;
  rated_games: number | null;
  winner: string | null;
  winner_points: number | null;
}

interface StandingsRow {
  name: string | null;
  rank: number;
  rating: number;
  provisional: number;
  points: number;
  results: string;
  fire: number;
}

interface ResultRow {
  id: string;
  kind: TournamentKind;
  creator: string | null;
  ended_at: number;
  players: number;
  rank: number;
  points: number;
}

function infoOf(row: TournamentRow): TournamentInfo {
  const { id, kind, creator, minutes, status, players, winner, winner_points: points } = row;
  return {
    id,
    kind,
    name: tournamentName(kind, creator),
    startsAt: row.starts_at,
    minutes,
    turnTime: row.turn_time,
    rated: row.rated === 1,
    listed: row.listed === 1,
    status,
    players,
    ratedGames: row.rated_games,
    creator,
    winner: points === null ? null : { name: winner, points },
  };
}

function listingOf(row: TournamentRow): TournamentListing {
  const { id, name, startsAt, minutes, turnTime, rated, status, players, winner } = infoOf(row);
  return { id, name, startsAt, minutes, turnTime, rated, status, players, winner };
}

/** The tournament with this id as D1 has it, or null for none. */
export async function tournamentInfo(db: D1Database, id: string): Promise<TournamentInfo | null> {
  if (!isTournamentId(id)) return null;
  const row = await db
    .prepare(`${TOURNAMENT} WHERE t.id = ? AND t.status <> 'cancelled'`)
    .bind(id)
    .first<TournamentRow>();
  return row && infoOf(row);
}

/**
 * `POST /api/tournaments`: a player's tournament, starting from now to STARTS_WITHIN_DAYS ahead,
 * within TOURNAMENTS_PER_DAY a day; its object is made after its row, which is deleted again if
 * the object can't be.
 */
async function create({ env, db, body, now, signed }: Context): Promise<Response> {
  const request = parseTournamentRequest(body);
  const { startsAt } = request ?? { startsAt: -1 };
  if (!request || startsAt < now || startsAt > now + STARTS_WITHIN_DAYS * DAY_MS) {
    return malformed();
  }
  const { minutes, turnTime, rated, listed } = request;
  const { id: account, name } = signed.account;
  // A tournament id drawn twice is too rare to draw again for.
  const id = newTournamentId(randomBytes);
  const { meta } = await db
    .prepare(CREATE)
    .bind(
      id,
      account,
      now,
      startsAt,
      minutes,
      turnTime,
      rated ? 1 : 0,
      listed ? 1 : 0,
      TOURNAMENTS_PER_DAY,
      now - DAY_MS,
    )
    .run();
  if (meta.changes === 0) return problem(409, "tournament-limit");
  const record: TournamentRecord = {
    id,
    kind: "player",
    createdBy: account,
    creator: name,
    startsAt,
    minutes,
    turnTime,
    rated,
    listed,
    ratedGames: null,
    status: "created",
    paired: false,
  };
  if ((await initTournament(env, id, record).catch(() => 500)) !== 201) {
    await db.prepare("DELETE FROM tournaments WHERE id = ?").bind(id).run();
    return new Response(null, { status: 500 });
  }
  return answer({ id }, 201);
}

/**
 * `GET /api/tournaments`: the listed ones in progress and upcoming, the Weekly Arena first and then
 * by start, and the last finished.
 */
async function list({ db }: Context): Promise<Response> {
  const [started, upcoming, finished] = (await db.batch([
    db.prepare(LISTED(WEEKLY_FIRST)).bind("started"),
    db.prepare(LISTED(WEEKLY_FIRST)).bind("created"),
    db.prepare(LISTED(`${ENDS_AT} DESC`)).bind("finished"),
  ])) as D1Result<TournamentRow>[];
  const listings = (result: D1Result<TournamentRow> | undefined) =>
    (result?.results ?? []).map(listingOf);
  return answer({
    upcoming: listings(upcoming),
    started: listings(started),
    finished: listings(finished),
  } satisfies TournamentList);
}

/**
 * `GET /api/tournaments/:id?page=<n>`: the tournament, and once finished, that page of its
 * standings; a running one's standings come by its socket.
 */
async function show({ db, params, url }: Context): Promise<Response> {
  const id = params["id"] ?? "";
  const info = await tournamentInfo(db, id);
  if (!info) return problem(404, "not-found");
  let standings = null;
  if (info.status === "finished") {
    const { results } = await db.prepare(STANDINGS).bind(id).all<StandingsRow>();
    const rows = results.map((row): StandingRow => ({
      rank: row.rank,
      name: row.name,
      rating: { rating: row.rating, provisional: row.provisional === 1 },
      points: row.points,
      results: JSON.parse(row.results) as number[],
      fire: row.fire === 1,
      paused: false,
    }));
    standings = standingsPage(rows, Number(url.searchParams.get("page")) || 1);
  }
  return answer({ info, standings } satisfies TournamentPage);
}

/**
 * `DELETE /api/tournaments/:id`: the creator cancels the tournament before its start; its sockets
 * hear it, and its row is marked cancelled. Only a tournament D1 and its object both hold as not
 * started is cancelled, so that no answer of an object that is gone can cancel one that ran.
 */
async function cancel({ env, db, params, signed }: Context): Promise<Response> {
  const id = params["id"] ?? "";
  const row = isTournamentId(id)
    ? await db
        .prepare(
          "SELECT created_by, status FROM tournaments WHERE id = ? AND status <> 'cancelled'",
        )
        .bind(id)
        .first<{ created_by: string | null; status: TournamentStatus }>()
    : null;
  if (!row) return problem(404, "not-found");
  if (row.created_by !== signed.account.id) return problem(403, "other-account");
  if (row.status !== "created") return problem(409, "started");
  const { status } = await tournamentStub(env, id).fetch("https://tournament/cancel", {
    method: "POST",
  });
  if (status !== 204) return problem(409, "started");
  await db.prepare("UPDATE tournaments SET status = 'cancelled' WHERE id = ?").bind(id).run();
  return done();
}

/** Deletes the cancelled tournaments' rows once they no longer count toward TOURNAMENTS_PER_DAY. */
export function sweepCancelled(db: D1Database, now: number): D1PreparedStatement {
  return db
    .prepare("DELETE FROM tournaments WHERE status = 'cancelled' AND created_at <= ?")
    .bind(now - DAY_MS);
}

/** The next Weekly Arena's start after `now`: the next WEEKLY weekday at WEEKLY.hour, UTC. */
function nextWeekly(now: number): number {
  const date = new Date(now);
  const days = (WEEKLY.weekday - date.getUTCDay() + 7) % 7;
  const at = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate() + days,
    WEEKLY.hour,
  );
  return at > now ? at : at + 7 * DAY_MS;
}

/**
 * Makes the next Weekly Arena if it doesn't exist, and its object if that doesn't: the daily
 * trigger runs it, so a failure is made good the next day.
 */
export async function scheduleWeekly(env: Env, now: number): Promise<void> {
  const startsAt = nextWeekly(now);
  const { minutes, turnTime, rated, ratedGames } = WEEKLY;
  await env.DB.prepare(WEEKLY_ROW)
    .bind(newTournamentId(randomBytes), startsAt, now, minutes, ratedGames)
    .run();
  const row = await env.DB.prepare(
    "SELECT id FROM tournaments WHERE kind = 'weekly' AND starts_at = ?",
  )
    .bind(startsAt)
    .first<{ id: string }>();
  if (!row) return;
  // 201 and 409 both mean the object exists.
  await initTournament(env, row.id, {
    id: row.id,
    kind: "weekly",
    createdBy: null,
    startsAt,
    minutes,
    turnTime,
    rated,
    listed: true,
    ratedGames,
    status: "created",
    paired: false,
  });
}

async function resultsOf(db: D1Database, accountId: string, limit: number) {
  const { results } = await db.prepare(RESULTS).bind(accountId, limit).all<ResultRow>();
  return results.map(({ id, kind, creator, ended_at, players, rank, points }) => ({
    id,
    name: tournamentName(kind, creator),
    endedAt: ended_at,
    rank,
    players,
    points,
  }));
}

/** The account's places in finished tournaments, newest first, as its profile lists them. */
export function tournamentResults(db: D1Database, accountId: string): Promise<TournamentResult[]> {
  return resultsOf(db, accountId, RESULTS_SHOWN);
}

/** What the data download holds of the account's tournaments: every place, and those it made. */
export async function tournamentData(db: D1Database, accountId: string) {
  const [results, { results: made }] = await Promise.all([
    resultsOf(db, accountId, -1),
    db
      .prepare("SELECT id, starts_at FROM tournaments WHERE created_by = ? ORDER BY created_at")
      .bind(accountId)
      .all<{ id: string; starts_at: number }>(),
  ]);
  return {
    played: results.map(({ id, name, endedAt, rank, points }) => ({
      tournament: id,
      name,
      endedAt,
      rank,
      points,
    })),
    created: made.map(({ id, starts_at }) => ({ tournament: id, startsAt: starts_at })),
  };
}

export const TOURNAMENT_ROUTES: Record<string, Route> = {
  "POST /api/tournaments": { needs: "session", perAccount: true, handle: create },
  "GET /api/tournaments": { limited: "ARCHIVE_LIMIT", handle: list },
  "GET /api/tournaments/:id": { limited: "ARCHIVE_LIMIT", handle: show },
  "DELETE /api/tournaments/:id": { needs: "session", handle: cancel },
};
