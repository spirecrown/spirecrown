import { isTile } from "@spirecrown/engine";
import type { Tile } from "@spirecrown/engine";

const COLUMNS = "abcdefghijk";

/** The tile's name: columns a to k for x 0 to 10, rows 1 to 11 for y 0 to 10, so (0, 0) is a1. */
export function tileName({ x, y }: Tile): string {
  return `${COLUMNS.charAt(x)}${y + 1}`;
}

export function sameTile(a: Tile, b: Tile): boolean {
  return a.x === b.x && a.y === b.y;
}

/** The tile a name stands for, or null if the name is malformed or the tile is off the board. */
export function parseTile(name: string): Tile | null {
  const match = /^([a-k])([1-9]|1[01])$/.exec(name);
  if (!match) return null;
  const x = COLUMNS.indexOf(match[1] ?? "");
  const y = Number(match[2]) - 1;
  return isTile(x, y) ? { x, y } : null;
}
