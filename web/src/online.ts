import { otherSide, SIDES } from "@spirecrown/engine";
import type { GameState, Placement, Side } from "@spirecrown/engine";
import { checkDice, isDaily, newSeatToken, sameState } from "@spirecrown/protocol";
import type {
  Phrase,
  Played,
  PlayerCommand,
  PushSender,
  PushTarget,
  RatingOutcome,
  RatingView,
  Refusal,
  RoomOptions,
  ServerMessage,
  Setup,
  TurnTime,
} from "@spirecrown/protocol";
import { signedInName } from "./account-link";
import { apiAddress } from "./address";
import { DAILY_LIMIT_TEXT } from "./api";
import type { Connection, ConnectionOptions, Status } from "./connection";
import { Match } from "./match";
import { loadMuted, loadToken, saveMuted, saveToken } from "./seats";
import type { ArenasGame } from "./setup";
import { onPhone, playPath, siteAddress } from "./site";

/**
 * Who the player is in the room: the host who made it and sends its link, a guest who opened the
 * link, one of two strangers the lobby paired, who both join by themselves, or a watcher: a
 * spectator, who holds no seat and sends nothing but its hello.
 */
export type Role = "host" | "guest" | "paired" | "watcher";

/** What the player sees of an online game. */
export type Screen =
  | { kind: "connecting" }
  /** The host is seated and the opponent is not yet. */
  | { kind: "waiting"; link: string; turnTime: TurnTime }
  /** A paired player is seated and the opponent is not yet. */
  | { kind: "arriving"; turnTime: TurnTime }
  /** A free seat for this visitor. */
  | { kind: "join"; turnTime: TurnTime }
  /** A spectator at a room whose game hasn't begun. */
  | { kind: "watch-waiting"; turnTime: TurnTime }
  | { kind: "playing" }
  /** `diceChecked` is null until the server reveals the seed. */
  | { kind: "over"; diceChecked: boolean | null }
  | { kind: "full" }
  | { kind: "expired" }
  | { kind: "outdated" }
  /**
   * The seat was taken back by a newer connection, as when the game is open in another tab or,
   * for a daily seat, on another device.
   */
  | { kind: "replaced" }
  /**
   * The host called off a daily game before it began, or the daily arena Quick game sat the
   * player at was gone by the time they came.
   */
  | { kind: "cancelled" }
  /** The room already has as many spectators as it takes. */
  | { kind: "crowded" }
  /** A tournament's room expired before its game began: the opponent didn't arrive. */
  | { kind: "absent" };

type Notice = Extract<
  Screen,
  { kind: "full" | "expired" | "outdated" | "replaced" | "crowded" | "cancelled" | "absent" }
>["kind"];

/** The refusals that are screens instead of words. */
type Shown = "full" | "no-room" | "crowded";

type RoomMessage = Extract<ServerMessage, { type: "room" }>;

/** What a room or the lobby says of a message it couldn't read. */
export const UNREADABLE = "The server couldn't read that. Reload to carry on.";

/**
 * The words for what the server refused; `full`, `no-room`, and `crowded` are screens instead. A
 * stale command is one the clock overtook: a stale surrender is sent again, and a stale rematch
 * needs no words. `watching` is shown only to a page that broke the rule, which this page never
 * does.
 */
const REFUSALS: Record<Exclude<Refusal, Shown>, string> = {
  stale: "Your turn's time ran out before that arrived.",
  "not-your-turn": "It is no longer your turn.",
  rule: "The server refused that under the rules.",
  over: "The game is already over.",
  "not-seated": "This page no longer holds a seat in the game. Reload to carry on.",
  rate: "Too many commands at once. Wait a moment and try again.",
  malformed: UNREADABLE,
  team: "Your team breaks a rule, so the server refused it. Choose another.",
  "phrase-rate": "Too many phrases at once. Wait a few seconds and try again.",
  muted: "A moderator has muted your phrases. Your account page says why and until when.",
  watching: "Spectators can only watch.",
  "rated-seat": "This rated game is only for the two signed-in players the arenas paired.",
  "daily-seat": "Daily games are for signed-in players. Sign in, then open this link again.",
  "daily-limit": DAILY_LIMIT_TEXT,
};

