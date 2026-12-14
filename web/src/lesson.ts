// The lesson runner: a drill's position on the play page's own match, its steps one at a time,
// and North's scripted replies. A command from the screen is played only when it meets the step's
// goal; any other gets the step's hint and leaves the board as it was. A practice lesson is a whole
// game against the computer, with a team the player chooses.
import { RuleError, unitIn, validateTeam } from "@spirecrown/engine";
import type {
  Applied,
  Command,
  Direction,
  GameState,
  Level,
  Placement,
  Tile,
  UnitType,
} from "@spirecrown/engine";
import type { LessonId } from "@spirecrown/protocol";
import { position, tileOf } from "./diagram";
import type { Piece } from "./diagram";
import type { Part } from "./how-to-play";
import { Match } from "./match";
import { tileName } from "./notation";

/** A unit, named by the tile it stands on when the lesson begins. */
type Unit = string;

export type Goal =
  | { kind: "select"; unit: Unit }
  | { kind: "aim"; unit: Unit; at: string }
  | { kind: "move"; unit: Unit; to: string[] }
  | { kind: "attack"; unit: Unit; at: string }
  | { kind: "face"; unit: Unit; facing: Direction }
  | { kind: "special"; unit: Unit }
  | { kind: "pass" };

export type Reply =
  | { kind: "move"; unit: Unit; to: string }
  | { kind: "attack"; unit: Unit; at: string }
  | { kind: "face"; unit: Unit; facing: Direction };

export interface Step {
  /** What to do, shown and read out when the step begins. */
  say: string;
  /** Shown in place of any other command. */
  hint: string;
  goal: Goal;
  /** North's commands once the step's command ends South's turn; North then passes. */
  reply?: Reply[];
}

/** Where to read more: a part of How to play, or units in the unit guide. */
export type More = { part: Part } | { units: UnitType[] };

interface LessonBase {
  /** In the address, the store, and the counts: "moving". */
  id: LessonId;
  title: string;
  /** One line for the list. */
  about: string;
  /** What the lesson taught, shown when it ends. */
  done: string;
  more: More;
}

export interface Drill extends LessonBase {
  /** The position; South moves first. */
  pieces: Piece[];
  steps: Step[];
}

export interface Practice extends LessonBase {
  game: {
    /** The units the player may choose from, in the order shown and placed. */
    offer: UnitType[];
    /** How many to choose. */
    choose: number;
    /** Where the chosen units stand, as North writes a formation (rule 1.5), in the order of `offer`. */
    tiles: string[];
    /** North's team, as North writes it. */
    north: { type: UnitType; tile: string }[];
    level: Level;
    /** Shown while the team is chosen, then while the game is played. */
    team: string;
    play: string;
  };
}

export type Lesson = Drill | Practice;

/** Rule 5.15's block draw in every lesson, so that a lesson always plays the same way. */
export const LESSON_DRAW = 50;

/** A step under way, North replying to the last one, or the lesson over. */
export type Phase = "step" | "reply" | "done";

export class LessonRun {
  readonly lesson: Drill;
  /** South is played here; North by `reply`. Untimed, with every draw LESSON_DRAW. */
  readonly match: Match;
  private index = 0;
  private stage: Phase = "step";
  private lastHint: string | null = null;
  private hintCount = 0;
  /** Each unit's id, by the tile it starts on. */
  private readonly units: Map<Unit, string>;
  /** North's commands still to come this turn. */
  private replies: Command[] = [];

  constructor(lesson: Drill, options: { now?: () => number } = {}) {
    this.lesson = lesson;
    const state = position(lesson.pieces, "south");
    this.units = new Map(state.units.map((unit) => [tileName(unit), unit.id]));
    this.match = new Match({
      state,
      roll: () => LESSON_DRAW,
      humans: ["south"],
      turnTime: "off",
      allow: (_before, command, outcome) => this.allow(command, outcome),
      ...(options.now && { now: options.now }),
    });
  }

  /** The current step's index. */
  get step(): number {
    return this.index;
  }

  get phase(): Phase {
    return this.stage;
  }

  /** The last hint given in this step. */
  get hint(): string | null {
    return this.lastHint;
  }

  /** How many hints have been given in the lesson. */
  get hints(): number {
    return this.hintCount;
  }

  /** The tiles to mark: none while North replies or once the lesson is done. */
  goals(): Tile[] {
    const goal = this.lesson.steps[this.index]?.goal;
    if (this.stage !== "step" || !goal) return [];
    switch (goal.kind) {
      case "select":
      case "face":
      case "special": {
        const unit = unitIn(this.match.state, this.id(goal.unit));
        return unit ? [{ x: unit.x, y: unit.y }] : [];
      }
      case "move":
        return goal.to.map(tileOf);
      case "aim":
      case "attack":
        return [tileOf(goal.at)];
      case "pass":
        return [];
    }
  }

  /**
   * Advances past a select or aim step the board now shows, and begins the next step, or ends the
   * lesson, once North's reply is over.
   */
  update(): void {
    if (this.stage === "reply" && this.match.state.toMove === "south") this.stage = this.after();
    while (this.stage === "step" && this.shown()) this.advance(false);
  }

  /** North's next command: the next scripted reply, then a pass. */
  reply(): Command {
    return this.replies.shift() ?? { type: "pass" };
  }

  /** The id of the unit that starts on this tile. */
  private id(unit: Unit): string {
    const id = this.units.get(unit);
    if (!id) throw new Error(`No unit starts on ${unit}.`);
    return id;
  }

