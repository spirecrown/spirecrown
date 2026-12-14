import { otherSide, unitIn, UNITS } from "@spirecrown/engine";
import type {
  Approach,
  Forecast,
  FocusKind,
  GameEvent,
  GameState,
  Guard,
  Harm,
  NoBlock,
  Result,
  Side,
  UnitState,
  UnitType,
} from "@spirecrown/engine";
import type { Part } from "./how-to-play";
import { figure, SIDE_NAMES, signed, SPECIAL_NAMES, UNIT_NAMES, unitName } from "./names";
import { tileName } from "./notation";

const EFFECTS: Record<FocusKind, { on: string; off: string }> = {
  paralyze: { on: "is paralyzed", off: "is no longer paralyzed" },
  poison: { on: "is poisoned", off: "is no longer poisoned" },
  barrier: { on: "is under a barrier", off: "loses its barrier" },
  armor: { on: "gains armor", off: "loses its added armor" },
};

type Draw = Extract<Result, { kind: "draw" }>["by"];

const DRAWS: Record<Draw, string> = {
  units: "The game is a draw: neither side has a unit left that can move and fight (rule 8.3).",
  passes: "The game is a draw: both players passed three turns in a row (rule 8.4).",
  "no-contact": "The game is a draw: 30 turns passed with no contact (rule 8.5).",
};

function describeResult(result: Result): string {
  if (result.kind === "draw") return DRAWS[result.by];
  const winner = SIDE_NAMES[result.winner];
  const loser = SIDE_NAMES[otherSide(result.winner)];
  return result.by === "surrender"
    ? `${winner} wins: ${loser} surrendered.`
    : `${winner} wins: every ${loser} unit that could move is destroyed or paralyzed.`;
}

/** Said when a turn's time runs out (rule 3.17). */
export function describeTimeout(side: Side): string {
  return `${SIDE_NAMES[side]} ran out of time (rule 3.17).`;
}

/** "South Vanguard at e5": a unit and its tile, in the log and in the panel. */
export function named(unit: UnitState): string {
  return `${unitName(unit)} at ${tileName(unit)}`;
}

/** One sentence per event; `before` and `after` are the states around the command. */
export function describeEvents(events: GameEvent[], before: GameState, after: GameState): string[] {
  const find = (id: string): UnitState | undefined => unitIn(after, id) ?? unitIn(before, id);
  const who = (id: string): string => {
    const unit = find(id);
    return unit ? named(unit) : "A unit";
  };

  return events.map((event) => {
    switch (event.type) {
      case "move": {
        const unit = unitIn(before, event.unit);
        const from = unit ? `${unitName(unit)} moves from ${tileName(unit)}` : "A unit moves";
        return `${from} to ${tileName(event.to)}.`;
      }
      case "attack": {
        const type = find(event.unit)?.type;
        if (event.special) {
          return `${who(event.unit)} uses ${(type && SPECIAL_NAMES[type]) ?? "a special attack"}.`;
        }
        if (event.target) return `${who(event.unit)} attacks ${tileName(event.target)}.`;
        return type && UNITS[type].attack === "heal"
          ? `${who(event.unit)} heals its team.`
          : `${who(event.unit)} attacks.`;
      }
      case "hit":
        return `${who(event.unit)} takes ${event.damage} damage.`;
      case "block":
        return `${who(event.unit)} blocks.`;
      case "heal":
        return `${who(event.unit)} regains ${event.amount} hit points.`;
      case "effect":
        return `${who(event.unit)} ${EFFECTS[event.kind][event.on ? "on" : "off"]}.`;
      case "stun":
        return `${who(event.unit)} is stunned and waits a turn longer.`;
      case "destroyed":
        return `${who(event.unit)} is destroyed.`;
      case "summon": {
        const unit = find(event.unit);
        return `${unit ? unitName(unit) : "A Thornbush"} grows at ${tileName(event.at)}.`;
      }
      case "turn-end":
        return `${SIDE_NAMES[event.side]}'s turn ends.`;
      case "result":
        return describeResult(event.result);
    }
  });
}

/** What an aimed attack by `attacker` would do to one unit, for the panel and the board. */
export function describeForecast(
  attacker: UnitState,
  { chance, damage, heal }: Pick<Forecast, "chance" | "damage" | "heal">,
): string {
  const kind = UNITS[attacker.type].attack;
  if (kind === "heal") return heal > 0 ? `heals ${heal}` : "nothing to heal";
  if (kind === "focus") return damage > 0 ? `${damage} poison` : "takes the spell";
  return `${chance}% chance, ${damage} damage`;
}