export function refusalWords(reason: Exclude<Refusal, Shown>, rules: string[]): string {
  const [rule] = rules;
  if (reason === "rule" && rule) return `The server refused that (rule ${rule}).`;
  if (reason === "team" && rules.length > 0) {
    const named = rules.length === 1 ? `rule ${rule}` : `rules ${rules.join(", ")}`;
    return `Your team breaks ${named}, so the server refused it. Choose another.`;
  }
  return REFUSALS[reason];
}

export const NOT_SENT = "Not connected, so that wasn't sent. Try again once connected.";

/** A WebSocket address of the game server's API: wss: on an https page, ws: on an http one. */
export function apiSocket(path: string): string {
  const address = apiAddress(path);
  address.protocol = address.protocol === "https:" ? "wss:" : "ws:";
  return address.href;
}

/** The room's WebSocket address, or a spectator's, which carries `watch`. */
export function roomSocket(room: string, watching = false): string {
  return apiSocket(`/api/rooms/${room}${watching ? "?watch" : ""}`);
}

/**
 * The invite link: the play page on the site's origin, which a friend can open, with the room in
 * it. It never carries the seat token.
 */
export function inviteLink(room: string): string {
  return siteAddress(playPath("room", room));
}

/**
 * The watch link: this page's own play page, watching the room. It is followed here, never
 * shared, so in the apps it stays in the app instead of opening the site in a browser.
 */
export function watchLink(room: string): string {
  return playPath("watch", room);
}

/** A phrase heard from one side; `n` counts every phrase this page has heard, so a repeat is news. */
export interface Said {
  phrase: Phrase;
  n: number;
}

/** Why a phrase didn't go, in the page's words; `n` counts every one, so a repeat is news. */
export interface PhraseProblem {
  words: string;
  n: number;
}

/** The game whose server answers have been checked, and what the dice check needs. */
interface Held {
  setup: Setup;
  commitment: string;
  record: Played[];
  match: Match;
}

/**
 * The controller between the connection and a remote Match, with no DOM. It connects as it is
 * made; a host or a paired player takes the free seat with its team at once, a guest when `join`
 * is called. It
 * replays every command the server sends and checks it reached the server's state, and at the
 * end checks the dice against the revealed seed.
 */
export class OnlineGame {
  readonly #room: string;
  readonly #team: Placement[];
  readonly #role: Role;
  /** Quick game sat the player at a daily arena. */
  readonly #dailyArena: boolean;
  readonly #storage: Pick<Storage, "getItem" | "setItem">;
  readonly #now: () => number;
  readonly #random: (bytes: number) => Uint8Array;
  readonly #connection: Connection;
  readonly #listeners: (() => void)[] = [];
  #token: string | null;
  #seen: RoomMessage | null = null;
  /** The room as it is once the game it names arrives, which the screen waits for. */
  #arriving: RoomMessage | null = null;
  #held: Held | null = null;
  /** Whether this socket has had the whole game yet: what is played before that is in it. */
  #synced = false;
  #dice: boolean | null = null;
  #revealed: { seed: string; commitment: string } | null = null;
  /** The game's id once the archive holds it, at /g/<id>. */
  #archived: string | null = null;
  /** What the archive's write did to the ratings, once it holds a rated game. */
  #ratingOutcome: RatingOutcome | null = null;
  #notice: Notice | null = null;
  /** The team the player asked to join with, until the room seats them or refuses. */
  #joinWith: Placement[] | null = null;
  /** The player asked for a rematch, which holds until the next game begins. */
  #rematchAsked = false;
  /** What the room refused when there was no game to say it in. */
  #problem: string | null = null;
  /** Where this seat is notified on its turn, once the player chose; undefined until then. */
  #push: PushTarget | null | undefined;
  /** The socket hasn't been seated since it opened, so the room is to be given the target again. */
  #pushOwed = false;
  #said: Record<Side, Said | null> = { north: null, south: null };
  #heard = 0;
  #muted: boolean;
  #phraseProblem: PhraseProblem | null = null;
  #phraseProblems = 0;
  #status: { connection: Status; attempt: number } = { connection: "connecting", attempt: 0 };

