// A small board drawn by the board's own code from a position the engine works out: what a
// diagram marks comes from the engine's functions, never from a list of tiles. The rules page and
// the unit guide draw theirs with it.
import { boardTiles, createGame, formationTiles, UNITS } from "@spirecrown/engine";
import type { Direction, GameState, Side, Tile, UnitState, UnitType } from "@spirecrown/engine";
import { unitFigure } from "./board-view";
import { svg } from "./dom";
import { drawTiles, highlight, viewBoxFor } from "./grid";
import type { Pattern } from "./grid";
import { parseTile, tileName } from "./notation";

export interface Piece {
  side: Side;
  type: UnitType;
  tile: string;
  facing?: Direction;
  wait?: number;
  /** Hit points, if fewer than the unit starts with. */
  hp?: number;
}

/** Tiles to mark with a highlight pattern. */
export interface Mark {
  pattern: Pattern;
  tiles: Tile[];
}

export interface Diagram {
  /**
   * The tiles drawn: every board tile with x in `columns` and y in `rows`, inclusive. Without
   * them, the pieces and the marked tiles and one tile around, within the board.
   */
  columns?: [number, number];
  rows?: [number, number];
  /** The position: the default teams by createGame, or these pieces, then these commands applied. */
  state(): GameState;
  /** Tiles to mark, each worked out by the engine from the state. */
  marks?(state: GameState): Mark[];
  /** Words written on tiles (a tile's name, or a number), keyed by tile name. */
  words?(state: GameState): Map<string, string>;
}

export function tileOf(name: string): Tile {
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
 * tile, facing, wait, and hit points. A side with no piece that can move lends createGame a
 * Vanguard, since a team needs one (rule 2.3), and the Vanguard is left off.
 */
export function position(pieces: Piece[], first: Side = "north"): GameState {
  const spots = formationTiles();
  const placed = {
    north: pieces.filter((piece) => piece.side === "north"),
    south: pieces.filter((piece) => piece.side === "south"),
  };
  const team = (side: Side) => {
    const types = placed[side].map(({ type }) => type);
    const lent = types.some((type) => UNITS[type].movement > 0) ? [] : (["knight"] as const);
    return [...types, ...lent].map((type, index) => ({ type, ...(spots[index] as Tile) }));
  };
  const state = createGame({ north: team("north"), south: team("south"), first });
  const units = state.units.flatMap((unit) => {
    const piece = placed[unit.side].shift();
    if (!piece) return [];
    const facing = piece.facing ?? unit.facing;
    const hp = piece.hp ?? unit.hp;
    return [{ ...unit, ...tileOf(piece.tile), facing, wait: piece.wait ?? 0, hp }];
  });
  return { ...state, units, toMove: first };
}

/** The columns and rows from one tile short of the units and the marked tiles to one past them. */
export function windowOf(
  state: GameState,
  marks: Mark[],
): { columns: [number, number]; rows: [number, number] } {
  const tiles: Tile[] = [...state.units, ...marks.flatMap((mark) => mark.tiles)];
  const span = (values: number[]): [number, number] => [
    Math.max(0, Math.min(...values) - 1),
    Math.min(10, Math.max(...values) + 1),
  ];
  return { columns: span(tiles.map(({ x }) => x)), rows: span(tiles.map(({ y }) => y)) };
}

/**
 * Makes a diagram's box a tab stop only while it scrolls sideways, as it does on a narrow screen,
 * so the keyboard can scroll it (WCAG 2.1.1) and a wide screen has no stop that does nothing
 * (WCAG 2.4.3). A browser without ResizeObserver keeps the stop.
 */
export function stopWhileScrolling(box: HTMLElement): void {
  box.tabIndex = 0;
  if (typeof ResizeObserver === "undefined") return;
  new ResizeObserver(() => {
    if (box.scrollWidth > box.clientWidth) box.tabIndex = 0;
    else box.removeAttribute("tabindex");
  }).observe(box);
}

/** The diagram as a picture of the board, hidden from screen readers: its box carries the words. */
export function drawPosition(doc: Document, diagram: Diagram): SVGSVGElement {
  const state = diagram.state();
  const marks = diagram.marks?.(state) ?? [];
  const fit = windowOf(state, marks);
  const [west, east] = diagram.columns ?? fit.columns;
  const [north, south] = diagram.rows ?? fit.rows;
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

  const cell = (tile: Tile) => cells.get(tileName(tile));
  for (const unit of state.units) cell(unit)?.piece.append(unitFigure(doc, state, unit, "south"));
  for (const { pattern, tiles: marked } of marks) {
    for (const tile of marked) cell(tile)?.marks.append(highlight(doc, pattern));
  }
  for (const [tile, words] of diagram.words?.(state) ?? []) {
    cells.get(tile)?.marks.append(svg(doc, "text", { class: "tile-words", y: 3 }, words));
  }
  return element;
}