/** Where a blockable attack comes from; a unit that faces no way is named. */
const APPROACHES: Record<Exclude<Approach, "around">, string> = {
  front: "Attacked from the front.",
  side: "Attacked from the side.",
  back: "Attacked from behind.",
};

const NO_BLOCKS: Record<NoBlock, string> = {
  "zero-block": "It can't block: its Block is 0.",
  behind: "Nothing blocks an attack from behind.",
  focusing: "It can't block while it is focusing.",
  paralyzed: "It can't block while it is paralyzed.",
  exhausted: "It can't block while it is exhausted.",
};

const BARRIER = "It is under a Barrier, so nothing but a focus spell touches it.";

const hitLine = (chance: number) => `Chance to hit: ${chance}%.`;

/** Rules 5.11 to 5.14 and 5.20, step by step: where the attack comes from and the block. */
function blockLines(guard: Guard, target: UnitState, chance: number): string[] {
  const { approach, noBlock, blocking, modifier, sum, half } = guard;
  // A unit with no Block, or one that faces no way and can't block, blocks from nowhere.
  const placed = noBlock !== "zero-block" && !(approach === "around" && noBlock);
  const from = !placed
    ? []
    : approach === "around"
      ? [`The ${UNIT_NAMES[target.type].name} blocks alike from every side.`]
      : [APPROACHES[approach]];
  if (noBlock) return [...from, NO_BLOCKS[noBlock], hitLine(chance)];
  return [
    ...from,
    modifier === 0
      ? `Block ${blocking}.`
      : `Block ${blocking}, modifier ${signed(modifier)}: ${figure(sum)}.`,
    ...(half === null ? [] : [`Halved from the side: ${figure(half)}.`]),
    ...((half ?? sum) === guard.chance ? [] : [`Held between 0 and 100: ${guard.chance}.`]),
    `Chance to block: ${guard.chance}%. ${hitLine(chance)}`,
  ];
}

/** Rules 5.22 and 7.13, step by step: Power and Armor with their bonuses, and the rounding. */
function harmLines(harm: Harm): string[] {
  const { power, powerBonus, totalPower, armor, armorBonus, totalArmor, exact, damage } = harm;
  return [
    powerBonus === 0
      ? `Power ${power}.`
      : `Power ${power}, bonus ${signed(powerBonus)}: ${totalPower}.`,
    armorBonus === 0
      ? `Armor ${armor}.`
      : `Armor ${armor}, bonus ${signed(armorBonus)}, held between 0 and 100: ${totalArmor}.`,
    ...(totalArmor > 0 ? [`${totalPower} × (100 − ${totalArmor}) ÷ 100 = ${exact}.`] : []),
    ...(exact === damage ? [] : [`Rounded to the nearest whole number, halves up: ${damage}.`]),
    `Damage if it hits: ${damage}.`,
  ];
}

/** The part of How to play that explains a `type`'s attack. */
export function explainedIn(type: UnitType): Part {
  const kind = UNITS[type].attack;
  if (kind === "blockable") return "blocking";
  if (kind === "focus") return "focus";
  return "damage";
}

/**
 * How the engine works out what an aimed attack by `attacker` would do to `target`, one sentence
 * per step, for the panel's "Why?". Every number is the forecast's own.
 */
export function explainForecast(
  attacker: UnitState,
  target: UnitState,
  { chance, damage, heal, barrier, guard, harm }: Forecast,
): string[] {
  const kind = UNITS[attacker.type].attack;
  if (kind === "focus") {
    const poison = `Poison: ${damage} damage now and ${damage} more at the end of every turn, either player's. Armor doesn't reduce it, and it never takes a unit below 1 hit point.`;
    return [
      "A focus spell always takes effect, even through a Barrier.",
      hitLine(chance),
      ...(damage > 0 ? [poison] : []),
    ];
  }
  if (barrier) return kind === "heal" ? [BARRIER] : [BARRIER, hitLine(chance)];
  if (kind === "heal") {
    const { name } = UNIT_NAMES[attacker.type];
    return [
      heal > 0
        ? `Heals the ${name}'s Power, ${UNITS[attacker.type].power}, but never past the unit's starting hit points: ${heal}.`
        : "It is at its starting hit points, so there is nothing to heal.",
    ];
  }
  return [
    ...(guard
      ? blockLines(guard, target, chance)
      : ["This attack can't be blocked.", hitLine(chance)]),
    ...(harm ? harmLines(harm) : []),
    ...(target.type === "shrub"
      ? ["A Thornbush has no hit points: any blow that lands destroys it."]
      : []),
  ];
}
