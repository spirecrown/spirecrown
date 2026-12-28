// An account's public page, `/@/<name>`, and what `GET /api/players/<name>` answers for it. Like
// ratings.ts, it imports no Zod and only the engine's types, so the profile page loads no engine
// (`@spirecrown/protocol/profiles`).
import type { UnitType } from "@spirecrown/engine";
import type { RatingView } from "./ratings";

/** One day on the chart: the rating after the day's last rated game, `at` its end. */
export interface RatingPoint extends RatingView {
  at: number;
}

/** In how many of the account's games its team fielded at least one unit of this type. */
export interface UnitCount {
  unit: UnitType;
  games: number;
}

/** The account's archived games, as its history lists them, and how they ended for it. */
export interface Totals {
  games: number;
  won: number;
  lost: number;
  drew: number;
}

/** A finished tournament as the player's profile lists it: their place, of how many, and points. */
export interface TournamentResult {
  id: string;
  name: string;
  endedAt: number;
  rank: number;
  players: number;
  points: number;
}

/**
 * A profile. `rating` is null while the account is not rated: never rated, or not since a
 * moderator's reset.
 */
export type Profile =
  | {
      kind: "open";
      name: string;
      joinedAt: number;
      rating: (RatingView & { deviation: number; games: number }) | null;
      history: RatingPoint[];
      totals: Totals;
      units: UnitCount[];
      /** The finished tournaments the account played, newest first, at most RESULTS_SHOWN. */
      tournaments: TournamentResult[];
    }
  | { kind: "closed"; name: string };

/** The unit types a profile lists. A guess that fits a phone's screen. */
export const UNITS_SHOWN = 5;

/** The games a profile needs before search engines may list it. Lichess's rule, lila `page.scala`. */
export const INDEXED_GAMES = 10;

/** "/@/keltz". The names a path carries are `[A-Za-z0-9_-]` only, so none needs encoding. */
export function profilePath(name: string): string {
  return `/@/${name}`;
}

const PROFILE_PATH = /^\/@\/([^/]+)$/;

/**
 * The name a profile's path gives, as written: "keltz" for "/@/keltz"; undefined for any other
 * path. The name is not checked against the rules.
 */
export function profileName(path: string): string | undefined {
  return PROFILE_PATH.exec(path)?.[1];
}
