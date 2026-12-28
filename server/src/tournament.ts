import { SIDES, validateTeam } from "@spirecrown/engine";
import type { Placement, Result, Side } from "@spirecrown/engine";
import {
  newRoomId,
  newSeatToken,
  PAIRINGS_CLOSE_MS,
  STANDINGS_PAGE,
  tournamentName,
} from "@spirecrown/protocol";
import type {
  Entry,
  LiveTurnTime,
  PlayingView,
  RatingView,
  StandingRow,
  StandingsPage,
  TournamentInfo,
  TournamentKind,
  TournamentRefusal,
  TournamentStatus,
} from "@spirecrown/protocol";
import { outcomeFor } from "@spirecrown/protocol/notices";
import {
  JOIN_WINDOW_MS,
  JOINS_PER_WINDOW,
  OPENING_MS,
  PAIRING_MS,
  PAUSE_FIRST_MS,
  PAUSE_LATER_MS,
  PAUSE_RANKS,
  PAUSE_RESET_MS,
  RETRY_MS,
  TOURNAMENT_FINISHED_MS,
  WAITED_MS,
} from "./limits";
import { pairWave, waveDue } from "./pairing";
import type { Candidate } from "./pairing";
import type { Seat } from "./room";
import { onFire, performance, scoreGame } from "./sheet";
import type { Scored } from "./sheet";

const MINUTE = 60_000;

/** Everything a tournament keeps of itself, besides its players and pairings. */
export interface TournamentRecord {
  id: string;
  kind: TournamentKind;
  /** The creator's account; null for the Weekly Arena. */
  createdBy: string | null;
  /** The creator's name, which names the tournament; null once the account is deleted. */
  creator?: string | null;
  startsAt: number;
  minutes: number;
  turnTime: LiveTurnTime;
  rated: boolean;
  listed: boolean;
  /** The entry condition: the rated games a player needs to join; null for none. */
  ratedGames: number | null;
  status: TournamentStatus;
  /** Whether any pairing has been made: until then, any two waiting make a wave. */
  paired: boolean;
  /** Its creator cancelled it before the start. */
  cancelled?: true;
  /** The joins of each player who left before the start, so that leaving resets no limit. */
  left?: Record<string, number[]>;
  /** When D1 came to hold the final standings. */
  written?: number;
}

/** A player in the tournament. */
export interface Entrant {
  account: string;
  /** The account's name; null once the account is deleted, which ends its pairings. */
  name: string | null;
  /** The rating at the join, and after each rated game since. */
  rating: RatingView;
  team: Placement[];
  joinedAt: number;
  sheet: Scored[];
  /** Each game's opponent's rating after the game, for the performance, in the sheet's order. */
  opponents: number[];
  /** The account of the last opponent. */
  last: string | null;
  paused: boolean;
  /** The pause came from not opening a game in time. */
  absent: boolean;
  /** The pauses counted toward the delay, and when the last of them began. */
  pauses: number;
  pausedAt: number | null;
  /** When the player began waiting; null while they aren't. */
  waitingSince: number | null;
  /** The room of their game in play. */
  playing: string | null;
  /** The joins and resumes within the last JOIN_WINDOW_MS. */
  joins: number[];
}

/** A room the tournament made for one pairing, kept until its outcome is heard. */
export interface Pairing {
  room: string;
  north: string;
  south: string;
  at: number;
}

/** What a wave asks the object to make: a room with both seats taken. */
export interface NewRoom {
  room: string;
  tournament: { id: string; name: string };
  seats: Record<Side, Seat>;
}

/**
 * How a tournament room went: its archived game, with each side's rating after it if it was
 * rated; or, for a room that expired with no game, the sides whose players arrived.
 */
export type GameOutcome =
  | {
      kind: "played";
      game: string;
      result: Result;
      turns: number;
      ratings: Record<Side, RatingView | null>;
    }
  | { kind: "void"; arrived: Side[] };

/** Why a player's message was refused, as the `refused` message carries it. */
export interface Refused {
  reason: TournamentRefusal;
  rules?: string[];
  have?: number;
}

