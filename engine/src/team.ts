import { boardTiles } from "./board";
import { RuleError } from "./error";
import { freshNotes, passIdleTurn } from "./turn";
import type { GameState, Placement, Side, Tile, UnitState, UnitType } from "./types";
import { UNITS, dealsDamage, isMobile, newUnit, recoveryWait } from "./units";

/** Rule 2.1: the places a team has. */
export const TEAM_PLACES = 10;

/** Rule 2.5. */
const LIMITS: Partial<Record<UnitType, number>> = {
  knight: 3,
  scout: 1,
  "lightning-ward": 1,
  "stone-golem": 1,
  "dragon-tyrant": 1,
  furgon: 1,
  "golem-ambusher": 1,
};

/** Rule 2.7, as the north side places it. */
export const DEFAULT_TEAM: Placement[] = [
  { type: "cleric", x: 5, y: 0 },
  { type: "dark-magic-witch", x: 2, y: 1 },
  { type: "pyromancer", x: 3, y: 1 },
  { type: "pyromancer", x: 7, y: 1 },
  { type: "enchantress", x: 8, y: 1 },
  { type: "assassin", x: 1, y: 2 },
  { type: "knight", x: 4, y: 2 },
  { type: "knight", x: 5, y: 2 },
  { type: "knight", x: 6, y: 2 },
  { type: "scout", x: 9, y: 2 },
];

/** Rule 2.2: the places a unit of this type takes. */
export function placesFor(type: UnitType): number {
  return type === "dragon-tyrant" ? 2 : 1;
}

/** Rules 2.1 and 2.2: the places a formation takes. */
export function placesUsed(formation: Placement[]): number {
  return formation.reduce((sum, { type }) => sum + placesFor(type), 0);
}

/** Rule 2.5: the most of this type a team may field, or null when only the places cap it. */
export function unitLimit(type: UnitType): number | null {
  return LIMITS[type] ?? null;
}

/** Rule 1.5: the 49 tiles of rows 0 to 4 a formation stands on, row by row. */
export function formationTiles(): Tile[] {
  return boardTiles().filter(({ y }) => y <= 4);
}

/** Rule 2.1: one of the 19 unit types, which leaves out the Shrub and anything unknown. */
function fields(type: string): boolean {
  return type in UNITS && type !== "shrub";
}

function count(formation: Placement[], type: string): number {
  return formation.filter((unit) => unit.type === type).length;
}

/** The rule that adding one more `type` would break ("2.1" or "2.5"), or null if it fits. */
export function addBlocker(formation: Placement[], type: UnitType): string | null {
  const limit = unitLimit(type);
  if (limit !== null && count(formation, type) >= limit) return "2.5";
  if (!fields(type) || placesUsed(formation) + placesFor(type) > TEAM_PLACES) return "2.1";
  return null;
}

/** The numbers of the rules a formation breaks, in order; none if it is legal. */
export function validateTeam(formation: Placement[]): string[] {
  const tiles = new Set(formation.map(({ x, y }) => `${x},${y}`));
  const home = new Set(formationTiles().map(({ x, y }) => `${x},${y}`));
  const counts = new Map<UnitType, number>();
  for (const { type } of formation) counts.set(type, (counts.get(type) ?? 0) + 1);
  const broken: Record<string, boolean> = {
    "1.5": tiles.size < formation.length || [...tiles].some((tile) => !home.has(tile)),
    "2.1": placesUsed(formation) > TEAM_PLACES || formation.some(({ type }) => !fields(type)),
    "2.3": !formation.some(({ type }) => type in UNITS && isMobile(type)),
    "2.5": [...counts].some(([type, placed]) => placed > (unitLimit(type) ?? Infinity)),
  };
  return Object.keys(broken).filter((rule) => broken[rule]);
}

/**
 * Rules 1.5, 1.6, 3.12 and 3.13: the units of one side as they take the field. The south
 * formation is turned half a circle.
 */
function deploy(formation: Placement[], side: Side, second: boolean): UnitState[] {
  const north = side === "north";
  return formation.map(({ type, x, y }, index) => {
    const unit = newUnit(side, index + 1, type, north ? { x, y } : { x: 10 - x, y: 10 - y });
    const opening = dealsDamage(type) ? recoveryWait(type, true, false) : 0;
    return { ...unit, wait: Math.max(0, opening - (second ? 1 : 0)) };
  });
}

/** A new game, with the first turn passed by itself if rule 3.11 says so. */
export function createGame(setup: {
  north: Placement[];
  south: Placement[];
  first: Side;
}): GameState {
  const { north, south, first } = setup;
  for (const formation of [north, south]) {
    const [broken] = validateTeam(formation);
    if (broken) throw new RuleError(broken);
  }
  const state: GameState = {
    units: [
      ...deploy(north, "north", first !== "north"),
      ...deploy(south, "south", first !== "south"),
    ],
    toMove: first,
    turn: 1,
    acted: null,
    result: null,
    startingUnits: { north: north.length, south: south.length },
    nextNumber: { north: north.length + 1, south: south.length + 1 },
    passes: 0,
    quietTurns: 0,
    notes: freshNotes(),
  };
  passIdleTurn(state, []);
  return state;
}
