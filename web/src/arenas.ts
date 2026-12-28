import type {
  Counts,
  LiveView,
  LobbyClientMessage,
  LobbyRefusal,
  LobbyServerMessage,
  RatedPlayer,
  SeekEnd,
  SeekOptions,
  SeekView,
} from "@spirecrown/protocol";
import type { Connection, ConnectionOptions, Status } from "./connection";
import { apiSocket, NOT_SENT, UNREADABLE } from "./online";
import { outdatedText } from "./rooms";
import { onPhone } from "./site";

export type LobbyConnection = Connection<LobbyClientMessage, LobbyServerMessage>;

/** Where the player stands in the arenas. */
export type ArenasState =
  | { kind: "idle" }
  /** Quick game was pressed; `seek` is the arena's id once the lobby has opened it. */
  | { kind: "waiting"; options: SeekOptions; seek: string | null }
  /** Paired, or sat: the room is being made. */
  | { kind: "pairing" };

/** Quick game pressed while the lobby can't be reached: a wait, not a failure. */
export const OPENS_LATER = "Not connected. Your arena will open once the connection is back.";

export const EXPIRED =
  "Your arena closed after 30 minutes with nobody sitting. Press Quick game to open it again.";

/** The player's rated arena closed because the same account opened another, as in another tab. */
export const REPLACED =
  "Your arena closed because you opened a rated arena elsewhere. Press Quick game to open it here again.";

/** Too many messages to the lobby or a tournament at once. */
export const TOO_MANY = "Too many requests at once. Wait a moment and try again.";

const REFUSALS: Record<LobbyRefusal, string> = {
  gone: "Someone else took that arena. Choose another, or press Quick game.",
  own: "That's your own arena. Wait here for an opponent, or close it.",
  busy: "The arenas are too busy to open another. Try again in a minute.",
  unavailable: "The game couldn't be set up. Try again.",
  pairing: "Your game is being set up. One moment.",
  rate: TOO_MANY,
  malformed: UNREADABLE,
  "signed-out": "Rated games are for signed-in players. Sign in, or choose a casual game.",
};

/** The lobby's WebSocket address. */
export function lobbySocket(): string {
  return apiSocket("/api/lobby");
}

/**
 * The controller between the lobby's connection and the arenas view, with no DOM. It connects as
 * it is made and keeps the other players' open arenas, oldest first, and the counts. The player's
 * own arena lives as long as the socket, so a dropped socket opens it again on the next open.
 */
export class Arenas {
  readonly #connection: LobbyConnection;
  readonly #onPaired: (room: string, options: SeekOptions) => void;
  readonly #listeners: (() => void)[] = [];
  readonly #openedListeners: ((seek: SeekView) => void)[] = [];
  /** The options of the arena the player wants open, from Quick game until it closes. */
  #wanted: SeekOptions | null = null;
  #seek: string | null = null;
  /** A sit sent and not yet answered. */
  #sat = false;
  /** The lobby took the player's arena and is making the room. */
  #taken = false;
  #seeks: SeekView[] = [];
  #counts: Counts | null = null;
  #live: LiveView[] = [];
  #you: RatedPlayer | null = null;
  #status: { connection: Status; attempt: number } = { connection: "connecting", attempt: 0 };
  #problem: string | null = null;
  /** The page is hidden, so the lobby notifies the player when someone sits. */
  #away = false;

