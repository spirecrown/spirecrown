import {
  apply,
  createGame,
  otherSide,
  RULES_VERSION,
  RuleError,
  SIDES,
  validateTeam,
} from "@spirecrown/engine";
import type { Command, GameState, Placement, Result, Side } from "@spirecrown/engine";
import {
  applyPlayed,
  commitTo,
  endedCount,
  newGameId,
  newSeed,
  rollAt,
  startedCount,
  turnLimit,
} from "@spirecrown/protocol";
import type {
  ClientMessage,
  GameCount,
  GameSnapshot,
  Phase,
  Phrase,
  Played,
  PlayerCommand,
  PushSender,
  PushTarget,
  RatingChange,
  RatingOutcome,
  RatingView,
  Refusal,
  RoomOptions,
  SeatView,
  ServerMessage,
  Setup,
  TurnTime,
} from "@spirecrown/protocol";
import type { PushNotice } from "@spirecrown/protocol/notices";
import type { CountRow } from "./counts";
import { ARRIVAL_MS, PHRASE_WINDOW_MS, PHRASES_PER_WINDOW } from "./limits";
import { logError } from "./log";
import { senderOf } from "./push";
import type { Nudge } from "./push";

const SECOND = 1000;
const HOUR = 60 * 60 * SECOND;

/** How late a command may arrive and still count, to forgive network lag (a guess). */
const GRACE = SECOND;

/** A room whose game never began is deleted this long after it was created (a guess). */
export const WAITING_LIFE = 24 * HOUR;

/** A finished game's room is kept this long, to read the end or rematch (a guess). */
export const FINISHED_LIFE = HOUR;

/** An away seat that hasn't moved is hurried this long before its turn's deadline. */
const HURRY_BEFORE = 30 * SECOND;

/** The signed-in player in a seat. */
export interface Account {
  id: string;
  name: string;
  /** Set while a moderator has muted this account's phrases, as it was when the seat was taken. */
  mutedUntil?: number;
  /**
   * In a rated room, the account's rating as it was when the seat was taken, or as the room's last
   * rated game left it; absent in a casual room and in records stored before.
   */
  rating?: RatingView;
}

/** What a report from this token's seat names: the opponent's account and the game as it stands. */
export interface Reported {
  reporter: Side;
  reported: Account;
  game: GameSnapshot;
}

export interface Seat {
  token: string;
  team: Placement[];
  rematch: boolean;
  /** Where the seat's phone app is notified on its turn; absent in rooms stored before. */
  push?: PushTarget | null;
  /** When this seat's phrases in the last window were said; absent in records stored before. */
  phrased?: number[];
  /**
   * The browser language of the seat's latest socket, for counting the player's games; null when
   * the browser objects, and absent in records stored before. `web/privacy.html` says the room
   * keeps it.
   */
  language?: string | null;
  /** The signed-in player in this seat; absent for a guest, as in records stored before. */
  account?: Account;
}

/** What spectators of a delayed game have been shown. */
export interface Behind {
  /** Where each turn began in the record, first to current. */
  starts: number[];
  /** How many of the record's entries spectators have. */
  length: number;
  /** The game after those entries. */
  state: GameState;
}

export interface Game {
  /** The game's id in the archive; absent in records stored before. */
  id?: string;
  setup: Setup;
  seed: string;
  commitment: string;
  record: Played[];
  state: GameState;
  deadline: number;
  endedAt: number | null;
  /** The notifications sent for the turn in progress; absent in rooms stored before. */
  nudged?: { turn: number; sent: Nudge["kind"][] } | null;
  /** Set in a delayed game: what its spectators have been shown. */
  behind?: Behind;
  /** Set once the archive holds the finished game. */
  archived?: true;
  /** Set once the archive holds a rated game: what its write did to the ratings. */
  ratings?: RatingOutcome;
}

/**
 * A finished game as the archive is sent it: a guest seat carries its token, for a later sign-up
 * on the same browser to claim, and an account seat its account and no token.
 */
