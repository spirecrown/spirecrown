// Daily games: the list of an account's, and the limit. It loads neither Zod nor the rules engine,
// so the pages that only show them can import it (`@spirecrown/protocol/daily`).
import type { DailyTurnTime } from "./messages";
import type { Player } from "./words";

/** The turn times of a daily game: one day or three days for every turn. */
export const DAILY_TURN_TIMES = ["day", "three-days"] as const;

/** Whether a turn time is a daily game's. */
export function isDaily(time: string): time is DailyTurnTime {
  return (DAILY_TURN_TIMES as readonly string[]).includes(time);
}

/** The daily games an account may be in at once, in play or waiting; the roadmap's number. */
export const DAILY_GAMES = 20;

/** `host` for a room the player opened, `paired` for an arena they sat at. */
export interface DailyStart {
  room: string;
  role: "host" | "paired";
}

/** One of the account's daily games, as My games lists it. */
export interface DailyListing {
  room: string;
  turnTime: DailyTurnTime;
  /** Open in the arenas, rather than an invite. */
  arena: boolean;
  /** When the account took its seat. */
  since: number;
  begun: boolean;
  yourTurn: boolean;
  /** The turn's deadline once the game has begun. */
  deadline: number | null;
  /** Null while waiting, `{ kind: "deleted" }` for a deleted account. */
  opponent: Player | null;
}

export interface DailyGames {
  games: DailyListing[];
  /** DAILY_GAMES, as the server counts it. */
  limit: number;
}

/** The daily arenas waiting for a second player, by turn time. */
export type DailyArenas = Record<DailyTurnTime, number>;