  constructor(options: {
    connect: (
      options: ConnectionOptions<LobbyClientMessage, LobbyServerMessage>,
    ) => LobbyConnection;
    /** The lobby made a room for this player and the arena's opponent. */
    onPaired: (room: string, options: SeekOptions) => void;
  }) {
    this.#onPaired = options.onPaired;
    this.#connection = options.connect({
      url: lobbySocket(),
      // The arena the player wants is asked for again on every open.
      hello: () => (this.#wanted ? { type: "seek", options: this.#wanted } : null),
      onMessage: (message) => this.#hear(message),
      onStatus: (connection, attempt) => this.#onStatus(connection, attempt),
      // A frozen phone app would hold an arena nobody is at; it opens again when shown.
      pauseWhenHidden: onPhone(),
    });
  }

  get state(): ArenasState {
    if (this.#sat || this.#taken) return { kind: "pairing" };
    if (this.#wanted) return { kind: "waiting", options: this.#wanted, seek: this.#seek };
    return { kind: "idle" };
  }

  /** Other players' open arenas, oldest first; the player's own is never here. */
  get seeks(): SeekView[] {
    return this.#seeks;
  }

  /** Null until the lobby's first message. */
  get counts(): Counts | null {
    return this.#counts;
  }

  /** The newest arena games in play, newest first; empty before the lobby's first message. */
  get live(): LiveView[] {
    return this.#live;
  }

  /** The signed-in player as the lobby knows them; null for a guest, and until its first message. */
  get you(): RatedPlayer | null {
    return this.#you;
  }

  get status(): { connection: Status; attempt: number } {
    return this.#status;
  }

  /** What the lobby refused, or why the player's arena closed, in the page's words; null if nothing. */
  get problem(): string | null {
    return this.#problem;
  }

  /** Opens the player's arena or sits at the oldest match; one that can't go now goes on reconnect. */
  quickGame(options: SeekOptions): void {
    if (this.#outdated()) return;
    this.#wanted = options;
    this.#seek = null;
    const sent = this.#connection.send({ type: "seek", options });
    // The first connection's wait is the connection line's to tell.
    const late = !sent && this.#status.connection !== "connecting";
    this.#problem = late ? OPENS_LATER : null;
    this.#changed();
  }

  /** Sits at another player's arena; false, with `problem` set, while not connected. */
  sit(seek: string): boolean {
    if (this.#outdated()) return false;
    const sent = this.#connection.send({ type: "sit", seek });
    this.#sat = sent;
    this.#problem = sent ? null : NOT_SENT;
    this.#changed();
    return sent;
  }

  /** Closes the player's own arena; harmless with none. */
  close(): void {
    this.#connection.send({ type: "cancel" });
    this.#wanted = null;
    this.#seek = null;
    this.#problem = null;
    this.#changed();
  }

  /** Closes the socket for good, and with it the player's arena. */
  leave(): void {
    this.#connection.close();
  }

  /**
   * Puts words in the notice, such as why the player is back as the view opens: an opponent who
   * didn't arrive. Null clears them.
   */
  tell(problem: string | null): void {
    this.#problem = problem;
    this.#changed();
  }

  /** The page was hidden, or shown again: the lobby hears it while the socket is open. */
  setAway(away: boolean): void {
    this.#away = away;
    this.#connection.send({ type: "away", away });
  }

  onChange(listener: () => void): void {
    this.#listeners.push(listener);
  }

  /** Hears each arena another player opens, for the view's news line. */
  onOpened(listener: (seek: SeekView) => void): void {
    this.#openedListeners.push(listener);
  }

  /** The server no longer serves this page's version, so nothing can be sent again. */
  #outdated(): boolean {
    return this.#status.connection === "outdated";
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }

  /**
   * A socket that isn't open holds no arena on the server, and no room being made. A server that
   * no longer serves this page's version closed it for good, with the player's arena, so the page
   * says how to update. A new socket starts shown, so a hidden page says so after its hello.
   */
  #onStatus(connection: Status, attempt: number): void {
    this.#status = { connection, attempt };
    if (connection === "outdated") {
      this.#problem = outdatedText();
      this.#wanted = null;
    }
    if (connection === "open") {
      this.#sat = false;
      this.#taken = false;
      if (this.#away) this.#connection.send({ type: "away", away: true });
    } else this.#seek = null;
    this.#changed();
  }

  #hear(message: LobbyServerMessage): void {
    switch (message.type) {
      case "lobby":
        this.#seek = message.yours;
        this.#seeks = message.seeks.filter(({ id }) => id !== message.yours);
        this.#counts = message.counts;
        this.#live = message.live;
        this.#you = message.you;
        break;
      case "seeking":
        this.#seek = message.seek.id;
        if (this.#problem === OPENS_LATER) this.#problem = null;
        break;
      case "opened":
        this.#seeks = [...this.#seeks, message.seek];
        for (const listener of this.#openedListeners) listener(message.seek);
        break;
      case "closed":
        this.#seeks = this.#seeks.filter(({ id }) => id !== message.seek);
        if (message.seek === this.#seek) this.#closed(message.why);
        break;
      case "paired":
        // Before the lobby's own close can start a retry.
        this.#connection.close();
        this.#onPaired(message.room, message.options);
        break;
      case "counts":
        this.#counts = message.counts;
        this.#live = message.live;
        break;
      case "refused":
        this.#refused(message.reason);
        break;
    }
    this.#changed();
  }

  /**
   * The player's own arena closed: someone sat, it grew old, or the account opened a rated arena
   * elsewhere. The page's own cancel, seek, or sit forgets the arena before the lobby closes it.
   */
  #closed(why: SeekEnd): void {
    this.#seek = null;
    if (why === "taken") this.#taken = true;
    const lost = why === "expired" ? EXPIRED : why === "cancelled" && !this.#sat ? REPLACED : null;
    if (lost) {
      this.#wanted = null;
      this.#problem = lost;
    }
  }

  /**
   * The lobby answers messages in the order they were sent, so a refusal answers the sit waiting,
   * if there is one, and the player goes back to where they were; or else it answers the seek of
   * an arena not yet open, which then stays closed. A room that couldn't be made leaves no arena.
   * A `pairing` refusal, or another while the player's taken arena becomes a room, changes nothing
   * else.
   */
  #refused(reason: LobbyRefusal): void {
    this.#problem = REFUSALS[reason];
    if (reason === "pairing") return;
    this.#sat = false;
    if (reason === "unavailable") {
      this.#taken = false;
      this.#wanted = null;
      this.#seek = null;
    } else if (!this.#taken && this.#seek === null) this.#wanted = null;
  }
}
