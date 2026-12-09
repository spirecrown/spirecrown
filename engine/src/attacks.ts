import {
  DIRECTIONS,
  facingToward,
  findUnit,
  headings,
  neighbors,
  occupants,
  ray,
  sameTile,
  sightLine,
  tilesWithin,
  unitAt,
} from "./board";
import {
  armorOf,
  attackPower,
  canBlock,
  endFocus,
  heldBy,
  POISON,
  release,
  sicken,
} from "./effects";
import type {
  Direction,
  FocusKind,
  GameEvent,
  GameState,
  Roll,
  Side,
  Tile,
  UnitState,
} from "./types";
import { ATTACKS, isMobile, newUnit, UNITS } from "./units";

const OPPOSITE: Record<Direction, Direction> = { N: "S", E: "W", S: "N", W: "E" };

/** Where a blockable attack comes from, as the target sees it. Wards see every way alike. */
type Approach = "front" | "side" | "back" | "around";

/** One unit's share of an attack, worked out before any of it is applied (rule 5.10). */
export interface Blow {
  unit: UnitState;
  damage: number;
  blocked: boolean;
  /** Present for blockable attacks, which move the blocking modifier (rule 5.18). */
  approach?: Approach;
}

/** Rule 5.1: the tiles the unit's ordinary attack can be aimed at. */
export function attackableTiles(state: GameState, id: string): Tile[] {
  const unit = findUnit(state, id);
  const aim = ATTACKS[unit.type]?.aim ?? "self";
  if (aim === "self") return [];
  if (aim === "line") return neighbors(unit);
  return tilesWithin(unit, aim.least, aim.most);
}

/** Section 9's attacks table: the tiles an attack aimed at `aimed` covers, nearest first. */
function areaTiles(state: GameState, attacker: UnitState, aimed: Tile): Tile[] {
  const area = ATTACKS[attacker.type]?.area;
  switch (area?.shape) {
    case "tile":
      return [aimed];
    case "cross":
      return [aimed, ...neighbors(aimed)];
    case "around":
      return tilesWithin(attacker, 1, area.reach);
    case "star":
      return DIRECTIONS.flatMap((way) => ray(attacker, way, area.reach));
    case "line":
      return headings(attacker, aimed).flatMap((way) => ray(attacker, way, area.length));
    case "sight":
      return sightLine(attacker, aimed);
    case "team":
      return state.units
        .filter((unit) => unit.side === attacker.side)
        .map(({ x, y }) => ({ x, y }));
    default:
      return [];
  }
}

/** The units an attack aimed at `aimed` reaches, nearest first. */
function reached(state: GameState, attacker: UnitState, aimed: Tile): UnitState[] {
  const units = occupants(state, areaTiles(state, attacker, aimed));
  return ATTACKS[attacker.type]?.firstOnly ? units.slice(0, 1) : units;
}

/** Whether the unit's attack has no choice of target: it is aimed at the unit's own tile. */
export function aimsAtSelf(state: GameState, id: string): boolean {
  return ATTACKS[findUnit(state, id).type]?.aim === "self";
}

/** The tiles an attack by unit `id` aimed at `aimed` covers, nearest first. */
export function attackArea(state: GameState, id: string, aimed: Tile): Tile[] {
  return areaTiles(state, findUnit(state, id), aimed);
}

/** What an attack would do to one unit it reaches, if it takes effect (rule 5.21). */
export interface Forecast {
  unit: string;
  chance: number;
  damage: number;
  heal: number;
}

/**
 * Rule 5.21 for every unit an attack by unit `id` aimed at `aimed` would touch, nearest first.
 * Shrubs are left out of heals and focus spells, which ignore them (rule 9.14), and a Summon
 * touches no unit at all (rule 9.13).
 */
export function forecast(state: GameState, id: string, aimed: Tile): Forecast[] {
  const attacker = findUnit(state, id);
  const { attack } = UNITS[attacker.type];
  if (attack === "summon" || attack === "none") return [];
  const touched = attack === "heal" || attack === "focus";
  return reached(state, attacker, aimed)
    .filter((unit) => !(touched && unit.type === "shrub"))
    .map((unit) => ({
      unit: unit.id,
      chance: hitChance(state, id, unit.id),
      damage: damage(state, id, unit.id),
      heal: attack === "heal" ? healAmount(state, attacker, unit) : 0,
    }));
}

/** Rules 5.12 and 5.13. */
function approach(from: Tile, target: UnitState): Approach {
  if (target.facing === null) return "around";
  const ways = headings(from, target);
  if (ways.includes(target.facing)) return "back";
  if (ways.length === 2 || ways[0] === OPPOSITE[target.facing]) return "front";
  return "side";
}

/** Rules 5.11, 5.14 and 5.20: the chance in 100 that the target blocks a blockable attack. */
function blockChance(state: GameState, from: Tile, target: UnitState): number {
  const way = approach(from, target);
  if (!canBlock(state, target) || way === "back") return 0;
  const front = Math.floor(UNITS[target.type].blocking + target.blockModifier);
  const chance = way === "side" ? Math.floor(front / 2) : front;
  return Math.min(100, Math.max(0, chance));
}

