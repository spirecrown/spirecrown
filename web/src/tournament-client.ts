import type { Placement } from "@spirecrown/engine";
import type {
  Entry,
  PlayingView,
  StandingsPage,
  TournamentClientMessage,
  TournamentInfo,
  TournamentServerMessage,
} from "@spirecrown/protocol";
import { timeLeftText } from "@spirecrown/protocol/words";
import { TOO_MANY } from "./arenas";
import type { Connection, ConnectionOptions, Status } from "./connection";
import type { OnlineGame } from "./online";
import { apiSocket, refusalWords, UNREADABLE } from "./online";
import { OVER } from "./tournament-lines";
import type { Paired } from "./tournament-lines";

export type TournamentConnection = Connection<TournamentClientMessage, TournamentServerMessage>;

/** What the tournament refused, as the `refused` message carries it. */
export type TournamentRefused = Extract<TournamentServerMessage, { type: "refused" }>;

/** A tournament's WebSocket address. */
export function tournamentSocket(id: string): string {
  return apiSocket(`/api/tournaments/${id}/socket`);
}

/**
 * The controller between a tournament's socket and the pages that show it, with no DOM. It
 * connects as it is made, keeps the tournament, the standings page it shows, the games in play,
 * and the player's entry, and tells the tournament when the page is hidden, so that a pairing
 * reaches a hidden page as a notification too.
 */
export class TournamentClient {
  readonly #connection: TournamentConnection;
  readonly #onPaired: (room: string, opponent: string) => void;
  readonly #listeners: (() => void)[] = [];
  readonly #refusedListeners: ((refused: TournamentRefused) => void)[] = [];
  readonly #onVisibility = () => this.#away();
  #info: TournamentInfo | null = null;
  #standings: StandingsPage | null = null;
  #games: PlayingView[] = [];
  #entry: Entry | null = null;
  #paired: Paired | null = null;
  #cancelled = false;
  #status: { connection: Status; attempt: number } = { connection: "connecting", attempt: 0 };
  /** The standings page asked for, sent again on every open. */
  #page = 1;

  constructor(options: {
    id: string;
    connect: (
      options: ConnectionOptions<TournamentClientMessage, TournamentServerMessage>,
    ) => TournamentConnection;
    /** The tournament paired the player: their game's room, which opens by itself. */
    onPaired: (room: string, opponent: string) => void;
  }) {
    this.#onPaired = options.onPaired;
    this.#connection = options.connect({
      url: tournamentSocket(options.id),
      hello: () => (this.#page > 1 ? { type: "page", page: this.#page } : null),
      onMessage: (message) => this.#hear(message),
      onStatus: (status, attempt) => this.#onStatus(status, attempt),
    });
    document.addEventListener("visibilitychange", this.#onVisibility);
  }

  /** Null until the tournament's first message. */
  get info(): TournamentInfo | null {
    return this.#info;
  }

  get standings(): StandingsPage | null {
    return this.#standings;
  }

  get games(): PlayingView[] {
    return this.#games;
  }

  /** The player's own entry; null for a guest, a player who hasn't joined, and until heard. */
  get entry(): Entry | null {
    return this.#entry;
  }

  /** The player's game, once the tournament has paired them, until they leave for it. */
  get paired(): Paired | null {
    return this.#paired;
  }

  /** The creator cancelled the tournament. */
  get cancelled(): boolean {
    return this.#cancelled;
  }

  /** Where the socket stands, and its try at reconnecting. */
  get status(): { connection: Status; attempt: number } {
    return this.#status;
  }

  /** Joins, or resumes after a pause, with this team; false while not connected. */
  join(team: Placement[]): boolean {
    return this.#connection.send({ type: "join", team });
  }

  /** The team for the player's next game. */
  team(team: Placement[]): boolean {
    return this.#connection.send({ type: "team", team });
  }

  /** Before the start, leaves; after, pauses. */
  pause(): boolean {
    return this.#connection.send({ type: "pause" });
  }

  /** Asks for this page of the standings. */
  page(n: number): void {
    this.#page = n;
    this.#connection.send({ type: "page", page: n });
  }

  /** Closes the socket for good, and stops listening to the document. */
  close(): void {
    document.removeEventListener("visibilitychange", this.#onVisibility);
    this.#connection.close();
  }

  onChange(listener: () => void): void {
    this.#listeners.push(listener);
  }

  /** Hears each refusal of what the player sent. */
  onRefused(listener: (refused: TournamentRefused) => void): void {
    this.#refusedListeners.push(listener);
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }

  #away(): void {
    this.#connection.send({ type: "away", away: document.visibilityState === "hidden" });
  }

  /** A new socket starts shown, so a hidden page says so after its hello. */
  #onStatus(connection: Status, attempt: number): void {
    this.#status = { connection, attempt };
    if (connection === "open" && document.visibilityState === "hidden") this.#away();
    this.#changed();
  }

  #hear(message: TournamentServerMessage): void {
    switch (message.type) {
      case "tournament":
        this.#info = message.info;
        this.#standings = message.standings;
        this.#games = message.games;
        break;
      case "you":
        this.#entry = message.entry;
        break;
      case "paired":
        this.#paired = { room: message.room, opponent: message.opponent };
        this.#onPaired(message.room, message.opponent);
        break;
      case "refused":
        for (const listener of this.#refusedListeners) listener(message);
        break;
      case "cancelled":
        this.#cancelled = true;
        break;
    }
    this.#changed();
  }
}

/**
 * The tournament the end of this game, or of its room when the opponent never arrived, puts its
 * player back in, to be paired again: none before, so that the tournament doesn't count them as
 * waiting while they play, and none for a watcher, who isn't its player.
 */
export function rejoining({
  tournament,
  role,
  screen,
}: Pick<OnlineGame, "tournament" | "role" | "screen">): OnlineGame["tournament"] {
  const ended = screen.kind === "over" || screen.kind === "absent";
  return role !== "watcher" && ended ? tournament : null;
}

/** The words for a refusal; `resume-later` counts to `resumeAt`. */
export function refusalText(
  { reason, rules = [], have = 0 }: TournamentRefused,
  info: TournamentInfo | null,
  resumeAt: number | null,
  now: number,
): string {
  switch (reason) {
    case "condition":
      return `The ${info?.name ?? "tournament"} is for players with at least ${info?.ratedGames ?? 0} rated games. You have ${have}. Play rated games in the arenas, then join.`;
    case "resume-later": {
      const wait = resumeAt === null ? "a moment" : timeLeftText(resumeAt - now);
      return `You paused a moment ago, so you can resume in ${wait}.`;
    }
    case "team":
      return refusalWords("team", rules);
    case "rate":
      return TOO_MANY;
    case "malformed":
      return UNREADABLE;
    case "signed-out":
      return "Tournaments are for signed-in players. Sign in to join.";
    case "over":
      return OVER;
    case "not-joined":
      return "You haven't joined this tournament.";
  }
}
