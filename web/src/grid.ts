import { effects, UNITS } from "@spirecrown/engine";
import type { Direction, GameState, Side, Tile, UnitState, UnitType } from "@spirecrown/engine";
import { fill, noLongPressMenu, svg } from "./dom";
import { figureId } from "./figures";
import sprite from "./figures.svg?raw";
import { statusMarks, UNIT_NAMES } from "./names";
import { tileName } from "./notation";
import type { Look } from "./settings";

/** Half a tile's width and height on screen. */
const HALF_W = 32;
const HALF_H = 16;
/** How thick the board looks along its front edges. */
const DEPTH = 6;
/** Room above a tile's center for a token standing on it, its badges included. */
const RISE = 72;
/** How far the compass rose reaches up from its center, and toward the tiles, its letters included. */
const ROSE_UP = 32;
const ROSE_REACH = 54;

/**
 * Half the width and height of a tile's diamond drawn `inset` in from its top and bottom corners
 * and twice that from the sides.
 */
function halves(inset: number): [number, number] {
  return [HALF_W - 2 * inset, HALF_H - inset];
}

function diamond(inset: number): string {
  const [w, h] = halves(inset);
  return `0,${-h} ${w},0 0,${h} ${-w},0`;
}

/** A bracket at each corner of the diamond, its arms `reach` of the way along the two edges. */
function corners(inset: number, reach: number): string {
  const [w, h] = halves(inset);
  const [dx, dy] = [w * reach, h * reach];
  return [1, -1]
    .flatMap((sign) => [
      `M ${-dx},${sign * (h - dy)} L 0,${sign * h} L ${dx},${sign * (h - dy)}`,
      `M ${sign * (w - dx)},${-dy} L ${sign * w},0 L ${sign * (w - dx)},${dy}`,
    ])
    .join(" ");
}

/** A tile's floor. */
export const DIAMOND = diamond(0);
const RING = diamond(4);
/**
 * Corner brackets just inside the tile's edge, where the selection is drawn, and outside the focus
 * ring: the dashed focus ring and the solid selection run all the way round, these don't.
 */
const GOAL_MARK = corners(2, 0.25);

/** The last column and row (rule 1.1). */
const LAST = 10;

