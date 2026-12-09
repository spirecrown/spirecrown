import { attack, attackRefusal, bury } from "./attacks";
import { DIRECTIONS, findUnit } from "./board";
import { endFocus, heldBy, holders, isReady, release, sicken } from "./effects";
import { RuleError } from "./error";
import { moveRefusal, moveUnit } from "./movement";
import { special, specialRefusal } from "./specials";
import type {
  Applied,
  Command,
  Focus,
  GameEvent,
  GameState,
  Result,
  Roll,
  Side,
  TurnNotes,
  UnitState,
} from "./types";
import { isMobile, recoveryWait } from "./units";

const SIDES: Side[] = ["north", "south"];

/** Rule 9.16: the Furgon's wait after its Enraged Attack. */
const EXHAUSTION = 6;

/** Rule 8.4: 3 passes by each player. */
const PASSES_TO_DRAW = 6;

/** Rule 8.5. */
const QUIET_TURNS_TO_DRAW = 30;

function other(side: Side): Side {
  return side === "north" ? "south" : "north";
}

export function freshNotes(): TurnNotes {
  return { contact: false, leftPoison: false, stunned: [] };
}

function refuse(rule: string | null): void {
  if (rule) throw new RuleError(rule);
}

function finish(state: GameState, result: Result, events: GameEvent[]): void {
  state.result = result;
  events.push({ type: "result", result });
}

/** Rule 5.19. */
function decay(modifier: number): number {
  const next = modifier * 0.9;
  return Math.abs(next) < 2 ? 0 : next;
}

/** Rules 8.4 and 8.5. */
function stalemate(state: GameState): Result | null {
  if (state.passes >= PASSES_TO_DRAW) return { kind: "draw", by: "passes" };
  if (state.quietTurns >= QUIET_TURNS_TO_DRAW) return { kind: "draw", by: "no-contact" };
  return null;
}

/** Rules 8.1 to 8.3: a side with no mobile unit left free has lost, and its units leave. */
function judge(state: GameState, events: GameEvent[]): void {
  const beaten = SIDES.filter(
    (side) =>
      !state.units.some(
        (unit) => unit.side === side && isMobile(unit.type) && !heldBy(state, unit.id, "paralyze"),
      ),
  );
  const [loser] = beaten;
  if (beaten.length === 2) {
    finish(state, { kind: "draw", by: "units" }, events);
  } else if (loser) {
    bury(state, unitsOf(state, loser), loser, events);
    finish(state, { kind: "win", winner: other(loser), by: "units" }, events);
  }
}

function unitsOf(state: GameState, side: Side): string[] {
  return state.units.filter((unit) => unit.side === side).map((unit) => unit.id);
}

/** Rule 8.7. */
function surrender(state: GameState, side: Side, events: GameEvent[]): void {
  bury(state, unitsOf(state, side), side, events);
  finish(state, { kind: "win", winner: other(side), by: "surrender" }, events);
}

/** Rule 3.11: a turn passes by itself while its player has no unit that can be commanded. */
export function passIdleTurn(state: GameState, events: GameEvent[]): void {
  const idle = !state.units.some((unit) => unit.side === state.toMove && isReady(state, unit));
  if (!state.result && idle) endTurn(state, events);
}

/**
 * Everything the rules place at the end of a turn: waits (rules 6.2 to 6.4, 9.16), the end of
 * rage (9.15), poison (7.11), the blocking modifiers (5.19), and the draws of rules 8.4 and 8.5.
 */
function endTurn(state: GameState, events: GameEvent[]): void {
  const side = state.toMove;
  const { acted, notes } = state;
  for (const unit of state.units.filter((each) => each.side === side)) {
    if (unit.id === acted?.unit) {
      unit.wait = unit.exhausted
        ? EXHAUSTION
        : recoveryWait(unit.type, acted.moved, acted.attacked);
    } else if (unit.wait > 0 && !notes.stunned.includes(unit.id)) {
      unit.wait -= 1;
      if (unit.wait === 0) unit.exhausted = false;
    }
    unit.enraged = false;
  }
  for (const unit of state.units) {
    sicken(unit, holders(state, unit.id, "poison"), events);
    unit.blockModifier = decay(unit.blockModifier);
  }
  state.passes = acted ? 0 : state.passes + 1;
  state.quietTurns = notes.contact ? 0 : state.quietTurns + 1;
  events.push({ type: "turn-end", side });

  state.toMove = other(side);
  state.turn += 1;
  state.acted = null;
  state.notes = freshNotes();
  const draw = stalemate(state);
  if (draw) finish(state, draw, events);
  passIdleTurn(state, events);
}

