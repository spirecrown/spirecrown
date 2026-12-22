import {
  abilities,
  aimsAtSelf,
  apply,
  attackableTiles,
  attackArea,
  createGame,
  forecast,
  movableTiles,
  RuleError,
  tally,
  unitIn,
} from "@spirecrown/engine";
import type {
  Abilities,
  Applied,
  Forecast,
  Command,
  Direction,
  GameEvent,
  GameState,
  Placement,
  Roll,
  Side,
  Summary,
  Tile,
  UnitState,
} from "@spirecrown/engine";
import { applyPlayed, playedBy, turnLimit } from "@spirecrown/protocol";
import type { Played, PlayerCommand, Setup, TurnTime } from "@spirecrown/protocol";
import { describeEvents, describeTimeout } from "./log";
import { sameTile } from "./notation";

export type Mode = "move" | "attack";

/** A turn time, or none: a game at this screen may have no time limit. */
export type TurnTimer = TurnTime | "off";

/**
 * Judges a command from the screen before it is played: false leaves the game as it was. A lesson
 * turns every command but the one it asks for into a hint. Choosing a unit the rules won't let the
 * player command is judged too, as that unit's refused command to face north.
 */
export type Allow = (before: GameState, command: Command, outcome: Applied | RuleError) => boolean;

/**
 * A command as it was applied: its number in the game, counting from 1, the states around it, and
 * the engine's events.
 */
export interface Happened {
  number: number;
  before: GameState;
  events: GameEvent[];
  after: GameState;
}

/** The engine's forecast for one unit the aimed attack reaches. */
export type Preview = Forecast;

export interface MatchView {
  /** The unit whose details are shown. */
  selected: string | null;
  /** The selected unit can be commanded now. */
  commandable: boolean;
  mode: Mode | null;
  /** The engine's movableTiles, when the mode is "move". */
  movable: Tile[];
  /** The engine's attackableTiles, when the mode is "attack". */
  attackable: Tile[];
  /** The tile the attack is aimed at, or the move waiting to be confirmed goes to. */
  aimed: Tile | null;
  /** The tiles the aimed attack reaches. */
  area: Tile[];
  /** For each unit the aimed attack reaches, the engine's forecast. */
  previews: Preview[];
  canMove: boolean;
  canAttack: boolean;
  canSpecial: boolean;
  canFace: boolean;
  /** The last refusal, cleared by the next accepted command. */
  message: string | null;
}

const NONE: Abilities = { move: false, attack: false, special: false, face: false };

const REFUSED: Record<Command["type"] | "select", string> = {
  select: "Can't command that unit",
  move: "Can't move there",
  attack: "Can't attack there",
  special: "Can't make that special attack",
  face: "Can't turn",
  pass: "Can't end the turn",
  surrender: "Can't surrender",
  timeout: "Can't end the turn",
};

function includes(tiles: Tile[], tile: Tile): boolean {
  return tiles.some((each) => sameTile(each, tile));
}

/** The engine's outcome for the command: what it applies, or the rule it refuses it under. */
function attempt(state: GameState, command: Command, roll: Roll): Applied | RuleError {
  try {
    return apply(state, command, roll);
  } catch (error) {
    if (error instanceof RuleError) return error;
    throw error;
  }
}

function refusal(what: keyof typeof REFUSED, error: RuleError): string {
  return `${REFUSED[what]} (rule ${error.rule}).`;
}

/** Checking a command needs a roll, but a remote match never draws: the server does. */
const UNDRAWN: Roll = () => 0;

/** `roll`, keeping each number it gives in `drawn`. */
function keeping(roll: Roll, drawn: number[]): Roll {
  return () => {
    const value = roll();
    drawn.push(value);
    return value;
  };
}

/** The command as a player sends it: a surrender names no side, since the server knows it. */
function asSent(command: Command): PlayerCommand {
  if (command.type === "timeout") throw new Error("Only the server's clock sends timeout.");
  return command.type === "surrender" ? { type: "surrender" } : command;
}

/** Sends a command to the server with the length of the record the player saw. */
type Send = (command: PlayerCommand, at: number) => void;

/** What a spectator's match is given: it plays neither side and sends nothing. */
export const WATCHING: { humans: Side[]; send: Send } = { humans: [], send: () => undefined };

