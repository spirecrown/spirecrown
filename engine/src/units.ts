import type { AttackKind, FocusKind, Side, Tile, UnitState, UnitStats, UnitType } from "./types";

function stats(
  hp: number,
  power: number,
  armor: number,
  blocking: number,
  recovery: number,
  movement: number,
  attack: AttackKind,
  teleports = false,
): UnitStats {
  return { hp, power, armor, blocking, recovery, movement, teleports, attack };
}

/** Section 9's stats table, column by column. */
export const UNITS: Record<UnitType, UnitStats> = {
  knight: stats(50, 22, 25, 80, 1, 3, "blockable"),
  scout: stats(40, 18, 8, 60, 2, 4, "blockable"),
  assassin: stats(35, 18, 12, 70, 1, 4, "blockable"),
  cleric: stats(24, 12, 0, 0, 5, 3, "heal"),
  pyromancer: stats(30, 15, 0, 33, 3, 3, "unblockable"),
  enchantress: stats(35, 0, 0, 0, 3, 3, "focus"),
  "dragonspeaker-mage": stats(30, 15, 0, 33, 3, 3, "unblockable"),
  "dark-magic-witch": stats(28, 24, 0, 20, 3, 3, "unblockable"),
  "lightning-ward": stats(56, 30, 18, 100, 4, 0, "unblockable"),
  "barrier-ward": stats(32, 0, 0, 100, 2, 0, "focus"),
  "mud-golem": stats(60, 20, 0, 0, 2, 5, "blockable", true),
  "golem-ambusher": stats(60, 20, 0, 0, 3, 2, "blockable"),
  "frost-golem": stats(60, 0, 0, 0, 2, 2, "focus"),
  "stone-golem": stats(60, 0, 30, 0, 4, 2, "focus"),
  "dragon-tyrant": stats(68, 28, 16, 40, 3, 4, "unblockable", true),
  berserker: stats(42, 22, 0, 25, 1, 3, "blockable"),
  "beast-rider": stats(38, 19, 15, 45, 1, 4, "blockable"),
  "poison-wisp": stats(30, 4, 0, 0, 2, 6, "focus", true),
  furgon: stats(48, 0, 0, 50, 1, 3, "summon"),
  shrub: stats(0, 0, 0, 0, 0, 0, "none"),
};

/** The tiles an attack reaches, worked out from the attacker's tile and the tile it aims at. */
export type Area =
  /** The tile aimed at. */
  | { shape: "tile" }
  /** The tile aimed at and its 4 neighbors. */
  | { shape: "cross" }
  /** Every tile within `reach` of the attacker, its own excluded. */
  | { shape: "around"; reach: number }
  /** All 4 straight lines from the attacker at once, `reach` tiles each. */
  | { shape: "star"; reach: number }
  /** `length` tiles of the straight line toward the tile aimed at. */
  | { shape: "line"; length: number }
  /** The tiles the line of sight to the tile aimed at crosses (rule 5.5). */
  | { shape: "sight" }
  /** Every unit of the attacker's own team, wherever it stands. */
  | { shape: "team" };

/** How a unit's ordinary attack is aimed and what it reaches (section 9's attacks table). */
export interface Attack {
  /**
   * The distances from the attacker it may aim at; "line" for the tile next to it in one of the
   * 4 directions; "self" when it has no choice of target and the tile given is ignored.
   */
  aim: { least: number; most: number } | "line" | "self";
  area: Area;
  /** Rule 5.4: only the first unit in the area is reached. */
  firstOnly?: boolean;
  /** The effect a focus spell holds its targets under. */
  focus?: FocusKind;
  /** Rule 9.11: a hit adds 1 turn to the target's wait. */
  stuns?: boolean;
}

const within = (least: number, most: number) => ({ least, most });
const tile: Area = { shape: "tile" };
const cross: Area = { shape: "cross" };
const fire: Attack = { aim: within(0, 3), area: cross };

export const ATTACKS: Record<UnitType, Attack | null> = {
  knight: { aim: within(1, 1), area: tile },
  scout: { aim: within(1, 6), area: { shape: "sight" }, firstOnly: true },
  assassin: { aim: "self", area: { shape: "around", reach: 1 } },
  cleric: { aim: "self", area: { shape: "team" } },
  pyromancer: fire,
  enchantress: { aim: "self", area: { shape: "around", reach: 2 }, focus: "paralyze" },
  "dragonspeaker-mage": fire,
  "dark-magic-witch": { aim: "line", area: { shape: "line", length: 4 } },
  "lightning-ward": { aim: within(0, 3), area: tile },
  "barrier-ward": { aim: within(0, 6), area: tile, focus: "barrier" },
  "mud-golem": { aim: within(1, 1), area: tile },
  "golem-ambusher": { aim: within(4, 5), area: tile },
  "frost-golem": { aim: within(1, 4), area: tile, focus: "paralyze" },
  "stone-golem": { aim: within(0, 1), area: cross, focus: "armor" },
  "dragon-tyrant": { aim: "line", area: { shape: "line", length: 3 }, firstOnly: true },
  berserker: { aim: within(1, 1), area: tile, stuns: true },
  "beast-rider": { aim: "line", area: { shape: "line", length: 2 } },
  "poison-wisp": { aim: "self", area: { shape: "star", reach: 2 }, focus: "poison" },
  furgon: { aim: within(0, 2), area: cross },
  shrub: null,
};

/** Rule 4.4: units that never step aside. */
export const HOLDS_GROUND: ReadonlySet<UnitType> = new Set<UnitType>([
  "beast-rider",
  "berserker",
  "dragon-tyrant",
  "lightning-ward",
  "barrier-ward",
  "shrub",
]);

export function isMobile(type: UnitType): boolean {
  return UNITS[type].movement > 0;
}

/** Rule 3.12: whether the unit can deal damage, poison included. */
export function dealsDamage(type: UnitType): boolean {
  const { power, attack } = UNITS[type];
  return power > 0 && attack !== "heal";
}

/** Rules 6.2 and 6.3: the wait a unit takes after its turn. Immobile units have no movement half. */
export function recoveryWait(type: UnitType, moved: boolean, attacked: boolean): number {
  const { recovery } = UNITS[type];
  if (!isMobile(type)) return attacked ? recovery : 0;
  if (moved && attacked) return recovery;
  if (moved) return Math.floor(recovery / 2);
  if (attacked) return Math.ceil(recovery / 2);
  return 0;
}

/**
 * A unit as it takes the field, with the id "n" or "s" and its number: full Hit Points, facing
 * the other side (rule 1.6), and nothing else on it.
 */
export function newUnit(side: Side, number: number, type: UnitType, tile: Tile): UnitState {
  return {
    id: `${side.charAt(0)}${number}`,
    type,
    side,
    x: tile.x,
    y: tile.y,
    facing: isMobile(type) ? (side === "north" ? "S" : "N") : null,
    hp: UNITS[type].hp,
    wait: 0,
    blockModifier: 0,
    focus: null,
    enraged: false,
    exhausted: false,
  };
}
