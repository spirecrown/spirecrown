// The leaderboard, /leaderboard, and what `GET /api/leaderboard` answers for it. Like
// profiles.ts, it imports no Zod and no engine code, so the leaderboard page loads neither
// (`@spirecrown/protocol/leaderboard`).

/** A listed player: the name as spelled now, and the rating the list holds. */
export interface Leader {
  name: string;
  rating: number;
}

/** The list, highest first, and when it was made; `refreshedAt` is null before the first refresh. */
export interface Leaderboard {
  refreshedAt: number | null;
  players: Leader[];
}

/** The original's Top 100; lichess pages its leaderboards by 100. */
export const LEADERBOARD_SIZE = 100;

/** The original's and lichess's rule: a rated game within the week. */
export const LISTED_DAYS = 7;

/** Lichess refreshes its rankings every 10 minutes, lila `RankingApi.scala`. */
export const REFRESH_MINUTES = 10;