/** Rule 5.18, with rule 5.20 for the wards. */
function modifierChange(blocking: number, way: Approach, blocked: boolean): number {
  if (blocked) return way === "side" ? blocking - 200 : blocking - 100;
  return way === "front" || way === "side" ? blocking : 0;
}

/** Rule 5.22: Power less the share Armor stops, halves rounded up. */
export function reduce(power: number, armor: number): number {
  return Math.round((power * (100 - armor)) / 100);
}

/** Rules 5.8, 5.9 and 7.8: a unit under a Barrier is untouched by all but focus spells. */
export function exposed(state: GameState, unit: UnitState): boolean {
  return !heldBy(state, unit.id, "barrier");
}

/** Rule 5.21: the chance in 100 that the attacker's ordinary attack takes effect on the target. */
export function hitChance(state: GameState, attackerId: string, targetId: string): number {
  const attacker = findUnit(state, attackerId);
  const target = findUnit(state, targetId);
  const { attack } = UNITS[attacker.type];
  if (attack === "focus") return 100;
  if (!exposed(state, target)) return 0;
  return attack === "blockable" ? 100 - blockChance(state, attacker, target) : 100;
}

/** Rule 5.21: the damage the attacker's ordinary attack does to the target if it hits. */
export function damage(state: GameState, attackerId: string, targetId: string): number {
  const attacker = findUnit(state, attackerId);
  const { attack } = UNITS[attacker.type];
  if (attack === "blockable" || attack === "unblockable") {
    return reduce(attackPower(state, attacker), armorOf(state, findUnit(state, targetId)));
  }
  return ATTACKS[attacker.type]?.focus === "poison" ? POISON : 0;
}

/** Rules 5.14 to 5.16: each target's block is drawn, nearest first, before anything is applied. */
function strike(state: GameState, attacker: UnitState, targets: UnitState[], draw: Roll): Blow[] {
  const blockable = UNITS[attacker.type].attack === "blockable";
  const power = attackPower(state, attacker);
  return targets
    .filter((target) => exposed(state, target))
    .map((unit) => {
      const hit = { unit, damage: reduce(power, armorOf(state, unit)), blocked: false };
      if (!blockable) return hit;
      const chance = blockChance(state, attacker, unit);
      const blocked = chance >= 100 || (chance > 0 && draw() < chance);
      const blow = { ...hit, damage: blocked ? 0 : hit.damage, blocked };
      // Rule 5.18: a unit that cannot block keeps its modifier.
      return canBlock(state, unit) ? { ...blow, approach: approach(attacker, unit) } : blow;
    });
}

/**
 * Applies the blows of one attack and returns the ids of the units it destroys. A Shrub falls to
 * any blow (rule 9.14); a damaged caster loses its focus (rule 7.4).
 */
export function land(
  state: GameState,
  attacker: UnitState,
  blows: Blow[],
  events: GameEvent[],
): string[] {
  const fallen: string[] = [];
  const stuns = ATTACKS[attacker.type]?.stuns ?? false;
  for (const { unit, damage: amount, blocked, approach: way } of blows) {
    if (way) unit.blockModifier += modifierChange(UNITS[unit.type].blocking, way, blocked);
    if (unit.type === "shrub") {
      fallen.push(unit.id);
    } else if (blocked) {
      events.push({ type: "block", unit: unit.id });
      if (unit.facing) unit.facing = facingToward(unit, attacker, unit.facing);
    } else {
      unit.hp -= amount;
      events.push({ type: "hit", unit: unit.id, damage: amount });
      if (unit.hp <= 0) {
        fallen.push(unit.id);
      } else {
        if (amount > 0) endFocus(state, unit, events);
        if (stuns) stun(state, unit, events);
      }
    }
  }
  return fallen;
}

/**
 * Rules 6.4 and 6.5: a stun adds to the wait. A unit that had none when its own turn began does
 * not count the new wait down at that turn's end.
 */
function stun(state: GameState, unit: UnitState, events: GameEvent[]): void {
  if (unit.side === state.toMove && unit.wait === 0) state.notes.stunned.push(unit.id);
  unit.wait += 1;
  events.push({ type: "stun", unit: unit.id });
}

/**
 * Takes destroyed units off the board and ends every focus on them or of them (rules 5.23 and
 * 5.26). When an enemy attack costs a team a mobile unit, its Furgon is enraged (rule 9.15).
 */
export function bury(state: GameState, fallen: string[], by: Side, events: GameEvent[]): void {
  const lost = state.units.filter((unit) => fallen.includes(unit.id));
  state.units = state.units.filter((unit) => !fallen.includes(unit.id));
  for (const unit of lost) {
    events.push({ type: "destroyed", unit: unit.id });
    release(state, unit.id, ["paralyze", "poison", "barrier", "armor"], events);
    endFocus(state, unit, events);
  }
  for (const furgon of state.units.filter((unit) => unit.type === "furgon")) {
    const bereaved = lost.some(
      (unit) => unit.side === furgon.side && unit.side !== by && isMobile(unit.type),
    );
    if (bereaved) {
      furgon.wait = 0;
      furgon.exhausted = false;
      furgon.enraged = true;
    }
  }
}