/** One step each way on the board. */
export const STEP: Record<Direction, Tile> = {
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
 * Where each look's drawing tops out above the tile's center, which the marks over a token keep
 * their spacing from, and the halo that rings it.
 */
const LOOKS: Record<Look, { top: number; halo: { cy: number; rx: number; ry: number } }> = {
  figures: { top: -42, halo: { cy: -19, rx: 23, ry: 26 } },
  letters: { top: -32, halo: { cy: -15, rx: 20, ry: 21 } },
};

/** How far above the tile's center a token in this look is drawn. */
export function tokenTop(look: Look): number {
  return LOOKS[look].top;
}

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

/**
 * Where a token's middle falls on screen over its tile, seen from the seat: where tethers and
 * missiles meet it.
 */
export function tokenMiddle(tile: Tile, seat: Side, look: Look): { left: number; top: number } {
  const { left, top } = place(tile, seat);
  return { left, top: top + LOOKS[look].halo.cy };
}

/**
 * A focus's tether: a line from the caster's token's middle to the target's, in coordinates whose
 * origin is `origin` on screen (the board's own unless given).
 */
export function tetherLine(
  doc: Document,
  caster: Tile,
  target: Tile,
  seat: Side,
  look: Look,
  origin = { left: 0, top: 0 },
): SVGLineElement {
  const [from, to] = [tokenMiddle(caster, seat, look), tokenMiddle(target, seat, look)];
  return svg(doc, "line", {
    class: "tether",
    x1: from.left - origin.left,
    y1: from.top - origin.top,
    x2: to.left - origin.left,
    y2: to.top - origin.top,
  });
}

/** The hit-point fill's width of 28: at least 1 for a living unit, so it never reads as destroyed. */
export function hpWidth(hp: number, max: number): number {
  return hp > 0 ? Math.max(1, Math.round((28 * hp) / max)) : 0;
}

/**
 * The hit point bar over a token in this look, as the board and the picture's sprites draw it: the
 * track, and the fill for the hit points left of `max`.
 */
export function hitPointBar(doc: Document, hp: number, max: number, look: Look): SVGRectElement[] {
  const bar = (width: number) => ({ x: -14, y: tokenTop(look) - 9, width, height: 4, rx: 1 });
  return [
    svg(doc, "rect", { class: "hp-track", ...bar(28) }),
    svg(doc, "rect", { class: "hp-fill", ...bar(hpWidth(hp, max)) }),
  ];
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
 * The side's shape lying on the floor under a figure: round for North, a shield for South, so color
 * is never the only sign. The shield is wider than the ellipse and comes to a point in front of the
 * figure's feet, where no figure covers it.
 */
function base(doc: Document, side: Side): SVGElement {
  return side === "north"
    ? svg(doc, "ellipse", { class: "base", cx: 0, cy: 0, rx: 14, ry: 7 })
    : svg(doc, "path", {
        class: "base",
        d: "M -16 -5 H 16 V 0 Q 15 6 0 11 Q -15 6 -16 0 Z",
      });
}

/** A unit's figure, its front or back, mirrored when it looks left on screen. */
function figureUse(
  doc: Document,
  type: UnitType,
  facing: Direction | null,
  seat: Side,
): SVGUseElement {
  useShared(doc);
  const way = facing && turned(facing, seat);
  const view = way === "N" || way === "W" ? "back" : "front";
  const use = svg(doc, "use", {
    class: "figure",
    href: `#${figureId(type, view)}`,
    x: -20,
    y: -42,
    width: 40,
    height: 44,
  });
  if (way === "S" || way === "W") use.setAttribute("transform", "scale(-1 1)");
  return use;
}

/**
 * A unit's token: its figure on its side's base, or, as two-letter marks, its side's shape and
 * glyph; with its halo, a ring that shows when its tile is selected or aimed at, and its facing
 * arrow, drawn last so a figure never hides it.
 */
export function unitToken(
  doc: Document,
  type: UnitType,
  side: Side,
  facing: Direction | null,
  seat: Side,
  look: Look = "figures",
): SVGGElement {
  const group = svg(doc, "g", { class: `token side-${side}` });
  group.append(svg(doc, "ellipse", { class: "halo", cx: 0, ...LOOKS[look].halo }));
  const arrow = facing ? [facingArrow(doc, facing, seat)] : [];
  if (look === "figures") {
    group.append(base(doc, side), figureUse(doc, type, facing, seat), ...arrow);
  } else {
    group.append(
      svg(doc, "ellipse", { class: "shadow", cx: 0, cy: 3, rx: 15, ry: 7 }),
      ...arrow,
      tokenBody(doc, side),
      svg(doc, "text", { class: "glyph", x: 0, y: -14 }, UNIT_NAMES[type].glyph),
    );
  }
  return group;
}

function badge(
  doc: Document,
  kind: string,
  left: number,
  top: number,
  text: string,
  title: string,
) {
  return svg(
    doc,
    "g",
    { class: `badge ${kind}`, transform: `translate(${left} ${top})`, "data-mark": text },
    svg(doc, "title", {}, title),
    svg(doc, "circle", { r: 6.5 }),
    // The space, which is never drawn, keeps a tile's texts apart where they are read as one, as
    // "Lb 1 V" (WCAG 2.5.3).
    svg(doc, "text", { y: 3 }, ` ${text}`),
  );
}

/**
 * A unit as the board draws it: its token with its hit points, wait, and status marks, hidden while
 * the board's animation stands in for it.
 */
export function unitFigure(
  doc: Document,
  state: GameState,
  unit: UnitState,
  seat: Side,
  look: Look = "figures",
  staged = false,
): SVGGElement {
  const group = unitToken(doc, unit.type, unit.side, unit.facing, seat, look);
  group.setAttribute("data-unit", unit.id);
  if (staged) group.classList.add("is-staged");

  // The marks keep their spacing from the top of what is drawn, in either look.
  const top = tokenTop(look);
  const max = UNITS[unit.type].hp;
  if (max > 0) group.append(...hitPointBar(doc, unit.hp, max, look));
  if (unit.wait > 0) {
    group.append(badge(doc, "wait", 15, top + 2, String(unit.wait), `waiting ${unit.wait}`));
  }
  const marks = statusMarks(effects(state, unit.id));
  marks.forEach(({ words, mark }, index) => {
    const left = (index - (marks.length - 1) / 2) * 14;
    group.append(badge(doc, "status", left, top - 20, mark, words));
  });
  return group;
}

/**
 * A token drawn on its own, in a heading, a roster row, or under the pointer, in a box that holds
 * either look whole. It is hidden from assistive technology, since words name the unit.
 */
export function tokenImage(doc: Document, className: string, token: SVGGElement): SVGSVGElement {
  return svg(
    doc,
    "svg",
    { class: className, viewBox: "-22 -46 44 59", "aria-hidden": "true" },
    token,
  );
}

/** A unit's token, facing no way, as a small picture beside its name. */
export function unitSwatch(
  doc: Document,
  type: UnitType,
  look: Look = "figures",
  side: Side = "north",
): SVGSVGElement {
  return tokenImage(doc, "swatch figure-swatch", unitToken(doc, type, side, null, "north", look));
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

/**
 * Adds the highlight patterns and the figures to the document once, in a hidden svg every board,
 * diagram, and token in it shares: ids may not repeat in a document, and a pattern defined inside a
 * closed dialog isn't painted in some browsers.
 */
export function useShared(doc: Document): void {
  if (doc.querySelector("svg.shared")) return;
  const template = doc.createElement("template");
  // The sprite is the build's own figures.svg, which has no inline style or handler for the CSP to
  // block.
  // eslint-disable-next-line no-restricted-syntax
  template.innerHTML = sprite;
  template.content.querySelector("svg")?.prepend(defs(doc));
  doc.body.append(template.content);
}

export type Pattern = "pattern-dots" | "pattern-stripes" | "pattern-hatch";

/** A tile's highlight, filled with one of the shared patterns. */
export function highlight(doc: Document, pattern: Pattern): SVGPolygonElement {
  return svg(doc, "polygon", {
    class: `highlight ${pattern}`,
    points: DIAMOND,
    fill: `url(#${pattern})`,
  });
}

/** The mark at the corners of each tile a lesson's step asks for. */
export function goalMark(doc: Document): SVGPathElement {
  return svg(doc, "path", { class: "goal-mark", d: GOAL_MARK, fill: "none" });
}

/**
 * A box that fits these tiles, seen from South's seat, with the tokens standing on them, and a
 * place for the rose. The whole board is the same from North's seat, turned half a circle.
 */
export function viewBoxFor(tiles: Tile[]): {
  viewBox: string;
  compass: { left: number; top: number };
} {
  const places = tiles.map(project);
  const lefts = places.map(({ left }) => left);
  const tops = places.map(({ top }) => top);
  const left = Math.min(...lefts) - HALF_W - 12;
  const right = Math.max(...lefts) + HALF_W + 12;
  const rise = Math.min(...tops) - RISE;
  const bottom = Math.max(...tops) + HALF_H + DEPTH + 2;
  // The rose stands in the corner above the west tiles. Every tile's floor lies below the line
  // through the west column's north edges, where top + left / 2 is least, so the rose keeps its
  // letters short of that line, and the box grows upward if a short window leaves too little room.
  const edge = Math.min(...places.map((spot) => spot.top + spot.left / 2)) - HALF_H;
  const roseLeft = left + 72;
  const roseTop = Math.min(rise + 66, edge - roseLeft / 2 - ROSE_REACH);
  const top = Math.min(rise, roseTop - ROSE_UP);
  return {
    viewBox: `${left} ${top} ${right - left} ${bottom - top}`,
    compass: { left: roseLeft, top: roseTop },
  };
}

export interface GridCell {
  tile: Tile;
  element: SVGGElement;
  marks: SVGGElement;
  piece: SVGGElement;
  /** Where the board's animation draws over the piece, in the cell's paint order. */
  stage: SVGGElement;
}

export interface Drawn {
  element: SVGSVGElement;
  cells: Map<string, GridCell>;
}

export interface TileOptions {
  /** The tiles drawn, row by row. */
  tiles: Tile[];
  className: string;
  viewBox: string;
  /** Where the compass rose stands. */
  compass: { left: number; top: number };
  /** The seat the tiles are first drawn from. */
  seat: Side;
}

export interface GridOptions extends TileOptions {
  label: string;
  /** The cell that first takes the keyboard focus. */
  start: string;
  onActivate: (tile: Tile) => void;
}

export interface Grid extends Drawn {
  /** Drawn over every row, for what the board's animation shows above the units. */
  overlay: SVGGElement;
  /** The cell an event happened in, if any. */
  cellOf(target: EventTarget | null): GridCell | undefined;
  /** Puts the keyboard focus on the grid's one tabbable cell. */
  focus(): void;
  /** The seat the grid is drawn from. */
  readonly seat: Side;
  /** Draws the grid from `seat`, keeping the focus on the tile that had it. */
  turn(seat: Side): void;
}

/** The tiles drawn with their rose, not yet laid out, and the way to lay them out from a seat. */
function lay(doc: Document, options: TileOptions): Drawn & { layout(seat: Side): void } {
  useShared(doc);
  const rows = new Map<number, { element: SVGGElement; cells: GridCell[] }>();
  const cells = new Map<string, GridCell>();
  for (const { x, y } of options.tiles) {
    const name = tileName({ x, y });
    const marks = svg(doc, "g", { class: "marks" });
    const piece = svg(doc, "g", { class: "piece" });
    const stage = svg(doc, "g", { class: "stage", "aria-hidden": "true" });
    const cell = svg(
      doc,
      "g",
      { class: `cell ${(x + y) % 2 === 0 ? "tile-even" : "tile-odd"}`, "data-tile": name },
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
      stage,
    );
    const gridCell = { tile: { x, y }, element: cell, marks, piece, stage };
    cells.set(name, gridCell);
    const row = rows.get(y) ?? { element: svg(doc, "g"), cells: [] };
    row.element.append(cell);
    row.cells.push(gridCell);
    rows.set(y, row);
  }

  const element = svg(doc, "svg", { class: options.className, viewBox: options.viewBox });
  // Which way the arrow keys go: the layout draws its spokes from the seat.
  const rose = svg(doc, "g", {
    class: "compass",
    transform: `translate(${options.compass.left} ${options.compass.top})`,
    "aria-hidden": "true",
  });
  element.append(rose);

  /**
   * Lays the cells out from the seat, and puts the rows and their cells in the order the screen
   * shows them, farthest first, so that the reading order, the focus order, and the painting order
   * all match it.
   */
  function layout(seat: Side): void {
    const order = seat === "south" ? 1 : -1;
    for (const [, row] of [...rows].sort(([a], [b]) => order * (a - b))) {
      for (const cell of [...row.cells].sort((a, b) => order * (a.tile.x - b.tile.x))) {
        const { left, top } = place(cell.tile, seat);
        cell.element.setAttribute("transform", `translate(${left} ${top})`);
        row.element.append(cell.element);
      }
      element.append(row.element);
    }
    rose.replaceChildren(...spokes(doc, seat));
  }
  return { element, cells, layout };
}

/** The tiles in the board's isometric view, row by row, with the compass rose: a picture alone. */
export function drawTiles(doc: Document, options: TileOptions): Drawn {
  const { element, cells, layout } = lay(doc, options);
  layout(options.seat);
  return { element, cells };
}

/**
 * An isometric ARIA grid of focusable cells, one per tile, with roving focus: the arrow keys walk
 * it as the screen shows it, and a click, Enter, or Space activates a cell.
 */
export function createGrid(doc: Document, options: GridOptions): Grid {
  const { onActivate } = options;
  const { element, cells, layout } = lay(doc, options);
  const rows = new Set(options.tiles.map(({ y }) => y));
  fill(element, {
    role: "grid",
    "aria-label": options.label,
    "aria-rowcount": rows.size,
    "aria-colcount": LAST + 1,
    // Chrome otherwise gives the svg itself a tab stop before the roving cell.
    tabindex: -1,
  });
  noLongPressMenu(element);
  for (const { element: cell } of cells.values()) {
    if (cell.parentElement) fill(cell.parentElement, { role: "row" });
    fill(
      cell,
      { role: "gridcell", tabindex: -1 },
      svg(doc, "polygon", { class: "focus-ring", points: RING }),
    );
  }
  const overlay = svg(doc, "g", { class: "overlay", "aria-hidden": "true" });
  let seat = options.seat;

  /**
   * Lays the grid out from the seat and numbers its rows and columns as the screen shows them. The
   * overlay goes after the rows, so it stays on top. Moving a focused cell drops its focus, so the
   * cell gets it back.
   */
  function turnTo(next: Side): void {
    const focused = element.contains(doc.activeElement) ? cellOf(doc.activeElement) : undefined;
    seat = next;
    layout(seat);
    element.append(overlay);
    element.querySelectorAll('[role="row"]').forEach((row, index) => {
      row.setAttribute("aria-rowindex", String(index + 1));
    });
    for (const { tile, element: cell } of cells.values()) {
      const column = seat === "south" ? tile.x + 1 : LAST + 1 - tile.x;
      cell.setAttribute("aria-colindex", String(column));
    }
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
  turnTo(seat);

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
    overlay,
    cellOf,
    focus: () => roving?.focus(),
    get seat() {
      return seat;
    },
    turn(next: Side) {
      if (next !== seat) turnTo(next);
    },
  };
}
