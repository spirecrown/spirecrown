import { distance, neighbors, occupants, tilesWithin, unitAt } from "./board";
import { attackBarred, type Blow, bury, exposed, grow, land, reduce } from "./attacks";
import { armorOf } from "./effects";
import type { GameEvent, GameState, UnitState, UnitType } from "./types";
import { isMobile } from "./units";

/** Rule 9.2: the Desperation Attack's hit, which Armor does not reduce. */
const DESPERATION = 99;

/** Rule 9.8: the quake's Power at distance 1, 2, and 3. */
const QUAKE = [15, 10, 5];

interface Special {
  /** The rule whose conditions it needs. */
  rule: string;
  allowed: (state: GameState, unit: UnitState) => boolean;
  /** Makes the attack and returns the units it reached that it could affect. */
  perform: (state: GameState, unit: UnitState, events: GameEvent[]) => UnitState[];
}

function onlyOne(state: GameState, unit: UnitState): boolean {
  const kin = state.units.filter((each) => each.side === unit.side && each.type === unit.type);
  return kin.length === 1;
}

/** Lands the blows and takes off the board every unit that falls, `also` first. */
function smite(
  state: GameState,
  unit: UnitState,
  blows: Blow[],
  events: GameEvent[],
  also: string[] = [],
): UnitState[] {
  bury(state, [...also, ...land(state, unit, blows, events)], unit.side, events);
  return blows.map((blow) => blow.unit);
}

/** Rule 9.2. */
function desperation(state: GameState, unit: UnitState, events: GameEvent[]): UnitState[] {
  const blows = occupants(state, neighbors(unit))
    .filter((target) => exposed(state, target))
    .map((target) => ({ unit: target, damage: DESPERATION, blocked: false }));
  return smite(state, unit, blows, events, [unit.id]);
}

/** Rules 9.8 and 9.12. */
function quake(state: GameState, unit: UnitState, events: GameEvent[]): UnitState[] {
  const blows = occupants(state, tilesWithin(unit, 1, QUAKE.length))
    .filter((target) => target.type !== "poison-wisp" && exposed(state, target))
    .map((target) => {
      const power = QUAKE[distance(unit, target) - 1] ?? 0;
      return { unit: target, damage: reduce(power, armorOf(state, target)), blocked: false };
    });
  return smite(state, unit, blows, events);
}

/** Rule 9.16: Shrubs on every empty tile next to every enemy mobile unit; then exhaustion. */
function encage(state: GameState, furgon: UnitState, events: GameEvent[]): UnitState[] {
  const enemies = state.units.filter((unit) => unit.side !== furgon.side && isMobile(unit.type));
  for (const enemy of enemies) {
    for (const tile of neighbors(enemy)) {
      if (!unitAt(state, tile)) grow(state, furgon.side, tile, events);
    }
  }
  furgon.exhausted = true;
  return [];
}

const SPECIALS: Partial<Record<UnitType, Special>> = {
  assassin: {
    rule: "9.2",
    allowed: (state, unit) => unit.hp < 5 && onlyOne(state, unit),
    perform: desperation,
  },
  "mud-golem": { rule: "9.8", allowed: onlyOne, perform: quake },
  furgon: {
    rule: "9.16",
    allowed: (state, unit) =>
      unit.enraged &&
      onlyOne(state, unit) &&
      neighbors(unit).every((tile) => unitAt(state, tile)?.type === "shrub"),
    perform: encage,
  },
};

/** The rule a special attack breaks, or null if the unit can make it. */
export function specialRefusal(state: GameState, unit: UnitState): string | null {
  const special = SPECIALS[unit.type];
  if (!special) return "3.9";
  const barred = attackBarred(state, unit);
  if (barred) return barred;
  return special.allowed(state, unit) ? null : special.rule;
}

/** Makes the unit's special attack, which must be legal, and returns the units it reached. */
export function special(state: GameState, unit: UnitState, events: GameEvent[]): UnitState[] {
  events.push({ type: "attack", unit: unit.id, target: null, special: true });
  return SPECIALS[unit.type]?.perform(state, unit, events) ?? [];
}
