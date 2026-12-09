import type { GameState, Placement, Side, Tile, UnitState } from "@spirecrown/engine";
import { Match } from "../src/match";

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

/** A block draw of 99 is above every chance the tests meet, so every blockable attack hits (rule 5.15). */
export const HITS = () => 99;

/** A block draw of 0 is below every chance above 0, so a blockable attack that can be blocked is. */
export const BLOCKS = () => 0;

/**
 * A match on a clock the test winds by hand, in milliseconds as `Date.now` counts them. The sides
 * in `humans` are played at the screen; with none given, both are.
 */
export function newMatch(
  north: Placement[],
  south: Placement[],
  first: Side = "north",
  roll = HITS,
  humans?: Side[],
) {
  const clock = { ms: 1_000_000 };
  const match = new Match({
    north,
    south,
    first,
    roll,
    now: () => clock.ms,
    ...(humans ? { humans } : {}),
  });
  return { match, clock, wind: (seconds: number) => (clock.ms += seconds * 1000) };
}

/** One knight a side, with the two knights facing each other across tiles (5, 5) and (5, 6) once north steps up. */
export const KNIGHT: Placement[] = [{ type: "knight", x: 5, y: 4 }];

/** The match in which north's pyromancer has aimed at south's two knights (tile (5, 6), area a cross). */
export function aimedVolley() {
  const made = newMatch(
    [{ type: "pyromancer", x: 5, y: 4 }],
    [
      { type: "knight", x: 5, y: 4 },
      { type: "knight", x: 4, y: 4 },
    ],
    "south",
  );
  made.match.endTurn();
  made.match.activate({ x: 5, y: 4 });
  made.match.setMode("attack");
  made.match.activate({ x: 5, y: 6 });
  return made;
}

/** The tiles in a fixed order, so that two lists can be compared as sets. */
export function sorted(list: Tile[]): Tile[] {
  return [...list].sort((a, b) => a.y - b.y || a.x - b.x);
}

export function unitOf(state: GameState, id: string): UnitState {
  const found = state.units.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no unit ${id}`);
  return found;
}
