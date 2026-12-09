import type { Direction, Side, Tile, UnitType } from "@spirecrown/engine";
import { svg } from "./dom";
import { UNIT_NAMES } from "./names";
import { tileName } from "./notation";

/** Half a tile's width and height on screen. */
const HALF_W = 32;
const HALF_H = 16;
/** How thick the board looks along its front edges. */
const DEPTH = 6;

export const DIAMOND = `0,${-HALF_H} ${HALF_W},0 0,${HALF_H} ${-HALF_W},0`;
const RING = `0,${-HALF_H + 4} ${HALF_W - 8},0 0,${HALF_H - 4} ${-HALF_W + 8},0`;

const STEP: Record<Direction, Tile> = {
  N: { x: 0, y: -1 },
  E: { x: 1, y: 0 },
  S: { x: 0, y: 1 },
  W: { x: -1, y: 0 },
};

const ARROWS: Record<string, Direction> = {
  ArrowUp: "N",
  ArrowRight: "E",
  ArrowDown: "S",
  ArrowLeft: "W",
};

const CELL = '[role="gridcell"]';

/** Where a tile's center falls on screen: north runs up and to the right, east down and to the right. */
export function place({ x, y }: Tile): { left: number; top: number } {
  return { left: (x - y) * HALF_W, top: (x + y) * HALF_H };
}

function points(list: { left: number; top: number }[]): string {
  return list.map(({ left, top }) => `${left},${top}`).join(" ");
}

/** A side's token: round for North, a shield for South, so color is never the only sign. */
export function tokenBody(doc: Document, side: Side): SVGElement {
  return side === "north"
    ? svg(doc, "circle", { class: "body", cx: 0, cy: -18, r: 14 })
    : svg(doc, "path", {
        class: "body",
        d: "M -13 -32 H 13 V -19 C 13 -10 7 -5 0 -2 C -7 -5 -13 -10 -13 -19 Z",
      });
}

/** An arrow on the tile's floor pointing the way the unit faces. */
function facingArrow(doc: Document, facing: Direction): SVGElement {
  const ahead = place(STEP[facing]);
  const across = place(STEP[facing === "N" || facing === "S" ? "E" : "N"]);
  const at = (along: number, side: number) => ({
    left: ahead.left * along + across.left * side,
    top: ahead.top * along + across.top * side,
  });
  return svg(doc, "polygon", {
    class: "facing",
    points: points([at(0.46, 0), at(0.26, 0.13), at(0.26, -0.13)]),
  });
}

/**
 * A unit's token with its halo, shadow, facing arrow, side's shape, and glyph. The halo, a ring
 * around the token, shows when its tile is selected or aimed at.
 */
export function unitToken(
  doc: Document,
  type: UnitType,
  side: Side,
  facing: Direction | null,
): SVGGElement {
  const group = svg(doc, "g", { class: `token side-${side}` });
  group.append(svg(doc, "ellipse", { class: "halo", cx: 0, cy: -15, rx: 20, ry: 21 }));
  group.append(svg(doc, "ellipse", { class: "shadow", cx: 0, cy: 3, rx: 15, ry: 7 }));
  if (facing) group.append(facingArrow(doc, facing));
  group.append(tokenBody(doc, side));
  group.append(svg(doc, "text", { class: "glyph", x: 0, y: -14 }, UNIT_NAMES[type].glyph));
  return group;
}

function defs(doc: Document): SVGElement {
  const pattern = (id: string, size: number, angle: number, ...ink: SVGElement[]) =>
    svg(
      doc,
      "pattern",
      {
        id,
        width: size,
        height: size,
        patternUnits: "userSpaceOnUse",
        patternTransform: `rotate(${angle})`,
      },
      svg(doc, "rect", { class: "wash", width: size, height: size }),
      ...ink,
    );
  return svg(
    doc,
    "defs",
    {},
    pattern("pattern-dots", 8, 0, svg(doc, "circle", { class: "ink", cx: 4, cy: 4, r: 1.7 })),
    pattern("pattern-stripes", 6, 45, svg(doc, "rect", { class: "ink", width: 2.4, height: 6 })),
    pattern(
      "pattern-hatch",
      7,
      45,
      svg(doc, "rect", { class: "ink", width: 1.4, height: 7 }),
      svg(doc, "rect", { class: "ink", width: 7, height: 1.4 }),
    ),
  );
}

/** Which way the arrow keys go: a rose drawn in the board's own projection. */
function compass(doc: Document, left: number, top: number): SVGElement {
  const rose = svg(doc, "g", {
    class: "compass",
    transform: `translate(${left} ${top})`,
    "aria-hidden": "true",
  });
  for (const way of ["N", "E", "S", "W"] as const) {
    const tip = place(STEP[way]);
    rose.append(
      svg(doc, "line", {
        class: `way-${way}`,
        x1: 0,
        y1: 0,
        x2: tip.left * 0.8,
        y2: tip.top * 0.8,
      }),
      svg(doc, "text", { class: `way-${way}`, x: tip.left * 1.25, y: tip.top * 1.25 + 4 }, way),
    );
  }
  return rose;
}