/** A player's line in the final standings, as D1 keeps it. */
export interface FinalRow {
  rank: number;
  account: string;
  rating: RatingView;
  points: number;
  results: number[];
  fire: boolean;
  performance: number | null;
}

export interface TournamentContext {
  now(): number;
  random(bytes: number): Uint8Array;
  /** Whether a device of this account holds the tournament's socket. */
  waiting(account: string): boolean;
  /** Every duration the tournament keeps runs this many times as fast, as a room's turns do. */
  timeScale: number;
}

interface Ranked {
  entrant: Entrant;
  rank: number;
  points: number;
  performance: number | null;
}

function points(sheet: Scored[]): number {
  return sheet.reduce((sum, game) => sum + game.points, 0);
}

/** Page `n` of these standings, STANDINGS_PAGE rows each, within the pages there are. */
export function standingsPage(rows: StandingRow[], n: number): StandingsPage {
  const pages = Math.max(1, Math.ceil(rows.length / STANDINGS_PAGE));
  const page = Math.min(Math.max(1, Math.floor(n)), pages);
  return { page, pages, rows: rows.slice((page - 1) * STANDINGS_PAGE, page * STANDINGS_PAGE) };
}

/** One tournament: its players, its pairings, its waves, and its standings, with no Cloudflare API. */
export class Tournament {
  readonly #record: TournamentRecord;
  readonly #entrants: Map<string, Entrant>;
  readonly #pairings: Map<string, Pairing>;
  readonly #context: TournamentContext;

  constructor(
    record: TournamentRecord,
    entrants: Entrant[],
    pairings: Pairing[],
    context: TournamentContext,
  ) {
    this.#record = record;
    this.#entrants = new Map(entrants.map((entrant) => [entrant.account, entrant]));
    this.#pairings = new Map(pairings.map((pairing) => [pairing.room, pairing]));
    this.#context = context;
  }

  get record(): TournamentRecord {
    return this.#record;
  }

