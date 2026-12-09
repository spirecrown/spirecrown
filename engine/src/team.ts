import { isTile } from "./board";
import { RuleError } from "./error";
import { freshNotes, passIdleTurn } from "./turn";
import type { GameState, Placement, Side, UnitState, UnitType } from "./types";
import { UNITS, dealsDamage, isMobile, newUnit, recoveryWait } from "./units";

/** Rule 2.1, where the Dragon Tyrant takes 2 places (rule 2.2). */
const PLACES = 10;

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

/** The numbers of the rules a formation breaks, in order; none if it is legal. */
export function validateTeam(formation: Placement[]): string[] {
  const count = (type: string) => formation.filter((unit) => unit.type === type).length;
  const tiles = new Set(formation.map(({ x, y }) => `${x},${y}`));
  const places = formation.length + count("dragon-tyrant");
  const broken: Record<string, boolean> = {
    "1.5": tiles.size < formation.length || formation.some(({ x, y }) => !isTile(x, y) || y > 4),
    "2.1": places > PLACES || formation.some(({ type }) => !(type in UNITS) || type === "shrub"),
    "2.3": !formation.some(({ type }) => type in UNITS && isMobile(type)),
    "2.5": Object.entries(LIMITS).some(([type, limit]) => count(type) > limit),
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
