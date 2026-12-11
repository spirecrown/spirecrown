import { formationTiles } from "@spirecrown/engine";
import type { GameState, Placement, Side, Tile, UnitState, UnitType } from "@spirecrown/engine";
import { expect } from "vitest";
import { Match } from "../src/match";
import type { Store } from "../src/storage";
import { UNIT_NAMES } from "../src/names";

export { DEFAULT_TEAM } from "@spirecrown/engine";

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

/** The match in which North's knight is selected in Move mode and f6 is aimed by the confirm step. */
export function confirming() {
  const made = newMatch(KNIGHT, KNIGHT);
  made.match.activate({ x: 5, y: 4 });
  made.match.activate({ x: 5, y: 5 }, true);
  return made;
}

/** The tiles (or the placements on them) in a fixed order, so that two lists can be compared as sets. */
export function sorted<T extends Tile>(list: T[]): T[] {
  return [...list].sort((a, b) => a.y - b.y || a.x - b.x);
}

/** A formation of these types, one to a tile, taking the formation tiles in order. */
export function team(types: UnitType[]): Placement[] {
  const tiles = formationTiles();
  return types.map((type, index) => ({ type, ...(tiles[index] as Tile) }));
}

/** A storage that keeps what it is given, under whatever key the module chooses. */
export function memory() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

/** A store that reads from `base` and refuses every write, as a full or blocked browser store does. */
export function refusing(base: Pick<Store, "getItem"> = memory()): Store {
  return {
    getItem: base.getItem,
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };
}

/** A whole `localStorage` that keeps what it is given, for the length of a test. */
export function fakeStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: (index: number) => [...items.keys()][index] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, String(value)),
    removeItem: (key: string) => void items.delete(key),
    clear: () => items.clear(),
  };
}

/** A room id, and the time the online tests begin at, as `Date.now` counts it. */
export const ROOM = "k7m2q9xr4t";
export const START = 1_700_000_000_000;

export function unitOf(state: GameState, id: string): UnitState {
  const found = state.units.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no unit ${id}`);
  return found;
}

/** Where an element is drawn, read from its `transform="translate(L T)"`. */
export function placeOf(element: Element): { left: number; top: number } {
  const found = /^translate\((-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)\)$/.exec(
    element.getAttribute("transform") ?? "",
  );
  if (!found) throw new Error("the element is not placed by a translate");
  return { left: Number(found[1]), top: Number(found[2]) };
}

/** Expects the text to name units only by Spirecrown's names, never by the original game's. */
export function expectSpirecrownNames(text: string): void {
  const originals = [
    ...Object.keys(UNIT_NAMES).map((type) => type.replace(/-/g, " ")),
    ...["ward", "wards", "golem", "golems"],
  ];
  for (const original of originals) {
    expect(text, original).not.toMatch(new RegExp(`\\b${original}\\b`, "i"));
  }
  for (const { name } of Object.values(UNIT_NAMES)) {
    for (const [found] of text.matchAll(new RegExp(`\\b${name}`, "gi"))) {
      expect(found).toBe(name);
    }
  }
}
