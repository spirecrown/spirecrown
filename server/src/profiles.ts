// Profiles in D1: what `GET /api/players/<name>` answers for an account's public page, and the
// public pages of its games. Every number is read from the archive's own rows on each request, by
// indexed queries, so that none can drift from the games listed, and a rename, a closure, or a
// deletion shows at once.
import { count, gameDay, ratingText, UNITS_SHOWN } from "@spirecrown/protocol";
import type { Profile, RatingPoint, Totals, UnitCount } from "@spirecrown/protocol";
import { accountByName } from "./accounts";
import { historyPage } from "./archive";
import { grown, PROVISIONAL_DEVIATION, viewOf } from "./glicko";
import { DAY_MS } from "./limits";
import { RATING_COLUMNS, ratedOf } from "./ratings";
import type { RatingRow } from "./ratings";
import { problem } from "./routes";
import type { Context, Route } from "./routes";
import { tournamentResults } from "./tournaments";

type AccountRow = RatingRow & {
  id: string;
  name: string;
  created_at: number;
  closed_at: number | null;
  rating_reset_at: number | null;
};

/** The side the account sat on in a game, as the history's list chooses it. */
const OWN_SIDE = "CASE WHEN north_id = ?1 THEN 'north' ELSE 'south' END";

/** A rating change, as much of it as the chart draws. */
interface ChangePoint {
  at: number;
  rating: number;
  deviation: number;
}

/** The last change of each UTC day, in order: the chart's points. */
export function ratingPoints(changes: ChangePoint[]): RatingPoint[] {
  const points: RatingPoint[] = [];
  for (const { at, rating, deviation } of changes) {
    const last = points.at(-1);
    // A later change on the same UTC day takes the day's point.
    if (last && Math.floor(last.at / DAY_MS) === Math.floor(at / DAY_MS)) points.pop();
    points.push({ at, rating: Math.round(rating), provisional: deviation > PROVISIONAL_DEVIATION });
  }
  return points;
}

/**
 * The profile of the account this name finds, as it is at `now`; null for none. A moderator's
 * last reset starts the chart and the rated games' count again.
 */
export async function profileOf(
  db: D1Database,
  name: string,
  now: number,
): Promise<Profile | null> {
  const account = await accountByName<AccountRow>(
    db,
    name,
    `id, name, created_at, closed_at, rating_reset_at, ${RATING_COLUMNS}`,
  );
  if (!account) return null;
  if (account.closed_at !== null) return { kind: "closed", name: account.name };
  const [changes, totals, units] = (await db.batch([
    db
      .prepare(
        `SELECT at, rating, deviation FROM rating_changes
         WHERE account_id = ?1 AND at > coalesce(?2, -1) ORDER BY at`,
      )
      .bind(account.id, account.rating_reset_at),
    // A casual game may seat the account on both sides; each game counts once, for its own side.
    db
      .prepare(
        `SELECT count(*) AS games,
           coalesce(sum(json_extract(result, '$.kind') = 'draw'), 0) AS drew,
           coalesce(sum(json_extract(result, '$.winner') = ${OWN_SIDE}), 0) AS won
         FROM games WHERE north_id = ?1 OR south_id = ?1`,
      )
      .bind(account.id),
    db
      .prepare(
        `SELECT unit, count(*) AS games FROM games JOIN game_units ON game_id = games.id
         WHERE (north_id = ?1 OR south_id = ?1) AND side = ${OWN_SIDE}
         GROUP BY unit ORDER BY games DESC, unit LIMIT ?2`,
      )
      .bind(account.id, UNITS_SHOWN),
  ])) as [D1Result<ChangePoint>, D1Result<Omit<Totals, "lost">>, D1Result<UnitCount>];
  const points = changes.results;
  const { games, won, drew } = totals.results[0] ?? { games: 0, won: 0, drew: 0 };
  const live = grown(ratedOf(account), now);
  return {
    kind: "open",
    name: account.name,
    joinedAt: account.created_at,
    // The deviation is rounded up, so that the number shown is above 110 exactly when the rating
    // is provisional.
    rating:
      account.rated_at === null
        ? null
        : { ...viewOf(live), deviation: Math.ceil(live.deviation), games: points.length },
    history: ratingPoints(points),
    totals: { games, won, lost: games - won - drew, drew },
    units: units.results,
    tournaments: await tournamentResults(db, account.id),
  };
}

/** A link preview's description of the profile. */
export function describe(profile: Profile): string {
  if (profile.kind === "closed") return "This account is closed.";
  const { name, rating, totals, joinedAt } = profile;
  const games = `${count(totals.games, "game", "games")} in all`;
  const joined = `Joined ${gameDay(joinedAt)}.`;
  if (!rating) return `${name} plays Spirecrown, with ${games}. ${joined}`;
  const rated = count(rating.games, "rated game", "rated games");
  return `${name} plays Spirecrown. Rated ${ratingText(rating)} over ${rated}, with ${games}. ${joined}`;
}

/** `GET /api/players/:name`: the profile, never cached, since a rename or a deletion changes it. */
async function showProfile({ db, params, now }: Context): Promise<Response> {
  const profile = await profileOf(db, params["name"] ?? "", now);
  if (!profile) return problem(404, "not-found");
  return Response.json(profile, { headers: { "Cache-Control": "no-cache" } });
}

/** `GET /api/players/:name/games?before=<endedAt>-<id>`: a page of the account's games. */
async function playerGames({ db, params, url }: Context): Promise<Response> {
  const account = await accountByName<{ id: string; closed_at: number | null }>(
    db,
    params["name"] ?? "",
    "id, closed_at",
  );
  if (!account) return problem(404, "not-found");
  if (account.closed_at !== null) return problem(403, "closed");
  return historyPage(db, account.id, url);
}

export const PROFILE_ROUTES: Record<string, Route> = {
  "GET /api/players/:name": { limited: "ARCHIVE_LIMIT", handle: showProfile },
  "GET /api/players/:name/games": { limited: "ARCHIVE_LIMIT", handle: playerGames },
};