/** A remote match's link to the server: where commands go and how much of the record arrived. */
interface Remote {
  send: Send;
  /** The entries received, which is the record's length. */
  played: number;
  /** The command sent whose answer has not come back. */
  sent: PlayerCommand | null;
  /** The connection to the server closed for good. */
  ended: boolean;
}

/**
 * A game at one screen: the state, the unit selected, the tile aimed at, and the log. It turns
 * tiles and buttons into engine commands and shows a refusal as a message, never as an error.
 *
 * Given `send`, it is remote: the server holds the game. The player's commands are still checked
 * by the engine first, so a refusal shows at once, but an accepted one is sent rather than
 * applied, and the board waits for the server's answer. What the server applied comes back
 * through `receive`, with its draws, and is applied the way local play applies a command.
 */
export class Match {
  /** The teams and who moves first; null for a game that starts from a given state. */
  readonly setup: Setup | null;
  private current: GameState;
  private readonly lines: string[] = [];
  private readonly entries: Played[] = [];
  private selected: string | null = null;
  private mode: Mode | null = null;
  private aimed: Tile | null = null;
  private message: string | null = null;
  private finale: string | null = null;
  /** The side to move as the game ended, so that a draw as the turn passes keeps the seat. */
  private finalSeat: Side | null = null;
  /** A spectator's choice to see the board from North's side. */
  private flipped = false;
  private happened: Happened | null = null;
  private totals: Summary | null = null;
  /** Whether the match has applied every command of the game, with no state taken as it was. */
  private followed = true;
  /** When the turn's time runs out. The limit is set as the turn starts (rule 3.15). */
  private deadline: number;
  private readonly roll: Roll;
  private readonly now: () => number;
  /**
   * The sides played at this screen; the rest are played by the computer through `play`, or,
   * when remote, by the opponent through `receive`.
   */
  private readonly humans: Side[];
  private readonly remote: Remote | null;
  private readonly turnTime: TurnTimer;
  private readonly allow: Allow | null;
  private clockEnded = false;

  /** A game set up by `createGame`, or one that starts from the given state. */
  constructor(
    options: ({ north: Placement[]; south: Placement[]; first: Side } | { state: GameState }) & {
      roll?: Roll;
      now?: () => number;
      humans?: Side[];
      send?: Send;
      turnTime?: TurnTimer;
      allow?: Allow;
    },
  ) {
    if ("state" in options) {
      this.setup = null;
      this.current = options.state;
    } else {
      const { north, south, first } = options;
      this.setup = { north, south, first };
      this.current = createGame(this.setup);
    }
    this.roll = options.roll ?? (() => Math.random() * 100);
    this.now = options.now ?? Date.now;
    this.humans = options.humans ?? ["north", "south"];
    this.remote = options.send ? { send: options.send, played: 0, sent: null, ended: false } : null;
    this.turnTime = options.turnTime ?? "standard";
    this.allow = options.allow ?? null;
    this.deadline = this.turnDeadline();
  }

  /** A remote match rebuilt from the server's record, its log included. */
  static replay(
    setup: Setup,
    record: Played[],
    options: { humans: Side[]; send: Send; timeLeftMs: number; now?: () => number },
  ): Match {
    const { timeLeftMs, ...rest } = options;
    const match = new Match({ ...setup, ...rest });
    for (const entry of record) match.receive(entry, timeLeftMs);
    match.deadline = match.now() + timeLeftMs;
    return match;
  }

  /** A recorded game, replayed to be watched: it plays neither side and sends nothing. */
  static watched(setup: Setup, record: Played[]): Match {
    return Match.replay(setup, record, { ...WATCHING, timeLeftMs: 0 });
  }

  get state(): GameState {
    return this.current;
  }

  get log(): string[] {
    return [...this.lines];
  }

  /** Every command the match applied, in order, with who gave it and the draws it used. */
  get record(): Played[] {
    return [...this.entries];
  }

  /**
   * The last command applied, or null before the first. A refused command leaves it as it was, and
   * so does an adopted state, after which its `after` is no longer the state.
   */
  get last(): Happened | null {
    return this.happened;
  }

  /**
   * What each side did, command by command: null before the first command, and once the match has
   * taken a state it didn't follow.
   */
  get summary(): Summary | null {
    return this.followed ? this.totals : null;
  }

  /**
   * While the computer or the opponent is to move, or a command sent to the server waits for its
   * answer or can no longer reach it, the screen's input is ignored.
   */
  get locked(): boolean {
    return !this.current.result && (this.stalled || !this.plays(this.current.toMove));
  }

