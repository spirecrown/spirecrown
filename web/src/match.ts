import {
  aimsAtSelf,
  apply,
  attackableTiles,
  attackArea,
  canSpecial,
  createGame,
  forecast,
  movableTiles,
  RuleError,
  turnTimeLimit,
} from "@spirecrown/engine";
import type {
  Applied,
  Forecast,
  Command,
  Direction,
  GameState,
  Placement,
  Roll,
  Side,
  Tile,
  UnitState,
} from "@spirecrown/engine";
import { describeEvents, describeTimeout } from "./log";

export type Mode = "move" | "attack";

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

interface Abilities {
  move: boolean;
  attack: boolean;
  special: boolean;
  face: boolean;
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

function sameTile(a: Tile, b: Tile): boolean {
  return a.x === b.x && a.y === b.y;
}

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

/** Whether the engine would accept the command. The probe's block draws never matter. */
function allowed(state: GameState, command: Command): boolean {
  return !(attempt(state, command, () => 0) instanceof RuleError);
}

/**
 * A game at one screen: the state, the unit selected, the tile aimed at, and the log. It turns
 * tiles and buttons into engine commands and shows a refusal as a message, never as an error.
 */
export class Match {
  private current: GameState;
  private readonly lines: string[] = [];
  private selected: string | null = null;
  private mode: Mode | null = null;
  private aimed: Tile | null = null;
  private message: string | null = null;
  private finale: string | null = null;
  /** When the turn's time runs out. The limit is set as the turn starts (rule 3.15). */
  private deadline: number;
  private readonly roll: Roll;
  private readonly now: () => number;

  constructor(options: {
    north: Placement[];
    south: Placement[];
    first: Side;
    roll?: Roll;
    now?: () => number;
  }) {
    const { north, south, first } = options;
    this.current = createGame({ north, south, first });
    this.roll = options.roll ?? (() => Math.random() * 100);
    this.now = options.now ?? Date.now;
    this.deadline = this.turnDeadline();
  }

  get state(): GameState {
    return this.current;
  }

  get log(): string[] {
    return [...this.lines];
  }

  /** The sentence that ends the game, or null while it goes on. */
  get ending(): string | null {
    return this.finale;
  }

  view(): MatchView {
    const state = this.current;
    const unit = this.unit();
    const can = unit ? this.abilities(unit) : NONE;
    const commandable = can.move || can.attack || can.special || can.face;
    const mode = commandable ? this.mode : null;
    const aimed = unit && mode === "attack" ? this.aimed : null;
    return {
      selected: unit?.id ?? null,
      commandable,
      mode,
      movable: unit && mode === "move" ? movableTiles(state, unit.id) : [],
      attackable: unit && mode === "attack" ? attackableTiles(state, unit.id) : [],
      aimed,
      area: unit && aimed ? attackArea(state, unit.id, aimed) : [],
      previews: unit && aimed ? forecast(state, unit.id, aimed) : [],
      canMove: can.move,
      canAttack: can.attack,
      canSpecial: can.special,
      canFace: can.face,
      message: this.message,
    };
  }

  /**
   * A click, or Enter or Space, on a tile. Another unit that could be commanded is selected
   * rather than aimed at; any other unit in reach, the attacker included, can be aimed at.
   */
  activate(tile: Tile): void {
    if (this.current.result) return;
    const view = this.view();
    const unit = this.current.units.find((each) => sameTile(each, tile));
    if (view.mode === "attack" && view.aimed && sameTile(tile, view.aimed)) {
      this.attack();
    } else if (unit && unit.id !== view.selected && this.commandable(unit)) {
      this.select(unit);
    } else if (view.mode === "attack" && includes(view.attackable, tile)) {
      this.aimed = { x: tile.x, y: tile.y };
    } else if (view.mode === "move" && view.selected && includes(view.movable, tile)) {
      this.run({ type: "move", unit: view.selected, to: { x: tile.x, y: tile.y } });
    } else if (unit) {
      this.select(unit);
    } else {
      this.clear();
    }
  }