  /** Whether the board shows what the step's select or aim goal asks for. */
  private shown(): boolean {
    const goal = this.lesson.steps[this.index]?.goal;
    const { selected, aimed, mode } = this.match.view();
    if (goal?.kind !== "select" && goal?.kind !== "aim") return false;
    if (selected !== this.id(goal.unit)) return false;
    // A move waiting to be confirmed is aimed too, but only an attack meets an aim goal.
    return (
      goal.kind === "select" || (mode === "attack" && aimed !== null && tileName(aimed) === goal.at)
    );
  }

  /** Whether an applied command meets the goal. */
  private meets(goal: Goal, command: Command, after: GameState): boolean {
    switch (goal.kind) {
      case "move": {
        const id = this.id(goal.unit);
        const unit = unitIn(after, id);
        return (
          command.type === "move" &&
          command.unit === id &&
          !!unit &&
          goal.to.includes(tileName(unit))
        );
      }
      case "attack":
        return (
          command.type === "attack" &&
          command.unit === this.id(goal.unit) &&
          tileName(command.target) === goal.at
        );
      case "face":
        return (
          command.type === "face" &&
          command.unit === this.id(goal.unit) &&
          command.direction === goal.facing
        );
      case "special":
        return command.type === "special" && command.unit === this.id(goal.unit);
      case "pass":
        return command.type === "pass";
      case "select":
      case "aim":
        return false;
    }
  }

  /** The match's `allow`: plays the command that meets the step's goal, and hints at any other. */
  private allow(command: Command, outcome: Applied | RuleError): boolean {
    const step = this.lesson.steps[this.index];
    if (this.stage !== "step" || !step) return false;
    if (!(outcome instanceof RuleError) && this.meets(step.goal, command, outcome.state)) {
      this.replies = (step.reply ?? []).map((reply) => this.command(reply));
      // A step that ends the game ends the lesson, with no reply to wait for.
      this.advance(!outcome.state.result && outcome.state.toMove !== "south");
      return true;
    }
    this.lastHint = step.hint;
    this.hintCount += 1;
    return false;
  }

  /** Goes on past the step, to North's reply first when South's turn has ended. */
  private advance(ended: boolean): void {
    this.index += 1;
    this.lastHint = null;
    this.stage = ended ? "reply" : this.after();
  }

  /** What follows a step and its reply: the next step, or the end. */
  private after(): Phase {
    return this.index === this.lesson.steps.length ? "done" : "step";
  }

  private command(reply: Reply): Command {
    const unit = this.id(reply.unit);
    switch (reply.kind) {
      case "move":
        return { type: "move", unit, to: tileOf(reply.to) };
      case "attack":
        return { type: "attack", unit, target: tileOf(reply.at) };
      case "face":
        return { type: "face", unit, direction: reply.facing };
    }
  }
}

/** Choosing the team, the game under way, or the game over. */
export type PracticePhase = "team" | "game" | "done";

/** A practice lesson: a team chosen from the lesson's offer, then a whole game against the computer. */
export class PracticeRun {
  readonly lesson: Practice;
  private game: Match | null = null;
  private last: UnitType[];
  private readonly now: (() => number) | undefined;

  constructor(lesson: Practice, options: { now?: () => number; chosen?: UnitType[] } = {}) {
    this.lesson = lesson;
    this.now = options.now;
    this.last = options.chosen ?? [];
  }

  /** Null until a team is chosen. */
  get match(): Match | null {
    return this.game;
  }

  get phase(): PracticePhase {
    if (!this.game) return "team";
    return this.game.state.result ? "done" : "game";
  }

  /** The last team chosen, kept for Start over. */
  get chosen(): UnitType[] {
    return [...this.last];
  }

  /**
   * Starts the game with these units: null when it has begun, or the words of the error. The units
   * stand on `tiles` in `offer`'s order; South moves first; untimed; every command the rules allow
   * is played.
   */
  choose(types: UnitType[]): string | null {
    const { offer, choose, tiles, north } = this.lesson.game;
    const picked = offer.filter((type) => types.includes(type));
    if (types.length !== choose || picked.length !== choose) {
      return `Choose ${choose} units to start; you have chosen ${picked.length}.`;
    }
    const placed = (type: UnitType, tile: string): Placement => ({ type, ...tileOf(tile) });
    const south = picked.map((type, index) => placed(type, tiles[index] ?? ""));
    const refused = validateTeam(south);
    if (refused.length > 0) return refused.join(" ");
    this.last = [...types];
    this.game = new Match({
      north: north.map(({ type, tile }) => placed(type, tile)),
      south,
      first: "south",
      humans: ["south"],
      turnTime: "off",
      // Coached, as every lesson is, so the game has no surrender and no result dialog.
      allow: () => true,
      ...(this.now && { now: this.now }),
    });
    return null;
  }

  /** The phase follows the game, so there is nothing to bring up to date. */
  update(): void {}

  /** Steps met, for the counts: 0 choosing, 1 playing, 2 done. */
  get step(): number {
    return ["team", "game", "done"].indexOf(this.phase);
  }

  /** A practice game marks no tile. */
  goals(): Tile[] {
    return [];
  }
}

export type Run = LessonRun | PracticeRun;

/**
 * The run for a lesson: a drill's steps, or a practice game. A practice game started over from
 * `last` keeps its last team checked.
 */
export function startRun(
  lesson: Lesson,
  options: { now?: () => number } = {},
  last: Run | null = null,
): Run {
  if (!("game" in lesson)) return new LessonRun(lesson, options);
  const chosen = last instanceof PracticeRun && last.lesson === lesson ? last.chosen : [];
  return new PracticeRun(lesson, { ...options, chosen });
}