export interface GridCell {
  tile: Tile;
  element: SVGGElement;
  marks: SVGGElement;
  piece: SVGGElement;
}

export interface GridOptions {
  /** The tiles drawn, row by row. */
  tiles: Tile[];
  label: string;
  className: string;
  viewBox: string;
  /** Where the compass rose stands. */
  compass: { left: number; top: number };
  /** The cell that first takes the keyboard focus. */
  start: string;
  onActivate: (tile: Tile) => void;
}

export interface Grid {
  element: SVGSVGElement;
  cells: Map<string, GridCell>;
  /** The cell an event happened in, if any. */
  cellOf(target: EventTarget | null): GridCell | undefined;
  /** Puts the keyboard focus on the grid's one tabbable cell. */
  focus(): void;
}

/**
 * An isometric ARIA grid of focusable cells, one per tile, with roving focus: the arrow keys walk
 * it by north, east, south, and west, and a click, Enter, or Space activates a cell.
 */
export function createGrid(doc: Document, options: GridOptions): Grid {
  const { tiles, onActivate } = options;
  const rows = [...new Set(tiles.map(({ y }) => y))];
  const element = svg(doc, "svg", {
    class: options.className,
    viewBox: options.viewBox,
    role: "grid",
    "aria-label": options.label,
    "aria-rowcount": rows.length,
    "aria-colcount": 11,
    // Chrome otherwise gives the svg itself a tab stop before the roving cell.
    tabindex: -1,
  });
  element.append(defs(doc), compass(doc, options.compass.left, options.compass.top));

  const cells = new Map<string, GridCell>();
  for (const y of rows) {
    const row = svg(doc, "g", { role: "row", "aria-rowindex": rows.indexOf(y) + 1 });
    for (const { x } of tiles.filter((tile) => tile.y === y)) {
      const name = tileName({ x, y });
      const { left, top } = place({ x, y });
      const marks = svg(doc, "g", { class: "marks" });
      const piece = svg(doc, "g", { class: "piece" });
      const cell = svg(
        doc,
        "g",
        {
          role: "gridcell",
          class: `cell ${(x + y) % 2 === 0 ? "tile-even" : "tile-odd"}`,
          "data-tile": name,
          "aria-colindex": x + 1,
          tabindex: -1,
          transform: `translate(${left} ${top})`,
        },
        svg(doc, "polygon", {
          class: "side",
          points: `${-HALF_W},0 0,${HALF_H} 0,${HALF_H + DEPTH} ${-HALF_W},${DEPTH}`,
        }),
        svg(doc, "polygon", {
          class: "side side-right",
          points: `0,${HALF_H} ${HALF_W},0 ${HALF_W},${DEPTH} 0,${HALF_H + DEPTH}`,
        }),
        svg(doc, "polygon", { class: "tile", points: DIAMOND }),
        marks,
        piece,
        svg(doc, "polygon", { class: "focus-ring", points: RING }),
      );
      row.append(cell);
      cells.set(name, { tile: { x, y }, element: cell, marks, piece });
    }
    element.append(row);
  }

  let roving = cells.get(options.start)?.element;
  roving?.setAttribute("tabindex", "0");
  const rove = (next: SVGGElement) => {
    roving?.setAttribute("tabindex", "-1");
    next.setAttribute("tabindex", "0");
    roving = next;
  };

  const cellOf = (target: EventTarget | null) => {
    const found = (target as Element | null)?.closest?.(CELL);
    const name = found?.getAttribute("data-tile");
    return name ? cells.get(name) : undefined;
  };

  element.addEventListener("click", (event) => {
    const cell = cellOf(event.target);
    if (cell) onActivate(cell.tile);
  });
  element.addEventListener("focusin", (event) => {
    const cell = cellOf(event.target);
    if (cell) rove(cell.element);
  });
  element.addEventListener("keydown", (event) => {
    const cell = cellOf(event.target);
    const way = ARROWS[event.key];
    if (!cell) return;
    if (way) {
      event.preventDefault();
      const next = cells.get(
        tileName({ x: cell.tile.x + STEP[way].x, y: cell.tile.y + STEP[way].y }),
      );
      if (next) {
        rove(next.element);
        next.element.focus();
      }
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      // A held key repeats, and the repeat would commit the attack the first press aimed.
      if (!event.repeat) onActivate(cell.tile);
    }
  });

  return { element, cells, cellOf, focus: () => roving?.focus() };
}
