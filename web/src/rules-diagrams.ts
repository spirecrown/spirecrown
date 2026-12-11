// The small boards on the rules page, drawn by the board's own code from positions the engine
// works out: what a diagram marks comes from the engine's functions, never from a list of tiles.
import {
  apply,
  attackableTiles,
  attackArea,
  boardTiles,
  createGame,
  DEFAULT_TEAM,
  distance,
  formationTiles,
  hitChance,
  movableTiles,
} from "@spirecrown/engine";
import type { Direction, GameState, Side, Tile, UnitState, UnitType } from "@spirecrown/engine";
import { unitFigure } from "./board-view";
import { documentOf, svg } from "./dom";
import { drawTiles, highlight, viewBoxFor } from "./grid";
import type { Pattern } from "./grid";
import { parseTile, tileName } from "./notation";

export type DiagramName =
  "board" | "start" | "moving" | "attacking" | "blocking" | "recovery" | "focus";

export interface Piece {
  side: Side;
  type: UnitType;
  tile: string;
  facing?: Direction;
  wait?: number;
}

export interface Diagram {
  /** The tiles drawn: every board tile with x in `columns` and y in `rows`, inclusive. */
  columns: [number, number];
  rows: [number, number];
  /** The position: the default teams by createGame, or these pieces, then these commands applied. */
  state(): GameState;
  /** Tiles to mark with a highlight pattern, each worked out by the engine from the state. */
  marks?(state: GameState): { pattern: Pattern; tiles: Tile[] }[];
  /** Words written on tiles (a tile's name, or a number), keyed by tile name. */
  words?(state: GameState): Map<string, string>;
}

function tileOf(name: string): Tile {
  const tile = parseTile(name);
  if (!tile) throw new Error(`${name} is not a tile`);
  return tile;
}

/** The unit standing on the tile. */
export function unitAt(state: GameState, name: string): UnitState {
  const found = state.units.find((unit) => tileName(unit) === name);
  if (!found) throw new Error(`no unit on ${name}`);
  return found;
}

/**
 * A position with these pieces: createGame with them on formation tiles, then each set on its
 * tile, facing, and wait. A side with no pieces lends createGame a Vanguard, since a game needs a
 * team on each side (rule 2.3), and the Vanguard is left off.
 */
export function position(pieces: Piece[], first: Side = "north"): GameState {
  const spots = formationTiles();
  const placed = {
    north: pieces.filter((piece) => piece.side === "north"),
    south: pieces.filter((piece) => piece.side === "south"),
  };
  const team = (side: Side) =>
    (placed[side].length > 0 ? placed[side].map(({ type }) => type) : ["knight" as const]).map(
      (type, index) => ({ type, ...(spots[index] as Tile) }),
    );
  const state = createGame({ north: team("north"), south: team("south"), first });
  const units = state.units.flatMap((unit) => {
    const piece = placed[unit.side].shift();
    if (!piece) return [];
    const facing = piece.facing ?? unit.facing;
    return [{ ...unit, ...tileOf(piece.tile), facing, wait: piece.wait ?? 0 }];
  });
  return { ...state, units, toMove: first };
}

/** Every board tile `steps` from the tile, for `steps` from 1 to `most`. */
function around(name: string, most: number): Tile[] {
  const center = tileOf(name);
  return boardTiles().filter((tile) => {
    const steps = distance(tile, center);
    return steps >= 1 && steps <= most;
  });
}

const BLOCKER: Piece = { side: "south", type: "knight", tile: "f6", facing: "N" };