/** Rule 9.13: a Shrub of the side grows on the tile and takes the side's next number. */
export function grow(state: GameState, side: Side, tile: Tile, events: GameEvent[]): void {
  const shrub = newUnit(side, state.nextNumber[side], "shrub", tile);
  state.nextNumber[side] += 1;
  state.units.push(shrub);
  events.push({ type: "summon", unit: shrub.id, at: { x: tile.x, y: tile.y } });
}

/** Rules 9.3 and 5.25: what the Cleric's heal restores to one unit of its team. */
function healAmount(state: GameState, cleric: UnitState, unit: UnitState): number {
  if (unit.type === "shrub" || !exposed(state, unit)) return 0;
  return Math.min(attackPower(state, cleric), UNITS[unit.type].hp - unit.hp);
}

/** Rules 9.3 and 5.25: 12 to every hurt unit of the team not under a Barrier. */
function heal(state: GameState, cleric: UnitState, team: UnitState[], events: GameEvent[]): void {
  for (const unit of team) {
    const amount = healAmount(state, cleric, unit);
    if (amount > 0) {
      unit.hp += amount;
      events.push({ type: "heal", unit: unit.id, amount });
    }
  }
}

/**
 * Rules 7.2 to 7.5 and 9.14: the caster begins to focus on every unit reached, Shrubs aside. A
 * spell that catches no unit starts no focus. Paralysis and poison end a target's own focus.
 */
function cast(
  state: GameState,
  caster: UnitState,
  kind: FocusKind,
  reach: UnitState[],
  events: GameEvent[],
): UnitState[] {
  const targets = reach.filter((unit) => unit.type !== "shrub");
  if (targets.length > 0) caster.focus = { kind, targets: targets.map((unit) => unit.id) };
  for (const target of targets) {
    events.push({ type: "effect", kind, unit: target.id, on: true });
    if (kind === "poison") sicken(target, 1, events);
    if (kind === "paralyze" || kind === "poison") endFocus(state, target, events);
  }
  return targets;
}

/** Rule 9.13: the empty tiles of the area, where a Summon grows Shrubs. */
function clearings(state: GameState, unit: UnitState, aimed: Tile): Tile[] {
  return areaTiles(state, unit, aimed).filter((tile) => !unitAt(state, tile));
}

/** Rules 3.3, 7.10 and 7.12: the rule that keeps the unit from attacking at all this turn, or null. */
export function attackBarred(state: GameState, unit: UnitState): string | null {
  if (state.acted?.attacked) return "3.3";
  if (heldBy(state, unit.id, "poison")) return "7.10";
  if (state.notes.leftPoison) return "7.12";
  return null;
}

/** The rule an ordinary attack breaks, or null if the unit can make it. */
export function attackRefusal(state: GameState, unit: UnitState, target: Tile): string | null {
  const aim = ATTACKS[unit.type]?.aim;
  const barred = attackBarred(state, unit);
  if (barred) return barred;
  if (aim !== "self" && !attackableTiles(state, unit.id).some((tile) => sameTile(tile, target))) {
    return "5.1";
  }
  const summons = UNITS[unit.type].attack === "summon";
  if (summons && clearings(state, unit, target).length === 0) return "9.13";
  return null;
}

/**
 * Makes the unit's ordinary attack, which must be legal, and returns the units it reached that
 * it could affect. An attack with no choice of target is aimed at the unit's own tile.
 */
export function attack(
  state: GameState,
  unit: UnitState,
  target: Tile,
  draw: Roll,
  events: GameEvent[],
): UnitState[] {
  const shape = ATTACKS[unit.type];
  const aimed = shape?.aim === "self" ? null : { x: target.x, y: target.y };
  events.push({ type: "attack", unit: unit.id, target: aimed, special: false });
  if (aimed && unit.facing) unit.facing = facingToward(unit, aimed, unit.facing);

  const reach = reached(state, unit, aimed ?? unit);
  const { attack: kind } = UNITS[unit.type];
  if (kind === "heal") {
    heal(state, unit, reach, events);
    return [];
  }
  if (kind === "summon") {
    for (const tile of clearings(state, unit, aimed ?? unit)) grow(state, unit.side, tile, events);
    return [];
  }
  if (shape?.focus) return cast(state, unit, shape.focus, reach, events);

  const blows = strike(state, unit, reach, draw);
  bury(state, land(state, unit, blows, events), unit.side, events);
  // Rule 5.20: a ward that blocks a blockable attack cannot have been hurt by it.
  const shrugged = ({ unit: hit, blocked }: Blow) => blocked && hit.facing === null;
  return blows.filter((blow) => !shrugged(blow)).map((blow) => blow.unit);
}
