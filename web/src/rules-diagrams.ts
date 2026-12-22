// The seven small boards on the rules page: each a position and what the engine marks on it,
// drawn by diagram.ts.
import {
  apply,
  attackableTiles,
  attackArea,
  boardTiles,
  createGame,
  DEFAULT_TEAM,
  distance,
  hitChance,
  movableTiles,
} from "@spirecrown/engine";
import type { Tile } from "@spirecrown/engine";
import { drawPosition, position, stopWhileScrolling, tileOf, unitAt } from "./diagram";
import type { Diagram, Piece } from "./diagram";
import { afterNextFrame, documentOf } from "./dom";
import { tileName } from "./notation";

export type DiagramName =
  "board" | "start" | "moving" | "attacking" | "blocking" | "recovery" | "focus";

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
  return drawPosition(doc, DIAGRAMS[name]);
}

/**
 * Draws every `[data-diagram]` box under `root`, each in place of what it held and in a frame of
 * its own: all seven at once held up the page for a moment on a phone.
 */
export async function drawDiagrams(root: ParentNode): Promise<void> {
  const doc = documentOf(root);
  for (const box of root.querySelectorAll<HTMLElement>("[data-diagram]")) {
    await afterNextFrame();
    box.replaceChildren(drawDiagram(doc, box.dataset["diagram"] as DiagramName));
    stopWhileScrolling(box);
  }
}