/** Rules 3.2, 3.7 and 9.14: the rule that keeps the unit from being commanded, or null. */
function commandRefusal(state: GameState, unit: UnitState): string | null {
  if (unit.side !== state.toMove || (state.acted && state.acted.unit !== unit.id)) return "3.2";
  if (unit.type === "shrub") return "9.14";
  if (!isReady(state, unit)) return "3.7";
  return null;
}

export function canSpecial(state: GameState, id: string): boolean {
  const unit = findUnit(state, id);
  return commandRefusal(state, unit) === null && specialRefusal(state, unit) === null;
}

/** Rule 8.6: renewing the same focus on the same units is not contact. */
function renews(before: Focus | null, after: Focus | null): boolean {
  const same = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();
  return !!before && !!after && before.kind === after.kind && same(before.targets, after.targets);
}

type UnitCommand = Extract<Command, { unit: string }>;

/** Rules 3.2 to 3.10: a command to a unit. Returns whether the turn is over. */
function command(state: GameState, order: UnitCommand, draw: Roll, events: GameEvent[]): boolean {
  const unit = findUnit(state, order.unit);
  refuse(commandRefusal(state, unit));
  if (order.type === "move") refuse(moveRefusal(state, unit, order.to));
  if (order.type === "attack") refuse(attackRefusal(state, unit, order.target));
  if (order.type === "special") refuse(specialRefusal(state, unit));
  if (order.type === "face" && !isMobile(unit.type)) refuse("3.5");
  if (order.type === "face" && !DIRECTIONS.includes(order.direction)) refuse("1.3");

  const before = unit.focus;
  endFocus(state, unit, events);
  const acted = state.acted ?? { unit: unit.id, moved: false, attacked: false };
  state.acted = acted;

  if (order.type === "face") {
    unit.facing = order.direction;
    return true;
  }
  if (order.type === "move") {
    state.notes.leftPoison = heldBy(state, unit.id, "poison");
    release(state, unit.id, ["barrier", "poison"], events);
    moveUnit(state, unit, order.to, events);
    acted.moved = true;
    return false;
  }

  release(state, unit.id, ["barrier"], events);
  acted.attacked = true;
  const reached =
    order.type === "attack"
      ? attack(state, unit, order.target, draw, events)
      : special(state, unit, events);
  const touched = reached.some((each) => each.side !== unit.side && each.type !== "shrub");
  const renewed = !acted.moved && renews(before, unit.focus);
  if (touched && !renewed) state.notes.contact = true;
  // Rule 3.10: the unit has died, has begun to focus, has used the Enraged Attack, or can
  // neither move nor turn.
  const enragedAttack = order.type === "special" && unit.type === "furgon";
  return (
    !state.units.includes(unit) || unit.focus !== null || enragedAttack || !isMobile(unit.type)
  );
}

function noRoll(): number {
  throw new Error("This attack needs a block draw (rule 5.15), and no roll was given.");
}

/** Applies one command to a copy of the state. Throws RuleError when the rules refuse it. */
export function apply(state: GameState, order: Command, roll: Roll = noRoll): Applied {
  if (state.result) throw new RuleError("8.1");
  const next = structuredClone(state);
  const events: GameEvent[] = [];
  if (order.type === "surrender") surrender(next, order.side, events);
  else if (order.type === "timeout" && !next.acted) surrender(next, next.toMove, events);
  else if (order.type === "timeout" || order.type === "pass") endTurn(next, events);
  else {
    const over = command(next, order, roll, events);
    judge(next, events);
    if (over && !next.result) endTurn(next, events);
  }
  return { state: next, events };
}

/** Rules 3.14 to 3.16: the turn's limit in seconds. */
export function turnTimeLimit(state: GameState): number {
  if (state.turn <= 2) return 300;
  const count = (side: Side) =>
    Math.max(1, state.units.filter((unit) => unit.side === side && unit.type !== "shrub").length);
  const start = state.startingUnits.north * state.startingUnits.south;
  const now = count("north") * count("south");
  if (start === 1) return 60;
  return Math.floor((120 * (now + start - 2)) / (2 * start - 2));
}