  setMode(mode: Mode): void {
    const unit = this.current.result ? undefined : this.unit();
    if (unit && this.abilities(unit)[mode]) this.enter(unit, mode);
  }

  /** Commits the aimed tile. */
  attack(): void {
    const unit = this.unit();
    if (unit && this.aimed) this.run({ type: "attack", unit: unit.id, target: this.aimed });
  }

  special(): void {
    const unit = this.unit();
    if (unit) this.run({ type: "special", unit: unit.id });
  }

  face(direction: Direction): void {
    const unit = this.unit();
    if (unit) this.run({ type: "face", unit: unit.id, direction });
  }

  /** Passes. */
  endTurn(): void {
    this.run({ type: "pass" });
  }

  /** The side to move surrenders. */
  surrender(): void {
    this.run({ type: "surrender", side: this.current.toMove });
  }

  /** Escape: clears the aim, then the selection. */
  cancel(): void {
    if (this.aimed) this.aimed = null;
    else this.clear();
  }

  /** Whole seconds left in the turn. */
  timeLeft(): number {
    if (this.current.result) return 0;
    const left = this.deadline - this.now();
    return Math.max(0, Math.ceil(left / 1000));
  }

  /** Sends timeout once the turn's time is up (rule 3.17). */
  tick(): void {
    if (!this.current.result && this.timeLeft() === 0) this.run({ type: "timeout" });
  }

  private turnDeadline(): number {
    return this.now() + turnTimeLimit(this.current) * 1000;
  }

  private unit(): UnitState | undefined {
    return this.current.units.find((unit) => unit.id === this.selected);
  }

  private abilities(unit: UnitState): Abilities {
    const state = this.current;
    const id = unit.id;
    const aims = aimsAtSelf(state, id) ? [unit] : attackableTiles(state, id);
    return {
      move: movableTiles(state, id).some((to) => allowed(state, { type: "move", unit: id, to })),
      attack: aims.some((target) => allowed(state, { type: "attack", unit: id, target })),
      special: !state.result && canSpecial(state, id),
      face: allowed(state, { type: "face", unit: id, direction: unit.facing ?? "N" }),
    };
  }

  /** Whether the unit could be given a command now. */
  private commandable(unit: UnitState): boolean {
    const { acted, toMove } = this.current;
    if (unit.side !== toMove || (acted && acted.unit !== unit.id)) return false;
    return Object.values(this.abilities(unit)).some(Boolean);
  }

  private select(unit: UnitState): void {
    const { acted, toMove } = this.current;
    if (unit.side === toMove && acted && acted.unit !== unit.id) {
      // One unit a turn: the engine names the rule.
      const probe = attempt(this.current, { type: "face", unit: unit.id, direction: "N" }, () => 0);
      if (probe instanceof RuleError) this.message = refusal("select", probe);
      return;
    }
    this.selected = unit.id;
    const can = this.abilities(unit);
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

  private run(command: Command): void {
    const before = this.current;
    if (before.result) return;
    const outcome = attempt(before, command, this.roll);
    if (outcome instanceof RuleError) {
      this.message = refusal(command.type, outcome);
      return;
    }
    const { state: after, events } = outcome;
    const lines = describeEvents(events, before, after);
    if (command.type === "timeout") lines.unshift(describeTimeout(before.toMove));
    this.lines.push(...lines);
    this.current = after;
    this.message = null;

    if (after.result) {
      const timedOut = command.type === "timeout" ? `${lines[0]} ` : "";
      this.finale = `${timedOut}${lines.at(-1) ?? ""}`;
    }
    if (after.turn !== before.turn) this.deadline = this.turnDeadline();
    const unit = this.unit();
    if (after.result || after.turn !== before.turn || !unit) this.clear();
    else this.select(unit);
  }
}