  /** No command can go to the server now, whoever is to move. */
  private get stalled(): boolean {
    return this.waiting || this.ended;
  }

  /** Remote mode: the connection to the server closed for good. */
  get ended(): boolean {
    return this.remote?.ended ?? false;
  }

  /** Whether the side is played at this screen. */
  plays(side: Side): boolean {
    return this.humans.includes(side);
  }

  /**
   * The side the board is drawn from: the one human's side, for a spectator, who has no side,
   * South's until they flip the board, or at one screen the side to move, until the game ends and
   * the board stays where it was.
   */
  get seat(): Side {
    const [human] = this.humans;
    if (this.watching) return this.flipped ? "north" : "south";
    return this.humans.length === 1 && human ? human : (this.finalSeat ?? this.current.toMove);
  }

  /**
   * Whether the turn has a time limit: always in a remote match, whose room sets it, and at this
   * screen unless the game has none.
   */
  get timed(): boolean {
    return this.remote !== null || this.turnTime !== "off";
  }

  /** Whether commands from the screen are judged before they are played, as in a lesson. */
  get coached(): boolean {
    return this.allow !== null;
  }

  /** Whether the server holds the game and the other side is played elsewhere. */
  get online(): boolean {
    return this.remote !== null;
  }

  /** Remote and playing neither side: a spectator's match. */
  get watching(): boolean {
    return this.online && this.humans.length === 0;
  }

  /** Whether a spectator has flipped the board to see it from North's side. */
  get isFlipped(): boolean {
    return this.flipped;
  }

  /** Turns a spectator's board to the other side; a player's board turns only with the seat. */
  flip(): void {
    if (this.watching) this.flipped = !this.flipped;
  }

  /** Remote mode: how many of the server's entries have been applied, the record's length. */
  get played(): number {
    return this.remote?.played ?? 0;
  }

  /** A command was sent to the server and its answer has not come back. */
  get waiting(): boolean {
    return (this.remote?.sent ?? null) !== null;
  }

  /** Whether the clock's timeout ended the game (rule 3.17). */
  get timedOut(): boolean {
    return this.clockEnded;
  }

  /** The sentence that ends the game, or null while it goes on. */
  get ending(): string | null {
    return this.finale;
  }

  view(): MatchView {
    const state = this.current;
    const unit = this.unit();
    const can = unit && !this.locked ? abilities(this.current, unit.id) : NONE;
    const commandable = can.move || can.attack || can.special || can.face;
    const mode = commandable ? this.mode : null;
    const aimed = unit && mode ? this.aimed : null;
    const aimedAttack = mode === "attack" ? aimed : null;
    return {
      selected: unit?.id ?? null,
      commandable,
      mode,
      movable: unit && mode === "move" ? movableTiles(state, unit.id) : [],
      attackable: unit && mode === "attack" ? attackableTiles(state, unit.id) : [],
      aimed,
      area: unit && aimedAttack ? attackArea(state, unit.id, aimedAttack) : [],
      previews: unit && aimedAttack ? forecast(state, unit.id, aimedAttack) : [],
      canMove: can.move,
      canAttack: can.attack,
      canSpecial: can.special,
      canFace: can.face,
      message: this.message,
    };
  }

  /**
   * A click, or Enter or Space, on a tile. The aimed tile, chosen again, commits it. Another unit
   * that could be commanded is selected rather than aimed at; any other unit in reach, the
   * attacker included, can be aimed at. A tile to move to is moved to at once, or with `confirm`
   * aimed first, so that choosing it again or pressing Move makes the move. A spectator's click
   * only chooses the unit to read, or clears it.
   */
  activate(tile: Tile, confirm = false): void {
    const unit = this.current.units.find((each) => sameTile(each, tile));
    if (this.watching) {
      this.clear();
      this.selected = unit?.id ?? null;
      return;
    }
    if (this.current.result || this.locked) return;
    const view = this.view();
    if (view.aimed && sameTile(tile, view.aimed)) {
      this.commit();
    } else if (unit && unit.id !== view.selected && this.commandable(unit)) {
      this.select(unit);
    } else if (view.mode === "attack" && includes(view.attackable, tile)) {
      this.aimed = { x: tile.x, y: tile.y };
    } else if (view.mode === "move" && view.selected && includes(view.movable, tile)) {
      if (confirm) this.aimed = { x: tile.x, y: tile.y };
      else this.orderAt(tile);
    } else if (unit) {
      this.select(unit);
    } else {
      this.clear();
    }
  }

