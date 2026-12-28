import { apply, createGame, formationTiles, unitIn, UNITS } from "@spirecrown/engine";
import type {
  Applied,
  Command,
  GameState,
  Placement,
  Side,
  Tile,
  UnitState,
  UnitType,
} from "@spirecrown/engine";
import type { RatingChange } from "@spirecrown/protocol";
import { expect } from "vitest";
import type { KeptGame, Shelf } from "../src/game-store";
import { Match } from "../src/match";
import type { Store } from "../src/storage";
import type { Setup } from "@spirecrown/protocol";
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
  return clocked(
    (now) => new Match({ north, south, first, roll, now, ...(humans ? { humans } : {}) }),
  );
}

/** A match made with a test clock, which `wind` moves on, in seconds. */
function clocked(make: (now: () => number) => Match) {
  const clock = { ms: 1_000_000 };
  const match = make(() => clock.ms);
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
    removeItem: (key: string) => void items.delete(key),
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

/** The match's teams and who moved first, for a match the tests know was set up from them. */
export function setupOf(match: Match): Setup {
  if (!match.setup) throw new Error("the match started from a given state");
  return match.setup;
}

/**
 * A shelf of kept games that lasts as long as a test: the store's own interface, with a map in
 * place of IndexedDB. A game is copied on its way in and on its way out, as a database copies it.
 */
export function memoryShelf(games: KeptGame[] = []): Shelf {
  const kept = new Map(games.map((game) => [game.id, structuredClone(game)]));
  return {
    put: async (game) => void kept.set(game.id, structuredClone(game)),
    all: async () => structuredClone([...kept.values()].sort((a, b) => b.endedAt - a.endedAt)),
    get: async (id) => structuredClone(kept.get(id) ?? null),
    remove: async (id) => void kept.delete(id),
  };
}

/** A room id, and the time the online tests begin at, as `Date.now` counts it. */
export const ROOM = "k7m2q9xr4t";
/** A tournament's id, as the Weekly Arena of the tournaments plan has it in the tests. */
export const TOURNAMENT = "k7m2q9xr";
export const START = 1_700_000_000_000;

/**
 * Each side's rating change in a rated game that keltz, North, won from mira, in the ratings
 * plan's numbers: "1500? to 1742?, up 242" and "1540? to 1300?, down 240".
 */
export const CHANGES: Record<Side, RatingChange> = {
  north: {
    before: { rating: 1500, provisional: true },
    after: { rating: 1742, provisional: true },
  },
  south: {
    before: { rating: 1540, provisional: true },
    after: { rating: 1300, provisional: true },
  },
};

export function unitOf(state: GameState, id: string): UnitState {
  const found = unitIn(state, id);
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

/** A unit of an arena: its type, the tile it stands on in real board coordinates, and any fields to set. */
export type Piece = [UnitType, number, number, Partial<UnitState>?];

/**
 * A position with every unit on the tile given, as fresh as the engine makes it, and no waits:
 * north's pieces are n1, n2, ... in order, and south's s1, s2, .... It is built from a legal game
 * rather than played into, so it may hold more of a type than a team may field.
 */
export function arena(north: Piece[], south: Piece[], first: Side = "north"): GameState {
  const state = createGame({ north: KNIGHT, south: KNIGHT, first });
  const units = (side: Side, pieces: Piece[]) =>
    pieces.map(([type, x, y, more], index): UnitState => ({
      id: `${side[0]}${index + 1}`,
      type,
      side,
      x,
      y,
      facing: UNITS[type].movement > 0 ? (side === "north" ? "S" : "N") : null,
      hp: UNITS[type].hp,
      wait: 0,
      blockModifier: 0,
      focus: null,
      enraged: false,
      exhausted: false,
      ...more,
    }));
  return {
    ...state,
    units: [...units("north", north), ...units("south", south)],
    startingUnits: { north: north.length, south: south.length },
    nextNumber: { north: north.length + 1, south: south.length + 1 },
  };
}

/** The commands applied in turn with `roll`, each as the engine gives it back. */
export function played(state: GameState, commands: Command[], roll = HITS): Applied[] {
  const done: Applied[] = [];
  for (const command of commands) done.push(apply(done.at(-1)?.state ?? state, command, roll));
  return done;
}

/** A match at this position, both sides played at the screen. */
export function matchAt(state: GameState, roll = HITS) {
  return clocked((now) => new Match({ state, roll, now }));
}
