import { findUnit } from "./board";
import type { Effects, FocusKind, GameEvent, GameState, UnitState, UnitType } from "./types";
import { HOLDS_GROUND, UNITS } from "./units";

/** Rule 9.9. */
const ARMOR_BONUS = 30;

/** Rule 9.10: what the Dragon gives each caster. */
const DRAGONSPEAK = 12;

const DRAGONSPEAK_CASTERS: UnitType[] = ["pyromancer", "dragonspeaker-mage"];

/** Rule 7.11: the Poison Wisp's Power is its poison. */
export const POISON = UNITS["poison-wisp"].power;

/** How many foci of this kind hold the unit (rule 7.1). */
export function holders(state: GameState, id: string, kind: FocusKind): number {
  return state.units.filter(
    (caster) => caster.focus?.kind === kind && caster.focus.targets.includes(id),
  ).length;
}

export function heldBy(state: GameState, id: string, kind: FocusKind): boolean {
  return holders(state, id, kind) > 0;
}

/**
 * Rule 9.10: while a team has a Dragonspeaker Mage and a Dragon Tyrant, the Dragon gives 12
 * Power to each caster, or shares its 28 evenly when 12 each would take more.
 */
function powerBonus(state: GameState, unit: UnitState): number {
  const team = state.units.filter((each) => each.side === unit.side);
  const speaks =
    team.some((each) => each.type === "dragonspeaker-mage") &&
    team.some((each) => each.type === "dragon-tyrant");
  if (!speaks) return 0;

  const casters = team.filter((each) => DRAGONSPEAK_CASTERS.includes(each.type)).length;
  const dragon = UNITS["dragon-tyrant"].power;
  if (DRAGONSPEAK_CASTERS.includes(unit.type)) {
    return Math.min(DRAGONSPEAK, Math.round(dragon / casters));
  }
  if (unit.type === "dragon-tyrant") return -Math.min(dragon, DRAGONSPEAK * casters);
  return 0;
}

export function effects(state: GameState, id: string): Effects {
  const unit = findUnit(state, id);
  return {
    paralyzed: heldBy(state, id, "paralyze"),
    poisoned: heldBy(state, id, "poison"),
    barriered: heldBy(state, id, "barrier"),
    focusing: unit.focus !== null,
    armorBonus: ARMOR_BONUS * holders(state, id, "armor"),
    powerBonus: powerBonus(state, unit),
  };
}

/** Rules 5.22 and 7.13: Power with its bonus, not below 0. */
export function attackPower(state: GameState, unit: UnitState): number {
  return Math.max(0, UNITS[unit.type].power + powerBonus(state, unit));
}

/** Rules 5.22 and 7.13: Armor with its bonus, held between 0 and 100. */
export function armorOf(state: GameState, unit: UnitState): number {
  const armor = UNITS[unit.type].armor + ARMOR_BONUS * holders(state, unit.id, "armor");
  return Math.min(100, Math.max(0, armor));
}

/** Rule 3.7. */
export function isReady(state: GameState, unit: UnitState): boolean {
  return unit.type !== "shrub" && unit.wait === 0 && !heldBy(state, unit.id, "paralyze");
}

/** Rules 5.11 and 9.16. */
export function canBlock(state: GameState, unit: UnitState): boolean {
  const free = unit.focus === null && !unit.exhausted && !heldBy(state, unit.id, "paralyze");
  return UNITS[unit.type].blocking > 0 && free;
}

/** Rules 4.3 to 4.5. */
export function canStepAside(state: GameState, unit: UnitState): boolean {
  const stuck: FocusKind[] = ["barrier", "paralyze", "poison"];
  return (
    !HOLDS_GROUND.has(unit.type) &&
    unit.focus === null &&
    !unit.exhausted &&
    !stuck.some((kind) => heldBy(state, unit.id, kind))
  );
}

/** Tells of an effect leaving a unit, unless another caster still holds it there (rule 7.6). */
function announceRelease(state: GameState, id: string, kind: FocusKind, events: GameEvent[]): void {
  const present = state.units.some((unit) => unit.id === id);
  if (present && !heldBy(state, id, kind))
    events.push({ type: "effect", kind, unit: id, on: false });
}

/** Rules 7.4 and 7.6: the caster's focus ends, and its effect leaves every unit it held. */
export function endFocus(state: GameState, caster: UnitState, events: GameEvent[]): void {
  const { focus } = caster;
  if (focus) {
    caster.focus = null;
    for (const target of focus.targets) announceRelease(state, target, focus.kind, events);
  }
}

/** Takes the unit out of every focus of these kinds; a focus left with no target ends (rule 7.4). */
export function release(
  state: GameState,
  id: string,
  kinds: FocusKind[],
  events: GameEvent[],
): void {
  for (const caster of state.units) {
    const { focus } = caster;
    if (focus && kinds.includes(focus.kind) && focus.targets.includes(id)) {
      focus.targets = focus.targets.filter((target) => target !== id);
      if (focus.targets.length === 0) caster.focus = null;
      announceRelease(state, id, focus.kind, events);
    }
  }
}

/** Rule 7.11: 4 damage for each poison, which Armor does not reduce and which cannot take a unit below 1. */
export function sicken(unit: UnitState, doses: number, events: GameEvent[]): void {
  const damage = Math.min(POISON * doses, unit.hp - 1);
  if (damage > 0) {
    unit.hp -= damage;
    events.push({ type: "hit", unit: unit.id, damage });
  }
}