export const DIAGRAMS: Record<DiagramName, Diagram> = {
  board: {
    columns: [0, 10],
    rows: [0, 10],
    state: () => position([]),
    words: () => new Map(boardTiles().map((tile) => [tileName(tile), tileName(tile)])),
  },
  start: {
    columns: [0, 10],
    rows: [0, 10],
    state: () => createGame({ north: DEFAULT_TEAM, south: DEFAULT_TEAM, first: "north" }),
  },
  moving: {
    columns: [2, 8],
    rows: [1, 8],
    state: () =>
      position([
        { side: "north", type: "knight", tile: "f5" },
        { side: "north", type: "scout", tile: "f6" },
        { side: "south", type: "beast-rider", tile: "e5" },
      ]),
    marks: (state) => [
      { pattern: "pattern-dots", tiles: movableTiles(state, unitAt(state, "f5").id) },
    ],
  },
  attacking: {
    columns: [2, 8],
    rows: [1, 8],
    state: () =>
      position([
        { side: "north", type: "pyromancer", tile: "f5" },
        { side: "south", type: "knight", tile: "f7" },
        { side: "south", type: "knight", tile: "e7" },
      ]),
    marks: (state) => {
      const caster = unitAt(state, "f5").id;
      return [
        { pattern: "pattern-stripes", tiles: attackableTiles(state, caster) },
        { pattern: "pattern-hatch", tiles: attackArea(state, caster, tileOf("f7")) },
      ];
    },
  },
  blocking: {
    columns: [2, 8],
    rows: [2, 8],
    state: () => position([BLOCKER]),
    words: () =>
      new Map(
        around(BLOCKER.tile, 3).map((tile) => {
          const name = tileName(tile);
          const shot = position([BLOCKER, { side: "north", type: "scout", tile: name }]);
          const chance = hitChance(shot, unitAt(shot, name).id, unitAt(shot, BLOCKER.tile).id);
          return [name, String(chance)];
        }),
      ),
  },
  recovery: {
    columns: [2, 8],
    rows: [2, 6],
    // Set by hand: one turn can't leave three units' waits at once.
    state: () =>
      position([
        { side: "north", type: "pyromancer", tile: "d5", wait: 3 },
        { side: "north", type: "pyromancer", tile: "f5", wait: 1 },
        { side: "north", type: "pyromancer", tile: "h5", wait: 2 },
      ]),
  },
  focus: {
    columns: [2, 8],
    rows: [3, 9],
    state: () => {
      const before = position([
        { side: "north", type: "enchantress", tile: "f6" },
        { side: "north", type: "knight", tile: "e6" },
        { side: "south", type: "knight", tile: "f8" },
        { side: "south", type: "scout", tile: "h6" },
        { side: "south", type: "berserker", tile: "f9" },
      ]);
      const caster = unitAt(before, "f6");
      return apply(before, { type: "attack", unit: caster.id, target: tileOf("f6") }).state;
    },
  },
};

/** The diagram as a picture of the board, hidden from screen readers: its box carries the words. */
export function drawDiagram(doc: Document, name: DiagramName): SVGSVGElement {
  const diagram = DIAGRAMS[name];
  const [west, east] = diagram.columns;
  const [north, south] = diagram.rows;
  const tiles = boardTiles().filter(
    ({ x, y }) => x >= west && x <= east && y >= north && y <= south,
  );
  const { element, cells } = drawTiles(doc, {
    tiles,
    className: "board",
    seat: "south",
    ...viewBoxFor(tiles),
  });
  element.setAttribute("aria-hidden", "true");

  const state = diagram.state();
  const cell = (tile: Tile) => cells.get(tileName(tile));
  for (const unit of state.units) cell(unit)?.piece.append(unitFigure(doc, state, unit, "south"));
  for (const { pattern, tiles: marked } of diagram.marks?.(state) ?? []) {
    for (const tile of marked) cell(tile)?.marks.append(highlight(doc, pattern));
  }
  for (const [tile, words] of diagram.words?.(state) ?? []) {
    cells.get(tile)?.marks.append(svg(doc, "text", { class: "tile-words", y: 3 }, words));
  }
  return element;
}

/** Draws every `[data-diagram]` box under `root`, each in place of what it held. */
export function drawDiagrams(root: ParentNode): void {
  const doc = documentOf(root);
  for (const box of root.querySelectorAll<HTMLElement>("[data-diagram]")) {
    box.replaceChildren(drawDiagram(doc, box.dataset["diagram"] as DiagramName));
  }
}
