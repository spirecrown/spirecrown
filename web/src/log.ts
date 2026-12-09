import { UNITS } from "@spirecrown/engine";
import type {
  Forecast,
  FocusKind,
  GameEvent,
  GameState,
  Result,
  Side,
  UnitState,
} from "@spirecrown/engine";
import { SIDE_NAMES, SPECIAL_NAMES, unitName } from "./names";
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

function other(side: Side): Side {
  return side === "north" ? "south" : "north";
}

function describeResult(result: Result): string {
  if (result.kind === "draw") return DRAWS[result.by];
  const winner = SIDE_NAMES[result.winner];
  const loser = SIDE_NAMES[other(result.winner)];
  return result.by === "surrender"
    ? `${winner} wins: ${loser} surrendered.`
    : `${winner} wins: every ${loser} unit that could move is destroyed or paralyzed.`;
}

/** Said when a turn's time runs out (rule 3.17). */
export function describeTimeout(side: Side): string {
  return `${SIDE_NAMES[side]} ran out of time (rule 3.17).`;
}

/** One sentence per event; `before` and `after` are the states around the command. */
export function describeEvents(events: GameEvent[], before: GameState, after: GameState): string[] {
  const find = (id: string): UnitState | undefined =>
    after.units.find((unit) => unit.id === id) ?? before.units.find((unit) => unit.id === id);
  const who = (id: string): string => {
    const unit = find(id);
    return unit ? `${unitName(unit)} at ${tileName(unit)}` : "A unit";
  };

  return events.map((event) => {
    switch (event.type) {
      case "move": {
        const unit = before.units.find((each) => each.id === event.unit);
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
export function describeForecast(attacker: UnitState, { chance, damage, heal }: Forecast): string {
  const kind = UNITS[attacker.type].attack;
  if (kind === "heal") return heal > 0 ? `heals ${heal}` : "nothing to heal";
  if (kind === "focus") return damage > 0 ? `${damage} poison` : "takes the spell";
  return `${chance}% chance, ${damage} damage`;
}