  constructor(options: {
    room: string;
    team: Placement[];
    role: Role;
    /** Quick game sat the player at a daily arena. */
    dailyArena?: boolean;
    storage: Pick<Storage, "getItem" | "setItem">;
    connect: (options: ConnectionOptions) => Connection;
    now?: () => number;
    random?: (bytes: number) => Uint8Array;
  }) {
    this.#room = options.room;
    this.#team = options.team;
    this.#role = options.role;
    this.#dailyArena = options.dailyArena ?? false;
    this.#storage = options.storage;
    this.#now = options.now ?? Date.now;
    this.#random = options.random ?? ((bytes) => crypto.getRandomValues(new Uint8Array(bytes)));
    // Kept here too, in case the browser won't store it. A watcher holds no seat and mutes no one.
    const watching = this.#watching;
    this.#token = watching ? null : loadToken(options.storage, options.room);
    this.#muted = watching ? false : loadMuted(options.storage, options.room);
    this.#connection = options.connect({
      url: roomSocket(options.room, watching),
      hello: () => ({ type: "hello", token: this.#token }),
      onMessage: (message) => this.#hear(message),
      onStatus: (connection, attempt) => this.#onStatus(connection, attempt),
      // A phone's system freezes a page in the background, socket and all.
      pauseWhenHidden: onPhone(),
    });
    // A host or a paired player takes the free seat as soon as the room is heard, unless it
    // already holds one.
    if (this.#role === "host" || this.#role === "paired") this.#joinWith = this.#team;
  }

  get screen(): Screen {
    if (this.#notice) return { kind: this.#notice };
    const room = this.#seen;
    if (!room) return { kind: "connecting" };
    if ((room.you || this.#watching) && this.#held) {
      const { result } = this.#held.match.state;
      return result ? { kind: "over", diceChecked: this.#dice } : { kind: "playing" };
    }
    const { turnTime } = room.options;
    if (this.#watching) return { kind: "watch-waiting", turnTime };
    if (room.you && (this.#role === "paired" || room.tournament)) {
      return { kind: "arriving", turnTime };
    }
    if (room.you) return { kind: "waiting", link: inviteLink(this.#room), turnTime };
    // A host's or a paired player's own seat is on its way.
    return this.#role === "guest" ? { kind: "join", turnTime } : { kind: "connecting" };
  }

  get role(): Role {
    return this.#role;
  }

  get room(): string {
    return this.#room;
  }

  /** The seat token this page drew for the room, which proves it played there; null for none. */
  get seatToken(): string | null {
    return this.#token;
  }

  /** The room's options, once the room is heard. */
  get options(): RoomOptions | null {
    return this.#seen?.options ?? null;
  }

  get match(): Match | null {
    return this.#held?.match ?? null;
  }

  get status(): { connection: Status; attempt: number; opponentConnected: boolean } {
    const opponent = this.#opponent();
    return { ...this.#status, opponentConnected: opponent?.connected ?? false };
  }

  /** The ended game's seed, once the server reveals it, and the commitment it was checked against. */
  get revealed(): { seed: string; commitment: string } | null {
    return this.#revealed;
  }

  /** The player's side, once seated. */
  get side(): Side | null {
    return this.#seen?.you ?? null;
  }

  /** The services the room's server notifies through, once the room is heard. */
  get notifies(): PushSender[] {
    return this.#seen?.push ?? [];
  }

  /** Spectators connected now; 0 before the room is heard. */
  get watchers(): number {
    return this.#seen?.watchers ?? 0;
  }

  /** Spectators see this game a full round behind. */
  get delayed(): boolean {
    return this.#seen?.delayed ?? false;
  }

  /** The game to seek again for New opponent: its turn time, rated if it was; null before. */
  get seek(): ArenasGame | null {
    const options = this.options;
    return options && { ...options, rated: this.rated };
  }

  /** The room has a daily turn time, of a day or three days. */
  get daily(): boolean {
    const options = this.options;
    return options !== null && isDaily(options.turnTime);
  }

  /** The game came from the arenas: the lobby paired it, or it is a daily room listed there. */
  get arena(): boolean {
    return this.#role === "paired" || (this.#seen?.listed ?? false);
  }

  /** The device remembers a signed-in player, as a daily seat needs. */
  get signedIn(): boolean {
    return signedInName(this.#storage) !== null;
  }

  /** The tournament that made the room for one of its pairings; null for none, and before. */
  get tournament(): { id: string; name: string } | null {
    return this.#seen?.tournament ?? null;
  }

  /** The lobby paired this room for a rated game. */
  get rated(): boolean {
    return this.#seen?.rated ?? false;
  }

  /** Each seat's rating in a rated room, as it was when the seat was taken; null otherwise. */
  get ratings(): Record<Side, RatingView | null> {
    const seats = this.#seen?.seats;
    return { north: seats?.north.rating ?? null, south: seats?.south.rating ?? null };
  }

  /** Each seat's player's name if they are signed in; null for a guest, a free seat, or before. */
  get names(): Record<Side, string | null> {
    const seats = this.#seen?.seats;
    return { north: seats?.north.name ?? null, south: seats?.south.name ?? null };
  }

  /** The taken seats whose player isn't connected, North first. */
  get away(): Side[] {
    const seats = this.#seen?.seats;
    return seats ? SIDES.filter((side) => seats[side].taken && !seats[side].connected) : [];
  }

  /** The sides whose player has asked for a rematch, North first. */
  get asking(): Side[] {
    const seats = this.#seen?.seats;
    return seats ? SIDES.filter((side) => seats[side].rematch) : [];
  }

  /** The finished game's id once the archive holds it, for its page at /g/<id>; null before. */
  get archived(): string | null {
    return this.#archived;
  }

  /** What the archive's write did to a rated game's ratings; null before, and for a casual game. */
  get ratingOutcome(): RatingOutcome | null {
    return this.#ratingOutcome;
  }

  /** The side the server drew to move first in this game (rule 3.1), once it has begun. */
  get first(): Side | null {
    return this.#held?.setup.first ?? null;
  }

  /** Who has asked for a rematch: the player as soon as they ask, though not yet connected. */
  get rematches(): { you: boolean; opponent: boolean } {
    const side = this.side;
    const asked = side ? (this.#seen?.seats[side].rematch ?? false) : false;
    return { you: this.#rematchAsked || asked, opponent: this.#opponent()?.rematch ?? false };
  }

  /** The player asked to join, and the room hasn't seated them yet. */
  get joining(): boolean {
    return this.#joinWith !== null;
  }

  /** What the room refused before there was a game to show it in, such as a join's team. */
  get problem(): string | null {
    return this.#problem;
  }

  /** The last phrase each side said in this game; the opponent's stays null while muted. */
  get said(): Record<Side, Said | null> {
    return this.#said;
  }

  get muted(): boolean {
    return this.#muted;
  }

  /**
   * Why the last phrase didn't go; null once one comes back or the next game begins, and
   * NOT_SENT's once connected again.
   */
  get phraseProblem(): PhraseProblem | null {
    return this.#phraseProblem;
  }

  /** Mutes or unmutes the opponent's phrases for this room, kept with its seat token. */
  mute(muted: boolean): void {
    this.#muted = muted;
    saveMuted(this.#storage, this.#room, muted, this.#now());
    const side = this.side;
    if (muted && side) this.#said[otherSide(side)] = null;
    this.#changed();
  }

  /**
   * Sends a phrase; false, with phraseProblem saying NOT_SENT, while not connected. A watcher
   * says nothing.
   */
  say(phrase: Phrase): boolean {
    if (this.#watching) return false;
    const sent = this.#connection.send({ type: "phrase", phrase });
    if (!sent) {
      this.#phraseFailed(NOT_SENT);
      this.#changed();
    }
    return sent;
  }

  /**
   * Takes the free seat with this team; a guest chooses theirs on the join screen. A join that
   * can't go now goes once the room is heard again.
   */
  join(team: Placement[] = this.#team): void {
    if (this.#joinWith) return;
    this.#joinWith = team;
    this.#problem = null;
    this.#ask();
    this.#changed();
  }

  /** Asks for a rematch once; one that can't go now goes once the room is heard again. */
  rematch(): void {
    if (this.#rematchAsked) return;
    this.#rematchAsked = true;
    this.#ask();
    this.#changed();
  }

  /**
   * Gives the room where this seat is notified on its turn, or null to stop: at once if seated,
   * and again each time the room seats this page, as after a reconnection.
   */
  setPush(target: PushTarget | null): void {
    this.#push = target;
    if (this.side) this.#sendPush();
  }

  #sendPush(): void {
    if (this.#push !== undefined) this.#connection.send({ type: "push", target: this.#push });
  }

  /**
   * Calls off a daily game that hasn't begun; false, with nothing sent, while not connected. The
   * room answers by closing.
   */
  cancel(): boolean {
    const sent = this.#connection.send({ type: "cancel" });
    if (!sent) {
      this.#problem = NOT_SENT;
      this.#changed();
    }
    return sent;
  }

  /** Leaves the room for another game; the seat stays the player's until its turns run out. */
  leave(): void {
    this.#connection.close();
  }

  onChange(listener: () => void): void {
    this.#listeners.push(listener);
  }

  get #watching(): boolean {
    return this.#role === "watcher";
  }

  #opponent() {
    const side = this.side;
    return side ? this.#seen?.seats[otherSide(side)] : undefined;
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }

  #onStatus(connection: Status, attempt: number): void {
    this.#status = { connection, attempt };
    if (connection === "replaced" || connection === "outdated") this.#halt(connection);
    if (connection === "open") {
      this.#synced = false;
      this.#pushOwed = true;
      // Connected again, "Not connected" no longer holds; a refusal still stands.
      if (this.#phraseProblem?.words === NOT_SENT) this.#phraseProblem = null;
      if (this.#problem === NOT_SENT) this.#problem = null;
    }
    this.#changed();
  }

  /**
   * Sends what the player asked for and the room, as last heard, doesn't have: the join, while
   * the room has no seat for this page, or the rematch, while the room has no ask from it. The
   * join carries its token, and the room takes a rematch asked twice as once, so sending either
   * again is safe.
   */
  #ask(): void {
    const room = this.#seen;
    if (!room) return;
    const { you } = room;
    if (!you && this.#joinWith) {
      // The seat token is drawn and kept before the join goes, so that a join sent again after
      // its answer was lost finds the seat this one took.
      if (!this.#token) {
        this.#token = newSeatToken(this.#random);
        saveToken(this.#storage, this.#room, this.#token, this.#now());
      }
      this.#connection.send({ type: "join", team: this.#joinWith, token: this.#token });
    }
    if (you && this.match?.state.result && this.#rematchAsked && !room.seats[you].rematch) {
      this.#connection.send({ type: "rematch" });
    }
  }

  #hear(message: ServerMessage): void {
    if (this.#notice) return;
    switch (message.type) {
      case "room":
        this.#seat(message);
        break;
      case "sync":
        this.#sync(message);
        break;
      // What was played before this socket's sync is in the sync: the match here may be behind.
      case "played":
        if (this.#synced) this.#played(message.entry, message.state, message.timeLeftMs);
        break;
      case "reveal":
        if (this.#synced && this.#held) {
          const { commitment, record } = this.#held;
          this.#dice = checkDice(message.seed, commitment, record);
          this.#revealed = { seed: message.seed, commitment };
        }
        break;
      case "archived":
        this.#archived = message.game;
        this.#ratingOutcome = message.ratings;
        break;
      case "refused":
        this.#refused(message.reason, message.rules);
        break;
      case "phrase":
        this.#phrase(message.side, message.phrase);
        break;
      case "cancelled":
        this.#stop("cancelled");
        break;
    }
    this.#changed();
  }

  #seat(room: RoomMessage): void {
    if (room.you && this.#pushOwed) {
      this.#pushOwed = false;
      this.#sendPush();
    }
    if (room.you) this.#joinWith = null;
    // The room says the seat, or the watcher, is in a game before the game itself comes, in the
    // next message, so the screen stays as it was until then: waiting, joining, or connecting.
    const placed = room.you !== null || this.#watching;
    if (placed && room.phase !== "waiting" && !this.#held) {
      this.#arriving = room;
      return;
    }
    this.#seen = room;
    if (!placed) {
      this.#held = null;
      const free = !room.seats.north.taken || !room.seats.south.taken;
      if (room.phase !== "waiting" || !free) return this.#stop("full");
    }
    this.#ask();
  }

  /** The whole game, on every (re)connection and at a rematch: the match is rebuilt from it. */
  #sync(sync: Extract<ServerMessage, { type: "sync" }>): void {
    this.#seen = this.#arriving ?? this.#seen;
    this.#arriving = null;
    const side = this.side;
    if (!side && !this.#watching) return;
    const { setup, commitment, record, timeLeftMs } = sync;
    // A new game, the first or a rematch, starts with nothing said, no phrase that didn't go, no
    // page, and no rating change yet: the sides may have swapped.
    if (commitment !== this.#held?.commitment) {
      this.#said = { north: null, south: null };
      this.#phraseProblem = null;
      this.#archived = null;
      this.#ratingOutcome = null;
    }
    // A watcher's match plays neither side, and sends nothing.
    const options = {
      humans: side ? [side] : [],
      send: (command: PlayerCommand, at: number) => {
        if (side && !this.#connection.send({ type: "command", command, at })) {
          match.refused(NOT_SENT);
        }
      },
      timeLeftMs,
      now: this.#now,
    };
    let match: Match;
    try {
      match = Match.replay(setup, record, options);
    } catch {
      // This page can't replay the record; the server's state replaces the game as it began.
      match = Match.replay(setup, [], options);
    }
    // A spectator's board stays on the side they flipped it to, through a reconnection or a
    // rematch.
    if (this.#held?.match.isFlipped) match.flip();
    this.#held = { setup, commitment, record: [...record], match };
    this.#synced = true;
    this.#rematchAsked = false;
    this.#dice = null;
    this.#revealed = null;
    this.#agree(match, sync.state, () => match.state);
  }

  /** One command the server applied, which the match applies with the same draws. */
  #played(entry: Played, theirs: GameState, timeLeftMs: number): void {
    if (!this.#held) return;
    const { match, record } = this.#held;
    record.push(entry);
    this.#agree(match, theirs, () => match.receive(entry, timeLeftMs));
  }

  /**
   * Plays `step` and checks it reached the server's state. If it didn't, or the engine refused,
   * this page's rules are not the server's, as after a deploy: the match takes the server's state
   * and the player is asked to reload.
   */
  #agree(match: Match, theirs: GameState, step: () => GameState): void {
    try {
      if (sameState(step(), theirs)) return;
    } catch {
      // Refused by this page's engine: as out of step as a different state.
    }
    match.adopt(theirs);
    this.#stop("outdated");
  }

  /** A phrase the room sent: dropped when it is the opponent's and they are muted. */
  #phrase(side: Side, phrase: Phrase): void {
    const own = side === this.side;
    if (!own && this.#muted) return;
    this.#said[side] = { phrase, n: ++this.#heard };
    if (own) this.#phraseProblem = null;
  }

  #phraseFailed(words: string): void {
    this.#phraseProblem = { words, n: ++this.#phraseProblems };
  }

  #refused(reason: Refusal, rules: string[] = []): void {
    if (reason === "no-room") return this.#stop(this.#gone());
    if (reason === "full" || reason === "crowded") return this.#stop(reason);
    const words = refusalWords(reason, rules);
    if (reason === "phrase-rate" || reason === "muted") return this.#phraseFailed(words);
    const { match } = this;
    if (reason === "stale") {
      // A command still waiting was overtaken; a rematch overtaken by the new game needs nothing.
      if (match?.waiting) match.stale(words);
    } else if (this.#joinWith && !this.side) {
      this.#joinWith = null;
      this.#problem = words;
    } else if (match) {
      match.refused(words);
    } else {
      this.#problem = words;
    }
  }

  /**
   * Why the room is gone: a daily arena was called off, or waited out its days, before the game
   * began; a tournament's opponent never arrived; or else the room expired.
   */
  #gone(): Notice {
    if (this.#dailyArena) return "cancelled";
    return this.tournament && !this.#held ? "absent" : "expired";
  }

  /** Shows the notice, and the game takes no more input from this page. */
  #halt(notice: Notice): void {
    this.#notice ??= notice;
    this.#held?.match.end();
  }

  /** Halts the game and closes the connection for good. */
  #stop(notice: Notice): void {
    this.#halt(notice);
    this.#connection.close();
  }
}