export interface ArchivedRow {
  id: string;
  room: string;
  endedAt: number;
  rules: number;
  turnTime: TurnTime;
  turns: number;
  result: Result;
  /** Played in a rated room. */
  rated: boolean;
  seats: Record<Side, { account: string | null; token: string | null }>;
  setup: Setup;
  seed: string;
  commitment: string;
  record: Played[];
  final: GameState;
}

/**
 * Everything a room keeps. Plain data: it is what the Durable Object stores. `web/privacy.html`
 * says what a room keeps; change the two together.
 */
export interface RoomRecord {
  id: string;
  options: RoomOptions;
  createdAt: number;
  seats: Partial<Record<Side, Seat>>;
  game: Game | null;
  /** Set for a room the lobby made; absent for an invite room, as in records stored before. */
  from?: "lobby";
  /** The two accounts the lobby paired for a rated game; absent for a casual room. */
  rated?: [string, string];
  /**
   * Set for a rated game: spectators see it a full round behind. Absent for a live game, as in
   * records stored before.
   */
  delayed?: true;
  /** The outbox: finished games the archive has yet to hold. */
  unarchived?: ArchivedRow[];
}

export interface RoomContext {
  now(): number;
  random(bytes: number): Uint8Array;
  /** Whether a socket other than the caller's holds this seat now. */
  connected(side: Side): boolean;
  /** The open watching sockets other than the caller's. */
  watchers(): number;
  /** The turn timer runs this many times as fast, to try a timeout in development. */
  timeScale: number;
  /** The services the server can notify through. */
  push: PushSender[];
  /**
   * The browser language of the socket whose message this is, as `languageFor` gave it when the
   * socket opened.
   */
  language: string | null;
  /** Writes a count of a game. */
  count(row: CountRow): void;
}

/** A notification the room owes a seat that is away on its turn. */
export interface SeatNudge extends Nudge {
  side: Side;
  /** The seat's phone app, when the server can send to its service. */
  target: PushTarget | null;
  /** The seat's account, whose browsers are told the turn has begun, and what they are told. */
  browsers: { account: string; notice: PushNotice } | null;
}

/** A message for the sockets in one seat, in both seats, the sender's, or the spectators'. */
export interface Outgoing {
  to: Side | "both" | "caller" | "watchers";
  message: ServerMessage;
}

/** The caller's seat after the message, and what to send. */
export interface Reply {
  seat: Side | null;
  out: Outgoing[];
}

/**
 * Whether a message for `to` reaches this socket. A seat's messages and both seats' reach seated
 * sockets only; the spectators' reach every watching socket but the caller's, which hears its own.
 */
export function reaches(
  to: Outgoing["to"],
  socket: { seat: Side | null; watching: boolean; caller: boolean },
): boolean {
  if (to === "caller") return socket.caller;
  if (to === "watchers") return socket.watching && !socket.caller;
  return socket.seat !== null && (to === "both" || socket.seat === to);
}

/** The same messages, for the spectators. */
function toWatchers(out: Outgoing[]): Outgoing[] {
  return out.map(({ message }) => ({ to: "watchers", message }));
}

/** One game room: two seats and the game between them, with no Cloudflare API. */
export class Room {
  readonly #record: RoomRecord;
  readonly #context: RoomContext;

  /** A new room; a rated one is bound to the two accounts the lobby paired, and delayed. */
  static create(
    id: string,
    options: RoomOptions,
    now: number,
    from?: "lobby",
    rated?: [string, string] | null,
  ): RoomRecord {
    return {
      id,
      options,
      createdAt: now,
      seats: {},
      game: null,
      ...(from && { from }),
      ...(rated && { rated, delayed: true }),
    };
  }

  constructor(record: RoomRecord, context: RoomContext) {
    this.#record = record;
    this.#context = context;
  }

  get record(): RoomRecord {
    return this.#record;
  }

