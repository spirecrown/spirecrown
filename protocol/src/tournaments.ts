// Arena tournaments: the request that makes one, the socket's messages, what the pages show, and
// their words.
import * as z from "zod";
import { liveTurnTime, parseWith, team } from "./messages";
import type { LiveTurnTime } from "./messages";
import type { RatingView } from "./ratings";

export {
  endsAt,
  ordinal,
  PAIRINGS_CLOSE_MS,
  resultsText,
  STANDINGS_PAGE,
  STARTS_WITHIN_DAYS,
  tournamentFacts,
  tournamentName,
  tournamentPath,
  TOURNAMENTS_PER_DAY,
  tournamentTerms,
  weekdayAndTime,
} from "./tournament-words";

/** The lengths a player's tournament may run: from an hour, since a game can take half of one. */
export const TOURNAMENT_MINUTES = [60, 90, 120, 180, 240] as const;
/** How soon a player's tournament may start, in minutes: lichess's form offers 1 to 60. */
export const STARTS_IN_MINUTES = [5, 15, 30, 60] as const;
/** The tournament results a profile lists. */
export const RESULTS_SHOWN = 10;
/**
 * The Weekly Arena: Saturday (a guess, the day most players are free) at 17:00 UTC, lichess's
 * weekly hour, for its Weekly Rapid's 4 hours, rated, for accounts with lichess's 5 rated games.
 */
export const WEEKLY = {
  weekday: 6,
  hour: 17,
  minutes: 240,
  turnTime: "standard",
  rated: true,
  ratedGames: 5,
} as const;

/**
 * The body of `POST /api/tournaments`. A rated tournament has Standard turns, as a rated game
 * does, and is listed: an unlisted one is an invite in all but name.
 */
const tournamentRequest = z
  .strictObject({
    startsAt: z.int(),
    minutes: z.literal(TOURNAMENT_MINUTES),
    turnTime: liveTurnTime,
    rated: z.boolean(),
    listed: z.boolean(),
  })
  .refine(({ rated, turnTime, listed }) => !rated || (turnTime === "standard" && listed));
export type TournamentRequest = z.infer<typeof tournamentRequest>;

/** The body of `POST /api/tournaments`, or null for anything that is not exactly one. */
export function parseTournamentRequest(text: string): TournamentRequest | null {
  return parseWith(tournamentRequest, text);
}

const tournamentClientMessage = z.discriminatedUnion("type", [
  // Joins, or resumes after a pause, with this team.
  z.strictObject({ type: z.literal("join"), team }),
  // Changes the team for the next game.
  z.strictObject({ type: z.literal("team"), team }),
  // Before the start, leaves; after, pauses.
  z.strictObject({ type: z.literal("pause") }),
  // The standings page this socket shows.
  z.strictObject({ type: z.literal("page"), page: z.int().min(1) }),
  // The page holding this socket was hidden, or shown again.
  z.strictObject({ type: z.literal("away"), away: z.boolean() }),
]);
export type TournamentClientMessage = z.infer<typeof tournamentClientMessage>;

/** The message in this text, or null for anything that is not exactly one. */
export function parseTournamentMessage(text: string): TournamentClientMessage | null {
  return parseWith(tournamentClientMessage, text);
}

/** The Weekly Arena, which the daily trigger makes, or a player's own. */
export type TournamentKind = "weekly" | "player";

export type TournamentStatus = "created" | "started" | "finished";

/** A tournament as its page and its socket tell of it. */
export interface TournamentInfo {
  id: string;
  kind: TournamentKind;
  name: string;
  startsAt: number;
  minutes: number;
  turnTime: LiveTurnTime;
  rated: boolean;
  listed: boolean;
  status: TournamentStatus;
  players: number;
  /** The entry condition: the rated games a player needs to join; null for none. */
  ratedGames: number | null;
  /** The creator's name; null for the Weekly Arena and for a deleted account. */
  creator: string | null;
  winner: Winner | null;
}

/** Once a tournament has finished, rank 1: their name, null for a deleted player, and their points. */
export interface Winner {
  name: string | null;
  points: number;
}

/** A player's line in the standings. */
export interface StandingRow {
  rank: number;
  /** Null for a deleted player. */
  name: string | null;
  rating: RatingView;
  points: number;
  /** Each game's points, oldest first. */
  results: number[];
  /** On a streak: every result counts double. */
  fire: boolean;
  paused: boolean;
}

export interface StandingsPage {
  page: number;
  pages: number;
  rows: StandingRow[];
}

/** A tournament game in play, by its players' names. */
export interface PlayingView {
  room: string;
  /** Each player's name; null for a deleted player. */
  north: string | null;
  south: string | null;
}

/** A player's own place in the tournament, as their sockets hear it. */
export interface Entry {
  state: "joined" | "waiting" | "playing" | "paused";
  rank: number;
  points: number;
  fire: boolean;
  /** The room of the game in play. */
  room: string | null;
  /** While a pause can't be ended yet, when it can. */
  resumeAt: number | null;
  /** The pause came from not opening a game in time. */
  absent: boolean;
}

export type TournamentRefusal =
  | "malformed"
  | "rate"
  /** A join from a guest. */
  | "signed-out"
  /** A team the rules refuse, with validateTeam's list. */
  | "team"
  /** A join from an account without the rated games the tournament asks for, with how many. */
  | "condition"
  /** A resume before a pause's delay has passed. */
  | "resume-later"
  | "over"
  /** A team change or a pause from someone who hasn't joined. */
  | "not-joined";

export type TournamentServerMessage =
  /** The first message, and again whenever any of it changes, at most every STANDINGS_MS. */
  | { type: "tournament"; info: TournamentInfo; standings: StandingsPage; games: PlayingView[] }
  /** To the player's own sockets: their entry, or null for a socket that hasn't joined. */
  | { type: "you"; entry: Entry | null }
  /** To the two players: their game's room, which opens by itself. */
  | { type: "paired"; room: string; opponent: string }
  | { type: "refused"; reason: TournamentRefusal; rules?: string[]; have?: number }
  /** The creator cancelled the tournament before its start; it is gone. */
  | { type: "cancelled" };

/** A tournament as the list of tournaments shows it. */
export interface TournamentListing {
  id: string;
  name: string;
  startsAt: number;
  minutes: number;
  turnTime: LiveTurnTime;
  rated: boolean;
  status: TournamentStatus;
  players: number;
  winner: Winner | null;
}

/** `GET /api/tournaments`: the listed tournaments, upcoming and in progress by start, finished by end. */
export interface TournamentList {
  upcoming: TournamentListing[];
  started: TournamentListing[];
  finished: TournamentListing[];
}

/** `GET /api/tournaments/:id`: the tournament, and its standings once it has finished. */
export interface TournamentPage {
  info: TournamentInfo;
  standings: StandingsPage | null;
}