  setMode(mode: Mode): void {
    const unit = this.current.result || this.locked ? undefined : this.unit();
    if (unit && abilities(this.current, unit.id)[mode]) this.enter(unit, mode);
  }

  /** Commits the aimed tile: the attack aimed, or the move being confirmed. */
  commit(): void {
    const { aimed } = this.view();
    if (aimed) this.orderAt(aimed);
  }

  special(): void {
    const unit = this.unit();
    if (unit) this.order({ type: "special", unit: unit.id });
  }

  face(direction: Direction): void {
    const unit = this.unit();
    if (unit) this.order({ type: "face", unit: unit.id, direction });
  }

  /** Passes. */
  endTurn(): void {
    this.order({ type: "pass" });
  }

  /**
   * The player at the screen surrenders: the side to move, unless only one side is human. A lesson
   * has no surrender.
   */
  surrender(): void {
    if (this.stalled || this.coached) return;
    const command: Command = { type: "surrender", side: this.seat };
    this.show(command, this.run(command));
  }

  /**
   * Applies a command from the computer or the clock, logging a reason given before what it does.
   * Returns false when the rules refuse it, which the player is not shown.
   */
  play(command: Command, reason?: string): boolean {
    return this.run(command, reason) === null;
  }

  /** Escape: clears the aim, then the selection, which a spectator can clear too. */
  cancel(): void {
    if (this.locked && !this.watching) return;
    if (this.aimed) this.aimed = null;
    else this.clear();
  }

  /** Whole seconds left in the turn. */
  timeLeft(): number {
    if (this.current.result) return 0;
    const left = this.deadline - this.now();
    return Math.max(0, Math.ceil(left / 1000));
  }

  /** Sends timeout once the turn's time is up (rule 3.17). A remote match leaves that to the server. */
  tick(): void {
    if (!this.remote && !this.current.result && this.timeLeft() === 0) {
      this.run({ type: "timeout" }, describeTimeout(this.current.toMove));
    }
  }

  /**
   * Remote mode: applies a command the server applied, with its draws, through the same path as
   * local play, and counts the turn down from the time the server says is left. It throws if the
   * engine can't apply the command with exactly those draws.
   */
  receive(entry: Played, timeLeftMs: number): GameState {
    const remote = this.expectRemote();
    const before = this.current;
    const applied = applyPlayed(before, entry);
    this.take(
      before,
      entry,
      applied,
      entry.by === "clock" ? describeTimeout(before.toMove) : undefined,
    );
    remote.played += 1;
    // The player's own command is the answer to the one sent; the clock's or the opponent's
    // leaves it waiting for its own answer.
    if (entry.by !== "clock" && this.plays(entry.by)) remote.sent = null;
    this.deadline = this.now() + timeLeftMs;
    return this.current;
  }

  /** Remote mode: the server refused the command sent, for the reason in these words. */
  refused(words: string): void {
    this.expectRemote().sent = null;
    this.message = words;
  }

  /**
   * Remote mode: the server refused the command sent as stale, since the record grew first, as
   * when the clock ended the turn. A surrender still stands, so it goes again at the record's new
   * length; anything else is dropped, in these words.
   */
  stale(words: string): void {
    const remote = this.expectRemote();
    const { sent } = remote;
    if (sent?.type === "surrender" && !this.current.result) remote.send(sent, remote.played);
    else this.refused(words);
  }

  /** Remote mode: the connection to the server closed for good, so the match takes no more input. */
  end(): void {
    this.expectRemote().ended = true;
  }

  /** Remote mode: takes the server's state as it is, when this page's rules can't reach it. */
  adopt(state: GameState): void {
    this.expectRemote().sent = null;
    this.current = state;
    this.followed = false;
    this.clear();
  }

  private turnDeadline(): number {
    if (this.turnTime === "off") return Infinity;
    return this.now() + turnLimit(this.current, this.turnTime) * 1000;
  }

  private unit(): UnitState | undefined {
    return unitIn(this.current, this.selected);
  }

  /** Whether the unit could be given a command now. */
  private commandable(unit: UnitState): boolean {
    const { acted, toMove } = this.current;
    if (unit.side !== toMove || (acted && acted.unit !== unit.id)) return false;
    return Object.values(abilities(this.current, unit.id)).some(Boolean);
  }

