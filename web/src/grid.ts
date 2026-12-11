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

/** The last column and row (rule 1.1). */
const LAST = 10;

const STEP: Record<Direction, Tile> = {
  N: { x: 0, y: -1 },
  E: { x: 1, y: 0 },
  S: { x: 0, y: 1 },
  W: { x: -1, y: 0 },
};

const OPPOSITE: Record<Direction, Direction> = { N: "S", E: "W", S: "N", W: "E" };

const ARROWS: Record<string, Direction> = {
  ArrowUp: "N",
  ArrowRight: "E",
  ArrowDown: "S",
  ArrowLeft: "W",
};

const CELL = '[role="gridcell"]';

/**
 * The direction that points the way `way` does on screen, seen from `seat`. A half-turn is its own
 * inverse, so this maps keys to board directions and board directions to screen directions alike.
 */
export function turned(way: Direction, seat: Side): Direction {
  return seat === "south" ? way : OPPOSITE[way];
}

/**
 * Where a step or a tile falls on screen from South's seat: north runs up and to the right, east
 * down and to the right.
 */
function project({ x, y }: Tile): { left: number; top: number } {
  return { left: (x - y) * HALF_W, top: (x + y) * HALF_H };
}

/**
 * Where a tile's center falls on screen, seen from the seat: from North's, the board is turned half
 * a circle.
 */
export function place({ x, y }: Tile, seat: Side): { left: number; top: number } {
  return project(seat === "south" ? { x, y } : { x: LAST - x, y: LAST - y });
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
function facingArrow(doc: Document, facing: Direction, seat: Side): SVGElement {
  const way = turned(facing, seat);
  const ahead = project(STEP[way]);
  const across = project(STEP[way === "N" || way === "S" ? "E" : "N"]);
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
  seat: Side,
): SVGGElement {
  const group = svg(doc, "g", { class: `token side-${side}` });
  group.append(svg(doc, "ellipse", { class: "halo", cx: 0, cy: -15, rx: 20, ry: 21 }));
  group.append(svg(doc, "ellipse", { class: "shadow", cx: 0, cy: 3, rx: 15, ry: 7 }));
  if (facing) group.append(facingArrow(doc, facing, seat));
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

/** The rose's spokes, drawn in the board's own projection and seen from the seat. */
function spokes(doc: Document, seat: Side): SVGElement[] {
  return (["N", "E", "S", "W"] as const).flatMap((way) => {
    const tip = project(STEP[turned(way, seat)]);
    return [
      svg(doc, "line", {
        class: `way-${way}`,
        x1: 0,
        y1: 0,
        x2: tip.left * 0.8,
        y2: tip.top * 0.8,
      }),
      svg(doc, "text", { class: `way-${way}`, x: tip.left * 1.25, y: tip.top * 1.25 + 4 }, way),
    ];
  });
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
  /** The seat the grid is first drawn from. */
  seat: Side;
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
  /** The seat the grid is drawn from. */
  readonly seat: Side;
  /** Draws the grid from `seat`, keeping the focus on the tile that had it. */
  turn(seat: Side): void;
}

/**
 * An isometric ARIA grid of focusable cells, one per tile, with roving focus: the arrow keys walk
 * it as the screen shows it, and a click, Enter, or Space activates a cell.
 */
export function createGrid(doc: Document, options: GridOptions): Grid {
  const { tiles, onActivate } = options;
  const rows = new Map<number, { element: SVGGElement; cells: GridCell[] }>();
  const cells = new Map<string, GridCell>();
  for (const { x, y } of tiles) {
    const name = tileName({ x, y });
    const marks = svg(doc, "g", { class: "marks" });
    const piece = svg(doc, "g", { class: "piece" });
    const cell = svg(
      doc,
      "g",
      {
        role: "gridcell",
        class: `cell ${(x + y) % 2 === 0 ? "tile-even" : "tile-odd"}`,
        "data-tile": name,
        tabindex: -1,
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
    const gridCell = { tile: { x, y }, element: cell, marks, piece };
    cells.set(name, gridCell);
    const row = rows.get(y) ?? { element: svg(doc, "g", { role: "row" }), cells: [] };
    row.cells.push(gridCell);
    rows.set(y, row);
  }

  const element = svg(doc, "svg", {
    class: options.className,
    viewBox: options.viewBox,
    role: "grid",
    "aria-label": options.label,
    "aria-rowcount": rows.size,
    "aria-colcount": LAST + 1,
    // Chrome otherwise gives the svg itself a tab stop before the roving cell.
    tabindex: -1,
  });
  let seat = options.seat;
  // Which way the arrow keys go: the layout draws its spokes from the seat.
  const rose = svg(doc, "g", {
    class: "compass",
    transform: `translate(${options.compass.left} ${options.compass.top})`,
    "aria-hidden": "true",
  });
  element.append(defs(doc), rose);

  /**
   * Lays the cells out from the seat, and puts the rows and their cells in the order the screen
   * shows them, farthest first, so that the reading order, the focus order, and the painting order
   * all match it. Moving a focused cell drops its focus, so the cell gets it back.
   */
  function layout(): void {
    const focused = element.contains(doc.activeElement) ? cellOf(doc.activeElement) : undefined;
    const order = seat === "south" ? 1 : -1;
    const sorted = [...rows].sort(([a], [b]) => order * (a - b));
    sorted.forEach(([, row], index) => {
      row.element.setAttribute("aria-rowindex", String(index + 1));
      for (const cell of [...row.cells].sort((a, b) => order * (a.tile.x - b.tile.x))) {
        const { left, top } = place(cell.tile, seat);
        const column = seat === "south" ? cell.tile.x + 1 : LAST + 1 - cell.tile.x;
        cell.element.setAttribute("transform", `translate(${left} ${top})`);
        cell.element.setAttribute("aria-colindex", String(column));
        row.element.append(cell.element);
      }
      element.append(row.element);
    });
    rose.replaceChildren(...spokes(doc, seat));
    focused?.element.focus();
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
  layout();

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
      const step = STEP[turned(way, seat)];
      const next = cells.get(tileName({ x: cell.tile.x + step.x, y: cell.tile.y + step.y }));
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

  return {
    element,
    cells,
    cellOf,
    focus: () => roving?.focus(),
    get seat() {
      return seat;
    },
    turn(next: Side) {
      if (next === seat) return;
      seat = next;
      layout();
    },
  };
}
