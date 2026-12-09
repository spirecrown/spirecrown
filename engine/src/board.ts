import { RuleError } from "./error";
import type { Direction, GameState, Tile, UnitState } from "./types";

export const DIRECTIONS: Direction[] = ["N", "E", "S", "W"];

const STEP: Record<Direction, Tile> = {
  N: { x: 0, y: -1 },
  E: { x: 1, y: 0 },
  S: { x: 0, y: 1 },
  W: { x: -1, y: 0 },
};

/** Rule 1.1: an 11 by 11 grid with three tiles cut from each corner. */
export function isTile(x: number, y: number): boolean {
  const inGrid = x >= 0 && x <= 10 && y >= 0 && y <= 10;
  return inGrid && Math.min(x, 10 - x) + Math.min(y, 10 - y) >= 2;
}

/** Rule 1.1: every tile of the board, row by row. */
export function boardTiles(): Tile[] {
  const tiles: Tile[] = [];
  for (let y = 0; y <= 10; y++) {
    for (let x = 0; x <= 10; x++) if (isTile(x, y)) tiles.push({ x, y });
  }
  return tiles;
}

export function distance(a: Tile, b: Tile): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

export function sameTile(a: Tile, b: Tile): boolean {
  return a.x === b.x && a.y === b.y;
}

export function onBoard(tile: Tile): boolean {
  return isTile(tile.x, tile.y);
}

/** The tiles from `tile` going `direction`, `count` of them, as far as the board goes. */
export function ray(tile: Tile, direction: Direction, count: number): Tile[] {
  const { x, y } = STEP[direction];
  const tiles: Tile[] = [];
  for (let along = 1; along <= count; along++) {
    tiles.push({ x: tile.x + x * along, y: tile.y + y * along });
  }
  return tiles.filter(onBoard);
}

/** Rule 1.2: the orthogonal neighbors that are on the board. */
export function neighbors(tile: Tile): Tile[] {
  return DIRECTIONS.flatMap((direction) => ray(tile, direction, 1));
}

/** The tiles of the board whose distance from `center` is between `least` and `most`. */
export function tilesWithin(center: Tile, least: number, most: number): Tile[] {
  const tiles: Tile[] = [];
  for (let y = center.y - most; y <= center.y + most; y++) {
    for (let x = center.x - most; x <= center.x + most; x++) {
      const tile = { x, y };
      const far = distance(center, tile);
      if (far >= least && far <= most && onBoard(tile)) tiles.push(tile);
    }
  }
  return tiles;
}

/**
 * Rule 5.12: the way something travels from one tile to another, judged by the larger of the
 * column gap and the row gap. An exact diagonal gives two ways, north or south first; the same
 * tile gives none.
 */
export function headings(from: Tile, to: Tile): Direction[] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const across: Direction = dx > 0 ? "E" : "W";
  const down: Direction = dy > 0 ? "S" : "N";
  if (dx === 0 && dy === 0) return [];
  if (Math.abs(dx) > Math.abs(dy)) return [across];
  if (Math.abs(dy) > Math.abs(dx)) return [down];
  return [down, across];
}

/**
 * Rules 4.7, 5.3 and 5.16: the facing of a unit at `from` turned toward `to`. On an exact
 * diagonal it keeps `current` if that is one of the two ways, and otherwise faces north or south.
 */
export function facingToward(from: Tile, to: Tile, current: Direction): Direction {
  const ways = headings(from, to);
  if (ways.includes(current)) return current;
  return ways[0] ?? current;
}

/** The part of the line, as fractions of its length, within half a tile of `offset` on one axis. */
function span(offset: number, delta: number): [number, number] {
  if (delta === 0) return offset === 0 ? [-Infinity, Infinity] : [Infinity, -Infinity];
  const near = (offset - 0.5) / delta;
  const far = (offset + 0.5) / delta;
  return [Math.min(near, far), Math.max(near, far)];
}

/**
 * Rules 5.5 and 5.6: the tiles the line from the center of `from` to the center of `to` passes
 * through the inside of, in the order it enters them, ending with `to`.
 */
export function sightLine(from: Tile, to: Tile): Tile[] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const crossed: { tile: Tile; enters: number }[] = [];
  for (let y = Math.min(from.y, to.y); y <= Math.max(from.y, to.y); y++) {
    for (let x = Math.min(from.x, to.x); x <= Math.max(from.x, to.x); x++) {
      const [xIn, xOut] = span(x - from.x, dx);
      const [yIn, yOut] = span(y - from.y, dy);
      const enters = Math.max(xIn, yIn, 0);
      const leaves = Math.min(xOut, yOut, 1);
      if (enters > 0 && leaves - enters > 1e-9) crossed.push({ tile: { x, y }, enters });
    }
  }
  return crossed.sort((a, b) => a.enters - b.enters).map(({ tile }) => tile);
}

export function findUnit(state: GameState, id: string): UnitState {
  const found = state.units.find((unit) => unit.id === id);
  // Rule 3.2: only a unit on the board can be commanded.
  if (!found) throw new RuleError("3.2");
  return found;
}

export function unitAt(state: GameState, tile: Tile): UnitState | undefined {
  return state.units.find((unit) => sameTile(unit, tile));
}

/** The units standing on these tiles, in the tiles' order. */
export function occupants(state: GameState, tiles: Tile[]): UnitState[] {
  return tiles.flatMap((tile) => unitAt(state, tile) ?? []);
}