  private select(unit: UnitState): void {
    const { acted, toMove } = this.current;
    if (unit.side === toMove && acted && acted.unit !== unit.id) {
      // One unit a turn: the engine names the rule.
      const command: Command = { type: "face", unit: unit.id, direction: "N" };
      const probe = attempt(this.current, command, () => 0);
      if (probe instanceof RuleError && this.allowed(command, () => probe)) {
        this.message = refusal("select", probe);
      }
      return;
    }
    this.selected = unit.id;
    const can = abilities(this.current, unit.id);
    const mode = can.move ? "move" : can.attack ? "attack" : null;
    this.enter(unit, mode);
  }

  /** Switches mode. An attack with no choice of target is aimed at once, at the unit's own tile. */
  private enter(unit: UnitState, mode: Mode | null): void {
    this.mode = mode;
    this.aimed =
      mode === "attack" && aimsAtSelf(this.current, unit.id) ? { x: unit.x, y: unit.y } : null;
  }

  private clear(): void {
    this.selected = null;
    this.mode = null;
    this.aimed = null;
  }

  /** Moves the selected unit to the tile, or attacks it, by the mode it is in. */
  private orderAt(tile: Tile): void {
    const { selected, mode } = this.view();
    if (!selected || !mode) return;
    const at = { x: tile.x, y: tile.y };
    if (mode === "move") this.order({ type: "move", unit: selected, to: at });
    else this.order({ type: "attack", unit: selected, target: at });
  }

  /** A command from the screen, which the computer's turn ignores and `allow` may turn away. */
  private order(command: Command): void {
    if (this.locked) return;
    if (this.allowed(command, () => attempt(this.current, command, this.roll))) {
      this.show(command, this.run(command));
    }
  }

  /**
   * Whether a command from the screen may be played, or its refusal shown: `allow` decides, from
   * the outcome, and what it turns away leaves no message, since a lesson gives its hint instead.
   */
  private allowed(command: Command, outcome: () => Applied | RuleError): boolean {
    if (!this.allow || this.allow(this.current, command, outcome())) return true;
    this.message = null;
    return false;
  }

  /** Shows the player why the rules refused their command. */
  private show(command: Command, refused: RuleError | null): void {
    if (refused) this.message = refusal(command.type, refused);
  }

  private expectRemote(): Remote {
    if (!this.remote) throw new Error("Only a remote match hears from the server.");
    return this.remote;
  }

  /**
   * Applies a command, or in remote mode sends it, and returns null; or returns the refusal,
   * leaving the game as it was.
   */
  private run(command: Command, reason?: string): RuleError | null {
    const before = this.current;
    if (before.result) return null;
    const rolls: number[] = [];
    const outcome = attempt(before, command, this.remote ? UNDRAWN : keeping(this.roll, rolls));
    if (outcome instanceof RuleError) return outcome;
    if (this.remote) {
      // Waiting before the send, so that a send that fails at once can call `refused`.
      const sent = asSent(command);
      this.remote.sent = sent;
      this.message = null;
      this.remote.send(sent, this.remote.played);
      return null;
    }
    this.take(before, { by: playedBy(before, command), command, rolls }, outcome, reason);
    if (command.type === "timeout" && outcome.state.result) this.clockEnded = true;
    if (outcome.state.turn !== before.turn) this.deadline = this.turnDeadline();
    return null;
  }

  /**
   * Takes an applied command into the game, its record, its log, and its summary, with a reason
   * given before what it does. `played` is the command with who gave it and the draws it was
   * applied with.
   */
  private take(before: GameState, played: Played, applied: Applied, reason?: string): void {
    const { state: after, events } = applied;
    this.entries.push(played);
    this.happened = { number: (this.happened?.number ?? 0) + 1, before, events, after };
    const lines = describeEvents(events, before, after);
    if (reason) lines.unshift(reason);
    this.lines.push(...lines);
    this.totals = tally(this.totals, before, played.command, played.rolls);
    this.current = after;
    this.message = null;

    if (after.result) {
      this.finale = `${reason ? `${reason} ` : ""}${lines.at(-1) ?? ""}`;
      this.finalSeat = before.toMove;
    }
    // A spectator's unit stays chosen through the turn: it can't be commanded, so it isn't
    // selected again, which would say why.
    const unit = this.unit();
    if (after.result || after.turn !== before.turn || !unit) this.clear();
    else if (!this.watching) this.select(unit);
  }
}