  get phase(): Phase {
    const { game } = this.#record;
    if (!game) return "waiting";
    return game.state.result ? "over" : "playing";
  }

  /** The seat this token holds, if any. */
  seatOf(token: string | null): Side | null {
    return (
      SIDES.find((side) => token !== null && this.#record.seats[side]?.token === token) ?? null
    );
  }

  /**
   * Answers hello from a socket in seat `from`: a token that matches a seat takes it back, and
   * a seated socket that names no seat of its own leaves the one it held.
   */
  connect(token: string | null, from: Side | null = null): Reply {
    const seat = this.seatOf(token);
    // The seat's games are counted as its newest socket's browser asks, the end of this one too.
    if (seat) this.#seat(seat).language = this.#context.language;
    // A player coming back during the grace meets the timeout first, as a command would. The
    // caller gets the whole game below, so only the other seat and the spectators are sent it.
    const timeout = this.#timeoutIfDue();
    const out = seat
      ? timeout.map((each): Outgoing =>
          each.to === "both" ? { ...each, to: otherSide(seat) } : each,
        )
      : timeout;
    out.push({ to: "caller", message: this.#room(seat, seat) });
    // Everyone hears that this seat is back, or that the caller left the one it held.
    if (seat || from) out.push(...this.#everyone(seat, seat));
    const { game } = this.#record;
    if (seat && game) out.push(...this.#whole(game, this.#sync(game)));
    return { seat, out };
  }

  /**
   * Answers a message from a socket in `seat`. The protocol has checked its shape, but should the
   * engine still throw on it, the sender is told it was malformed and the error is logged, so no
   * message leaves the socket's handler without an answer. A command the rules refuse is answered
   * where it is played. `account` is the socket's signed-in player, whom a join puts on the seat
   * it takes.
   */
  receive(seat: Side | null, message: ClientMessage, account: Account | null = null): Reply {
    try {
      return this.#receive(seat, message, account);
    } catch (error) {
      logError("room", error);
      return this.#refuse(seat, [], "malformed");
    }
  }

  #receive(seat: Side | null, message: ClientMessage, account: Account | null): Reply {
    switch (message.type) {
      case "hello":
        return this.connect(message.token, seat);
      case "join":
        return this.#join(seat, message.team, message.token, account);
      case "command":
        return this.#command(seat, message.command, message.at);
      case "rematch":
        return this.#rematch(seat);
      case "push":
        if (!seat) return this.#refuse(seat, [], "not-seated");
        this.#seat(seat).push = message.target;
        return { seat, out: [] };
      case "phrase":
        return this.#phrase(seat, message.phrase);
    }
  }

  /**
   * Puts the account on the seat this token holds, if it has none, and on that seat of each
   * finished game the room has yet to write, and tells everyone the room. Nothing for a token with
   * no seat.
   */
  claim(token: string, account: Account): Outgoing[] {
    const side = this.seatOf(token);
    const seat = side && this.#seat(side);
    if (!seat || seat.account) return [];
    seat.account = account;
    // A rematch swaps the sides, so each game's seat is found by its token. A game written before
    // is claimed in the archive itself.
    for (const { seats } of this.#record.unarchived ?? []) {
      for (const each of SIDES) {
        if (seats[each].token === token) seats[each] = { account: account.id, token: null };
      }
    }
    return this.#everyone(null, null);
  }

  /**
   * What a report from the seat this token holds names: the opponent's account and a copy of the
   * game, with both seats' names. A token with no seat or a guest opponent can't report, and
   * neither can a game not over: one not begun, or a rematch begun since the game the player saw.
   */
  report(token: string): Reported | "no-seat" | "guest" | "not-over" {
    const reporter = this.seatOf(token);
    if (!reporter) return "no-seat";
    const { game, options, seats } = this.#record;
    if (!game || game.state.result === null) return "not-over";
    const reported = seats[otherSide(reporter)]?.account;
    if (!reported) return "guest";
    const nameOf = (side: Side) => seats[side]?.account?.name ?? null;
    return {
      reporter,
      reported: { id: reported.id, name: reported.name },
      game: {
        options,
        setup: game.setup,
        record: [...game.record],
        result: game.state.result,
        names: { north: nameOf("north"), south: nameOf("south") },
        reporter,
      },
    };
  }

  /**
   * Answers a watching socket's message. Its first, a hello, gets the room with no seat, and the
   * game as spectators see it; anything else is refused `watching`. Everyone else hears the new
   * count of spectators. It never changes the record.
   */
  watch(message: ClientMessage, first: boolean): Reply {
    if (!first || message.type !== "hello") return this.#refuse(null, [], "watching");
    const out: Outgoing[] = [
      { to: "caller", message: this.#room(null, null, true) },
      ...this.#everyone(null, null, true),
    ];
    const { game } = this.#record;
    if (game) out.push(...this.#whole(game, this.#watched(game)));
    return { seat: null, out };
  }

  /** A watching socket closed: everyone hears the new count. */
  unwatch(): Outgoing[] {
    return this.#everyone(null, null);
  }

  /**
   * The archive has written the game with this id: it leaves the outbox, and if it is still the
   * room's game, both seats and the spectators hear where it is and what its write did to the
   * ratings. A game the archive declined to keep (`held` false), and one a rematch has replaced,
   * only leave the outbox. A rated game's changes become its players' seat ratings either way.
   */
  archived(id: string, held = true, ratings: RatingOutcome | null = null): Outgoing[] {
    const queued = this.#record.unarchived ?? [];
    const row = queued.find((each) => each.id === id);
    if (!row) return [];
    this.#record.unarchived = queued.filter((each) => each !== row);
    if (ratings?.kind === "rated") this.#rerate(row, ratings.changes);
    const { game } = this.#record;
    if (!held || game?.id !== id) return [];
    game.archived = true;
    if (ratings) game.ratings = ratings;
    const message = this.#archived(game, id);
    return [
      { to: "both", message },
      { to: "watchers", message },
    ];
  }

  /**
   * A socket in this seat closed. Rule 8.8 is applied by the turn timer, so a seat left with no
   * socket only tells the other seat, and takes back its ask for a rematch: a rematch starts only
   * between two players who are there.
   */
  disconnect(seat: Side): Outgoing[] {
    if (this.#context.connected(seat)) return [];
    const left = this.#record.seats[seat];
    if (left) left.rematch = false;
    return this.#everyone(null, seat);
  }

  /** The alarm: a timeout once the deadline and the grace have passed, or the room's end. */
  wake(): { out: Outgoing[]; expired: boolean } {
    const out = this.#timeoutIfDue();
    const expired = this.phase !== "playing" && this.#context.now() >= this.nextWake();
    return { out, expired };
  }

  nextWake(): number {
    const { game, createdAt, from } = this.#record;
    if (!game) return createdAt + (from === "lobby" ? ARRIVAL_MS : WAITING_LIFE);
    if (game.endedAt !== null) return game.endedAt + FINISHED_LIFE;
    const hurry = this.#hurryAt(game);
    return hurry !== null && hurry > this.#context.now() ? hurry : game.deadline + GRACE;
  }

  /**
   * The notifications owed now, each recorded so that it goes once. While the game is played, the
   * side to move, if it isn't connected and has a target the server can send to, is told once a
   * turn that its turn has come; from 30 seconds before the deadline, if it has given no command
   * this turn, it is told instead that time is running out. A signed-in side's browsers are told
   * only of a turn that began while it was away, so that a page closed or reloaded during its own
   * turn sets off no notification on the player's other devices; a turn seen to begin with the
   * side there is recorded for that.
   */
  nudges(): SeatNudge[] {
    const { game, id: room, seats } = this.#record;
    if (!game || game.state.result) return [];
    const side = game.state.toMove;
    const target = this.#target(side);
    const account = seats[side]?.account;
    if (!target && !account) return [];
    const { turn } = game.state;
    const { deadline } = game;
    const sent = game.nudged?.turn === turn ? game.nudged.sent : null;
    if (this.#context.connected(side)) {
      if (!sent) game.nudged = { turn, sent: [] };
      return [];
    }
    const hurry = this.#hurryAt(game);
    const kind =
      hurry !== null && this.#context.now() >= hurry
        ? "hurry"
        : sent?.includes("turn")
          ? null
          : "turn";
    const opponent = seats[otherSide(side)]?.account?.name ?? null;
    const browsers =
      account && !sent
        ? { account: account.id, notice: { kind: "turn" as const, room, opponent, deadline } }
        : null;
    if (!kind || (!target && !browsers)) return [];
    // A hurry says the turn has come too, so a seat that left late gets the one notification.
    game.nudged = { turn, sent: kind === "hurry" ? ["turn", "hurry"] : ["turn"] };
    return [{ side, target, browsers, kind, room, deadline }];
  }

  /** Clears the seat's target if it is still this one, which its service said is gone. */
  forget(side: Side, target: PushTarget): void {
    const seat = this.#record.seats[side];
    if (seat?.push?.service === target.service && seat.push.token === target.token) {
      seat.push = null;
    }
  }

  /** The seat's target, if the server can send to its service. */
  #target(side: Side): PushTarget | null {
    const target = this.#record.seats[side]?.push ?? null;
    return target && this.#context.push.includes(senderOf(target)) ? target : null;
  }

  /**
   * When the side to move is to be hurried, while that is still owed: it has a target the server
   * sends to, hasn't been hurried this turn, and has given no command.
   */
  #hurryAt(game: Game): number | null {
    const { state, nudged, deadline } = game;
    const hurried = nudged?.turn === state.turn && nudged.sent.includes("hurry");
    if (hurried || state.acted || !this.#target(state.toMove)) return null;
    return deadline - HURRY_BEFORE / this.#context.timeScale;
  }

  /**
   * Seats the player under the token they drew, with their account if they are signed in. A join
   * sent again, as after its answer was lost with the socket, finds the seat that token took, as a
   * hello with it would, and leaves its account as it is. A rated room seats only its two
   * accounts, each once.
   */
  #join(seat: Side | null, team: Placement[], token: string, account: Account | null): Reply {
    if (this.seatOf(token)) return this.connect(token, seat);
    if (!this.#admits(account)) return this.#refuse(seat, [], "rated-seat");
    if (seat || this.#record.game) return this.#refuse(seat, [], "full");
    const rules = validateTeam(team);
    if (rules.length > 0) return this.#refuse(seat, [], "team", rules);
    const side: Side = this.#record.seats.north ? "south" : "north";
    this.#record.seats[side] = {
      token,
      team,
      rematch: false,
      push: null,
      language: this.#context.language,
      ...(account && { account: this.#kept(account) }),
    };
    const sync = side === "south" ? this.#begin() : [];
    return { seat: side, out: [...this.#announce(side), ...sync] };
  }

  /** What a seat keeps of its player's account: the rating only in a rated room, which shows it. */
  #kept(account: Account): Account {
    if (this.#record.rated) return account;
    const { id, name, mutedUntil } = account;
    return { id, name, ...(mutedUntil !== undefined && { mutedUntil }) };
  }

  /** Whether a join from this account may take a seat: any, unless the room is rated. */
  #admits(account: Account | null): boolean {
    const { rated, seats } = this.#record;
    if (!rated) return true;
    if (!account || !rated.includes(account.id)) return false;
    return SIDES.every((side) => seats[side]?.account?.id !== account.id);
  }

  #command(seat: Side | null, sent: PlayerCommand, at: number): Reply {
    // A command that arrives after the timer has run out meets the next turn.
    const out = this.#timeoutIfDue();
    const { game } = this.#record;
    if (!seat) return this.#refuse(seat, out, "not-seated");
    if (game?.state.result) return this.#refuse(seat, out, "over");
    if (!game || at !== game.record.length) return this.#refuse(seat, out, "stale");
    // Rule 8.7: a player may surrender on either turn, and only their own side.
    if (sent.type !== "surrender" && seat !== game.state.toMove) {
      return this.#refuse(seat, out, "not-your-turn");
    }
    const command: Command = sent.type === "surrender" ? { type: "surrender", side: seat } : sent;
    try {
      out.push(...this.#play(game, seat, command));
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
      return this.#refuse(seat, out, "rule", [error.rule]);
    }
    return { seat, out };
  }

  /**
   * Each player's seat takes the rating their rated game left them, found by account, as a
   * rematch may have swapped the sides; the room's next message, as a rematch's, shows it.
   */
  #rerate({ seats }: ArchivedRow, changes: Record<Side, RatingChange | null>): void {
    const accounts = SIDES.map((side) => this.#record.seats[side]?.account);
    for (const side of SIDES) {
      const account = accounts.find((each) => each && each.id === seats[side].account);
      const after = changes[side]?.after;
      if (account && after) account.rating = after;
    }
  }

  /** Both players asked: a new game with the same teams, sides swapped, and a new seed. */
  #rematch(seat: Side | null): Reply {
    if (!seat) return this.#refuse(seat, [], "not-seated");
    if (!this.#record.game?.state.result) return this.#refuse(seat, [], "stale");
    this.#seat(seat).rematch = true;
    const { north, south } = this.#record.seats;
    if (!north?.rematch || !south?.rematch) return { seat, out: this.#announce(seat) };
    this.#record.seats = {
      north: { ...south, rematch: false },
      south: { ...north, rematch: false },
    };
    const sync = this.#begin();
    return { seat: otherSide(seat), out: [...this.#announce(otherSide(seat)), ...sync] };
  }

  /**
   * Sends a phrase to both seats, and to the spectators unless the game is delayed, once the game
   * has begun, at most PHRASES_PER_WINDOW in any window, unless a moderator has muted the seat's
   * account. The seat keeps the times, not the words, so the limit holds through a reconnect and a
   * rematch's swap of sides. The game is left alone.
   */
  #phrase(seat: Side | null, phrase: Phrase): Reply {
    if (!seat) return this.#refuse(seat, [], "not-seated");
    if (!this.#record.game) return this.#refuse(seat, [], "stale");
    const now = this.#context.now();
    const held = this.#seat(seat);
    if ((held.account?.mutedUntil ?? 0) > now) return this.#refuse(seat, [], "muted");
    const phrased = (held.phrased ?? []).filter((at) => now - at < PHRASE_WINDOW_MS);
    if (phrased.length >= PHRASES_PER_WINDOW) return this.#refuse(seat, [], "phrase-rate");
    held.phrased = [...phrased, now];
    // A phrase is live: in a delayed game it would give away a turn the delay hides.
    const out: Outgoing[] = [{ to: "both", message: { type: "phrase", side: seat, phrase } }];
    return { seat, out: this.#record.delayed ? out : [...out, ...toWatchers(out)] };
  }

  /** Rule 3.1: the first player is drawn, and the dice get a new secret seed. */
  #begin(): Outgoing[] {
    const { random } = this.#context;
    const first: Side = (random(1)[0] ?? 0) < 128 ? "north" : "south";
    const seed = newSeed(random);
    const setup = { north: this.#seat("north").team, south: this.#seat("south").team, first };
    const state = createGame(setup);
    const game: Game = {
      id: newGameId(random),
      setup,
      seed,
      commitment: commitTo(seed),
      record: [],
      state,
      deadline: this.#deadline(state),
      endedAt: null,
      nudged: null,
      ...(this.#record.delayed && { behind: { starts: [0], length: 0, state } }),
    };
    this.#record.game = game;
    this.#countSeats(startedCount("online", ""));
    return [
      { to: "both", message: this.#sync(game) },
      { to: "watchers", message: this.#watched(game) },
    ];
  }

  /**
   * Applies a command with the seed's next draws and records it; the end reveals the seed. The
   * spectators hear the same, or in a delayed game what has fallen a round behind.
   */
  #play(game: Game, by: Played["by"], command: Command): Outgoing[] {
    const drawn = game.record.reduce((sum, entry) => sum + entry.rolls.length, 0);
    const rolls: number[] = [];
    const { state } = apply(game.state, command, () => {
      const roll = rollAt(game.seed, drawn + rolls.length);
      rolls.push(roll);
      return roll;
    });
    const entry: Played = { by, command, rolls };
    const turns = state.turn - game.state.turn;
    game.record.push(entry);
    game.state = state;
    if (state.result) {
      game.endedAt = this.#context.now();
      this.#countSeats(endedCount("online", "", state, by === "clock", null));
      if (game.id) {
        this.#record.unarchived = [...(this.#record.unarchived ?? []), this.#row(game, game.id)];
      }
    } else if (turns > 0) game.deadline = this.#deadline(state);

    const out: Outgoing[] = [
      { to: "both", message: { type: "played", entry, state, timeLeftMs: this.#timeLeft(game) } },
    ];
    if (state.result) out.push({ to: "both", message: this.#reveal(game) });
    const { behind } = game;
    return [...out, ...(behind ? this.#behind(game, behind, turns) : toWatchers(out))];
  }

  /**
   * What a delayed game's spectators hear after a command. As each turn begins, the cut moves to
   * the start of the turn two before the one in play, and each entry it passes is sent with the
   * state after it; at the end, the cut moves to the whole record and the seed follows. An idle
   * turn that passed by itself (rule 3.11) is a turn with no entries.
   */
  #behind(game: Game, behind: Behind, turns: number): Outgoing[] {
    const { record, state } = game;
    for (let turn = 0; turn < turns; turn++) behind.starts.push(record.length);
    const cut = state.result ? record.length : (behind.starts.at(-3) ?? 0);
    const out: Outgoing[] = [];
    for (const entry of record.slice(behind.length, cut)) {
      behind.state = applyPlayed(behind.state, entry).state;
      out.push({
        to: "watchers",
        message: { type: "played", entry, state: behind.state, timeLeftMs: 0 },
      });
    }
    behind.length = Math.max(behind.length, cut);
    if (state.result) out.push({ to: "watchers", message: this.#reveal(game) });
    return out;
  }

  /** Rule 3.17: once the deadline and the grace have passed, the clock times the turn out. */
  #timeoutIfDue(): Outgoing[] {
    const { game } = this.#record;
    if (!game || game.state.result || this.#context.now() < game.deadline + GRACE) return [];
    return this.#play(game, "clock", { type: "timeout" });
  }

  /** Rules 3.14 to 3.16, times three on Long turns. */
  #deadline(state: GameState): number {
    const limit =
      (turnLimit(state, this.#record.options.turnTime) * SECOND) / this.#context.timeScale;
    return this.#context.now() + limit;
  }

  /** Counts the game once for each seat whose browser doesn't object. */
  #countSeats(game: GameCount): void {
    for (const side of SIDES) {
      const language = this.#record.seats[side]?.language;
      if (typeof language === "string") this.#context.count({ ...game, language });
    }
  }

  #timeLeft(game: Game): number {
    return game.state.result ? 0 : Math.max(0, game.deadline - this.#context.now());
  }

  #seat(side: Side): Seat {
    const seat = this.#record.seats[side];
    if (!seat) throw new Error(`The ${side} seat is empty.`);
    return seat;
  }

  /**
   * The room as `you` sees it, with the caller in seat `here`, which counts as connected; a
   * `watching` caller counts among the spectators.
   */
  #room(you: Side | null, here: Side | null, watching = false): ServerMessage {
    const { options, seats, rated } = this.#record;
    const view = (side: Side): SeatView => ({
      taken: seats[side] !== undefined,
      connected: seats[side] !== undefined && (side === here || this.#context.connected(side)),
      rematch: seats[side]?.rematch ?? false,
      name: seats[side]?.account?.name ?? null,
      rating: seats[side]?.account?.rating ?? null,
    });
    return {
      type: "room",
      phase: this.phase,
      options,
      you,
      seats: { north: view("north"), south: view("south") },
      push: this.#context.push,
      watchers: this.#context.watchers() + (watching ? 1 : 0),
      delayed: this.#record.delayed ?? false,
      rated: rated !== undefined,
    };
  }

  #reveal(game: Game): ServerMessage {
    return { type: "reveal", seed: game.seed };
  }

  #archived(game: Game, id: string): ServerMessage {
    return { type: "archived", game: id, ratings: game.ratings ?? null };
  }

  /**
   * What a socket that has just come hears of the game: the game as it is to see it, and once it
   * is over, the seed, and once the archive holds it, where.
   */
  #whole(game: Game, sync: ServerMessage): Outgoing[] {
    const messages = [sync];
    if (game.state.result) messages.push(this.#reveal(game));
    if (game.state.result && game.archived && game.id) {
      messages.push(this.#archived(game, game.id));
    }
    return messages.map((message) => ({ to: "caller", message }));
  }

  /** The finished game as the archive is sent it. */
  #row(game: Game, id: string): ArchivedRow {
    const { options } = this.#record;
    const { result } = game.state;
    if (!result || game.endedAt === null) throw new Error("The game has not ended.");
    const seat = (side: Side) => {
      const { account, token } = this.#seat(side);
      return account ? { account: account.id, token: null } : { account: null, token };
    };
    return {
      id,
      room: this.#record.id,
      endedAt: game.endedAt,
      rules: RULES_VERSION,
      turnTime: options.turnTime,
      turns: game.state.turn,
      result,
      rated: this.#record.rated !== undefined,
      seats: { north: seat("north"), south: seat("south") },
      setup: game.setup,
      seed: game.seed,
      commitment: game.commitment,
      record: [...game.record],
      final: game.state,
    };
  }

  /**
   * The game as spectators see it: the players' whole game, or in a delayed game in play, the
   * record cut where they are, with no clock.
   */
  #watched(game: Game): ServerMessage {
    const { behind, record, state } = game;
    if (!behind || state.result) return this.#sync(game);
    return {
      ...this.#sync(game),
      record: record.slice(0, behind.length),
      state: behind.state,
      timeLeftMs: 0,
    };
  }

  #sync(game: Game): Extract<ServerMessage, { type: "sync" }> {
    const { setup, commitment, record, state } = game;
    return {
      type: "sync",
      setup,
      commitment,
      record: [...record],
      state,
      timeLeftMs: this.#timeLeft(game),
    };
  }

  /** The room as the caller now sees it, and as the other seat and the spectators do. */
  #announce(caller: Side): Outgoing[] {
    return [
      { to: "caller", message: this.#room(caller, caller) },
      ...this.#everyone(caller, caller),
    ];
  }

  /**
   * The room as each taken seat but `except` and the spectators now see it, with the caller in
   * seat `here`; `watching` when the caller is a spectator.
   */
  #everyone(here: Side | null, except: Side | null, watching = false): Outgoing[] {
    const seats = SIDES.filter((side) => side !== except && this.#record.seats[side]);
    return [
      ...seats.map((side): Outgoing => ({ to: side, message: this.#room(side, here, watching) })),
      { to: "watchers", message: this.#room(null, here, watching) },
    ];
  }

  #refuse(seat: Side | null, out: Outgoing[], reason: Refusal, rules?: string[]): Reply {
    const message: ServerMessage = { type: "refused", reason, ...(rules && { rules }) };
    return { seat, out: [...out, { to: "caller", message }] };
  }
}