  get entrants(): Entrant[] {
    return [...this.#entrants.values()];
  }

  get pairings(): Pairing[] {
    return [...this.#pairings.values()];
  }

  get name(): string {
    return tournamentName(this.#record.kind, this.#record.creator ?? null);
  }

  /** When the tournament ends: its length after the start. */
  get endsAt(): number {
    const { startsAt, minutes } = this.#record;
    return startsAt + this.#scaled(minutes * MINUTE);
  }

  /**
   * Adds the player, or resumes one who paused. Refused once the tournament is over, without the
   * rated games it asks for, with a team the rules refuse, before a pause's delay has passed, and
   * past JOINS_PER_WINDOW joins in JOIN_WINDOW_MS.
   */
  join(
    account: string,
    name: string,
    rating: RatingView,
    team: Placement[],
    ratedGames: number,
  ): Refused | null {
    const now = this.#context.now();
    const { status, ratedGames: needed } = this.#record;
    if (status === "finished") return { reason: "over" };
    if (needed !== null && ratedGames < needed) return { reason: "condition", have: ratedGames };
    const rules = validateTeam(team);
    if (rules.length > 0) return { reason: "team", rules };
    const entrant = this.#entrants.get(account);
    if (entrant && this.#resumeAt(entrant) !== null) return { reason: "resume-later" };
    const history = entrant?.joins ?? this.#record.left?.[account] ?? [];
    const joins = history.filter((at) => now - at < JOIN_WINDOW_MS);
    if (joins.length >= JOINS_PER_WINDOW) return { reason: "rate" };
    const joined: Entrant = entrant ?? {
      account,
      name,
      rating,
      team,
      joinedAt: now,
      sheet: [],
      opponents: [],
      last: null,
      paused: false,
      absent: false,
      pauses: 0,
      pausedAt: null,
      waitingSince: null,
      playing: null,
      joins: [],
    };
    Object.assign(joined, { name, team, paused: false, absent: false, joins: [...joins, now] });
    this.#entrants.set(account, joined);
    this.present(account);
    return null;
  }

  /** Changes the team the player's next game is played with. */
  changeTeam(account: string, team: Placement[]): Refused | null {
    const entrant = this.#entrants.get(account);
    if (!entrant) return { reason: "not-joined" };
    const rules = validateTeam(team);
    if (rules.length > 0) return { reason: "team", rules };
    entrant.team = team;
    return null;
  }

  /**
   * Before the start, removes the player; after, pauses them, which takes them out of the waves
   * until they resume. A player in the top PAUSE_RANKS waits to resume: PAUSE_FIRST_MS the first
   * time and PAUSE_LATER_MS after, until PAUSE_RESET_MS pass without a pause.
   */
  pause(account: string): Refused | null {
    const entrant = this.#entrants.get(account);
    if (!entrant) return { reason: "not-joined" };
    const { status } = this.#record;
    if (status === "finished") return { reason: "over" };
    if (status === "created") {
      this.#entrants.delete(account);
      this.#record.left = { ...this.#record.left, [account]: entrant.joins };
      return null;
    }
    if (entrant.paused) return null;
    const now = this.#context.now();
    if (this.#rankOf(account) <= PAUSE_RANKS) {
      const fresh =
        entrant.pausedAt === null || now - entrant.pausedAt >= this.#scaled(PAUSE_RESET_MS);
      entrant.pauses = fresh ? 1 : entrant.pauses + 1;
      entrant.pausedAt = now;
    }
    entrant.paused = true;
    this.present(account);
    return null;
  }

  /** A device of the account opened the tournament's socket, or the last one closed. */
  present(account: string): void {
    const entrant = this.#entrants.get(account);
    if (!entrant) return;
    const free = this.#record.status === "started" && !entrant.paused && !entrant.playing;
    entrant.waitingSince =
      free && this.#context.waiting(account) ? (entrant.waitingSince ?? this.#context.now()) : null;
  }

  start(): void {
    this.#record.status = "started";
    delete this.#record.left;
    for (const entrant of this.#entrants.values()) this.present(entrant.account);
  }

  finish(): void {
    this.#record.status = "finished";
    for (const entrant of this.#entrants.values()) entrant.waitingSince = null;
  }

  cancel(): void {
    this.#record.cancelled = true;
  }

  /**
   * Each player's name and the creator's as their accounts have them now: an account missing from
   * `names` was deleted.
   */
  rename(names: Map<string, string>): void {
    for (const entrant of this.#entrants.values()) {
      entrant.name = names.get(entrant.account) ?? null;
    }
    const { createdBy } = this.#record;
    if (createdBy !== null) this.#record.creator = names.get(createdBy) ?? null;
  }

  /** D1 holds the final standings. */
  written(): void {
    this.#record.written = this.#context.now();
  }

  /**
   * Pairs the waiting players when a wave is due, each pair in a new room with both seats taken,
   * and marks both playing. Nobody is paired in the last PAIRINGS_CLOSE_MS.
   */
  wave(): NewRoom[] {
    const now = this.#context.now();
    const { status, startsAt, paired } = this.#record;
    if (status !== "started" || now > this.endsAt - this.#scaled(PAIRINGS_CLOSE_MS)) return [];
    const waiting = this.#candidates();
    const active = this.entrants.filter(({ paused }) => !paused).length;
    const players = this.#entrants.size;
    const waited = this.#scaled(WAITED_MS);
    if (!waveDue({ waiting, active, paired, now, players, waited })) return [];
    const opening = now < startsAt + this.#scaled(OPENING_MS);
    return pairWave(waiting, { opening, duel: active === 2 }).map(([north, south]) =>
      this.#pair(north, south, now),
    );
  }

  /**
   * How a room's game went, heard once per room while the tournament runs: a game scores both
   * sheets, a rated one's ratings become the players', and both are free; a room with no game
   * pauses whoever didn't arrive. Whether it changed anything.
   */
  played(room: string, outcome: GameOutcome): boolean {
    const pairing = this.#pairings.get(room);
    if (!pairing || this.#record.status !== "started") return false;
    this.#pairings.delete(room);
    const seated = {
      north: this.#entrants.get(pairing.north),
      south: this.#entrants.get(pairing.south),
    };
    for (const side of SIDES) {
      const entrant = seated[side];
      if (entrant) {
        entrant.playing = null;
        if (outcome.kind === "void" && !outcome.arrived.includes(side)) {
          Object.assign(entrant, { paused: true, absent: true });
        }
        if (outcome.kind === "played") entrant.rating = outcome.ratings[side] ?? entrant.rating;
      }
    }
    if (outcome.kind === "played") {
      for (const side of SIDES) {
        const entrant = seated[side];
        const opponent = seated[side === "north" ? "south" : "north"];
        if (entrant && opponent) {
          entrant.sheet.push(
            scoreGame(entrant.sheet, outcomeFor(side, outcome.result), outcome.turns),
          );
          entrant.opponents.push(opponent.rating.rating);
          entrant.last = opponent.account;
        }
      }
    }
    for (const side of SIDES) this.present(seated[side]?.account ?? "");
    return true;
  }

  /** The players by points, then performance (or rating with no game), then rating, then name. */
  standings(): StandingRow[] {
    return this.#ranked().map(({ entrant, rank, points }) => ({
      rank,
      name: entrant.name,
      rating: entrant.rating,
      points,
      results: entrant.sheet.map((game) => game.points),
      fire: onFire(entrant.sheet),
      paused: entrant.paused,
    }));
  }

  /** Page `n` of the standings. */
  page(n: number): StandingsPage {
    return standingsPage(this.standings(), n);
  }

  /** Each player's place in the tournament, by account. */
  entries(): Map<string, Entry> {
    return new Map(
      this.#ranked().map(({ entrant, rank, points }) => [
        entrant.account,
        {
          state: this.#stateOf(entrant),
          rank,
          points,
          fire: onFire(entrant.sheet),
          room: entrant.playing,
          resumeAt: this.#resumeAt(entrant),
          absent: entrant.absent,
        },
      ]),
    );
  }

  /** The account's place in the tournament, or null if it hasn't joined. */
  entry(account: string): Entry | null {
    return this.entries().get(account) ?? null;
  }

  /** The games in play while the tournament runs. */
  games(): PlayingView[] {
    if (this.#record.status !== "started") return [];
    const nameOf = (account: string) => this.#entrants.get(account)?.name ?? null;
    return this.pairings.map(({ room, north, south }) => ({
      room,
      north: nameOf(north),
      south: nameOf(south),
    }));
  }

  /** The tournament as its page tells of it. */
  info(): TournamentInfo {
    const { id, kind, startsAt, minutes, turnTime, rated, listed, status, ratedGames } =
      this.#record;
    const [first] = this.#ranked();
    const winner =
      status === "finished" && first && first.entrant.sheet.length > 0
        ? { name: first.entrant.name, points: first.points }
        : null;
    return {
      id,
      kind,
      name: this.name,
      startsAt,
      minutes,
      turnTime,
      rated,
      listed,
      status,
      players: this.#entrants.size,
      ratedGames,
      creator: this.#record.creator ?? null,
      winner,
    };
  }

  /**
   * When the object wakes next: the start; while it runs, PAIRING_MS from now while two players
   * wait, else the end; once finished, RETRY_MS from now until D1 holds the results, and
   * TOURNAMENT_FINISHED_MS after.
   */
  nextWake(): number {
    const now = this.#context.now();
    const { status, startsAt, written } = this.#record;
    if (status === "created") return startsAt;
    if (status === "finished") {
      return written === undefined ? now + RETRY_MS : written + TOURNAMENT_FINISHED_MS;
    }
    const open = now <= this.endsAt - this.#scaled(PAIRINGS_CLOSE_MS);
    return open && this.#candidates().length >= 2 ? now + PAIRING_MS : this.endsAt;
  }

  /** The D1 row's changing columns. */
  get row(): { status: TournamentStatus; players: number; winner: string | null } {
    const [first] = this.#ranked();
    const finished = this.#record.status === "finished" && first?.entrant.sheet.length;
    return {
      status: this.#record.status,
      players: this.#entrants.size,
      winner: finished ? first.entrant.account : null,
    };
  }

  /** The final standings once finished, none if no game was played; null before the end. */
  get results(): FinalRow[] | null {
    if (this.#record.status !== "finished") return null;
    const ranked = this.#ranked();
    if (ranked.every(({ entrant }) => entrant.sheet.length === 0)) return [];
    return ranked.map(({ entrant, rank, points, performance }) => ({
      rank,
      account: entrant.account,
      rating: entrant.rating,
      points,
      results: entrant.sheet.map((game) => game.points),
      fire: onFire(entrant.sheet),
      performance,
    }));
  }

  #scaled(ms: number): number {
    return ms / this.#context.timeScale;
  }

  #stateOf(entrant: Entrant): Entry["state"] {
    if (this.#record.status !== "started") return "joined";
    if (entrant.playing) return "playing";
    return entrant.paused ? "paused" : "waiting";
  }

  /** While a top player's pause can't be ended yet, when it can; null otherwise. */
  #resumeAt(entrant: Entrant): number | null {
    const { paused, absent, pausedAt, pauses } = entrant;
    if (!paused || absent || pausedAt === null) return null;
    const at = pausedAt + this.#scaled(pauses > 1 ? PAUSE_LATER_MS : PAUSE_FIRST_MS);
    return at > this.#context.now() ? at : null;
  }

  #rankOf(account: string): number {
    return this.#ranked().find(({ entrant }) => entrant.account === account)?.rank ?? Infinity;
  }

  /**
   * Every player ranked: by points, then by performance, or rating for a player with no game, as
   * lila's `magicScore`; then by rating, then by name, so that two runs agree.
   */
  #ranked(): Ranked[] {
    const scored = this.entrants.map((entrant) => ({
      entrant,
      points: points(entrant.sheet),
      performance: performance(
        entrant.sheet.map(({ outcome }, index) => ({
          opponent: entrant.opponents[index] ?? 0,
          outcome,
        })),
      ),
    }));
    const name = ({ entrant }: (typeof scored)[number]) => entrant.name ?? "";
    scored.sort(
      (a, b) =>
        b.points - a.points ||
        (b.performance ?? b.entrant.rating.rating) - (a.performance ?? a.entrant.rating.rating) ||
        b.entrant.rating.rating - a.entrant.rating.rating ||
        (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0),
    );
    return scored.map((each, index) => ({ ...each, rank: index + 1 }));
  }

  /** The players waiting now, with their place, for a wave. */
  #candidates(): Candidate[] {
    if (this.#record.status !== "started") return [];
    const now = this.#context.now();
    return this.#ranked()
      .filter(({ entrant }) => {
        const { account, name, paused, playing } = entrant;
        return name !== null && !paused && !playing && this.#context.waiting(account);
      })
      .map(({ entrant, rank }) => ({
        account: entrant.account,
        rank,
        rating: entrant.rating.rating,
        last: entrant.last,
        since: entrant.waitingSince ?? now,
      }));
  }

  /**
   * A new room for the pair, both seats taken with their accounts and teams, and in a rated
   * tournament their ratings, as a room keeps a rating only in a rated game.
   */
  #pair(north: string, south: string, now: number): NewRoom {
    const { random } = this.#context;
    const room = newRoomId(random);
    const seat = (account: string): Seat => {
      const entrant = this.#entrants.get(account);
      const name = entrant?.name;
      if (!entrant || !name) throw new Error(`${account} is not a player in the tournament.`);
      entrant.playing = room;
      entrant.waitingSince = null;
      const { rating, team } = entrant;
      return {
        token: newSeatToken(random),
        team,
        rematch: false,
        account: { id: account, name, ...(this.#record.rated && { rating }) },
      };
    };
    this.#pairings.set(room, { room, north, south, at: now });
    this.#record.paired = true;
    return {
      room,
      tournament: { id: this.#record.id, name: this.name },
      seats: { north: seat(north), south: seat(south) },
    };
  }
}
