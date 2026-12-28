// What the tests of the tournament pages share: the Weekly Arena of the tournaments plan's "What
// the player sees", its standings, a player's entry, and a link whose messages the test delivers
// by hand, since the tournament's own logic is tested on the server.
import type {
  Entry,
  StandingRow,
  StandingsPage,
  TournamentClientMessage,
  TournamentInfo,
  TournamentServerMessage,
} from "@spirecrown/protocol";
import { TOURNAMENT } from "./helpers";
import { loneLink } from "./online-helpers";
import type { Link } from "./online-helpers";

/** Saturday 12 December 2026, 17:00 UTC, when the plan's Weekly Arena starts. */
export const SATURDAY = Date.UTC(2026, 11, 12, 17);

export type TournamentLink = Link<TournamentClientMessage, TournamentServerMessage>;

export function tournamentLink(): TournamentLink {
  return loneLink<TournamentClientMessage, TournamentServerMessage>();
}

/** The Weekly Arena before its start, with 23 players joined. */
export function infoOf(over: Partial<TournamentInfo> = {}): TournamentInfo {
  return {
    id: TOURNAMENT,
    kind: "weekly",
    name: "Weekly Arena",
    startsAt: SATURDAY,
    minutes: 240,
    turnTime: "standard",
    rated: true,
    listed: true,
    status: "created",
    players: 23,
    ratedGames: 5,
    creator: null,
    winner: null,
    ...over,
  };
}

/** A row of the standings: a player rated 1500 with no game yet, unless told otherwise. */
export function row(
  rank: number,
  name: string | null,
  over: Partial<StandingRow> = {},
): StandingRow {
  return {
    rank,
    name,
    rating: { rating: 1500, provisional: false },
    points: 0,
    results: [],
    fire: false,
    paused: false,
    ...over,
  };
}

/** A page of the standings, the first of one unless told otherwise. */
export function standingsOf(rows: StandingRow[], over: Partial<StandingsPage> = {}): StandingsPage {
  return { page: 1, pages: 1, rows, ...over };
}

/** A player's entry: joined and not yet playing, unless told otherwise. */
export function entryOf(over: Partial<Entry> = {}): Entry {
  return {
    state: "joined",
    rank: 1,
    points: 0,
    fire: false,
    room: null,
    resumeAt: null,
    absent: false,
    ...over,
  };
}

/** The tournament's first message, and each later one: its info, a standings page, and its games. */
export function heard(
  info: TournamentInfo,
  rows: StandingRow[] = [],
  over: Partial<StandingsPage> = {},
): Extract<TournamentServerMessage, { type: "tournament" }> {
  return { type: "tournament", info, standings: standingsOf(rows, over), games: [] };
}
