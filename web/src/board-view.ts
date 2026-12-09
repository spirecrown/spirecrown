import { effects, isTile, UNITS } from "@spirecrown/engine";
import type { Direction, GameState, Side, Tile, UnitState } from "@spirecrown/engine";
import { svg } from "./dom";
import type { Match, MatchView } from "./match";
import { DIRECTION_NAMES, statusMarks, UNIT_NAMES, unitName } from "./names";
import { describeForecast } from "./log";
import { tileName } from "./notation";

/** Half a tile's width and height on screen. */
const HALF_W = 32;
const HALF_H = 16;
/** How thick the board looks along its front edges. */
const DEPTH = 6;

const DIAMOND = `0,${-HALF_H} ${HALF_W},0 0,${HALF_H} ${-HALF_W},0`;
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

const HIGHLIGHTS = [
  {
    name: "is-move",
    pattern: "pattern-dots",
    note: "move here",
    tiles: (view: MatchView) => view.movable,
  },
  {
    name: "is-target",
    pattern: "pattern-stripes",
    note: "can be aimed at",
    tiles: (view: MatchView) => view.attackable,
  },
  {
    name: "is-area",
    pattern: "pattern-hatch",
    note: "in the attack's reach",
    tiles: (view: MatchView) => view.area,
  },
];

const CELL = '[role="gridcell"]';

/** Where a tile's center falls on screen: north runs up and to the right, east down and to the right. */
function place({ x, y }: Tile): { left: number; top: number } {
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
    { class: kind, transform: `translate(${left} ${top})` },
    svg(doc, "title", {}, title),
    svg(doc, "circle", { r: 6.5 }),
    svg(doc, "text", { y: 3 }, text),
  );
}

interface Before {
  tile: Tile;
  hp: number;
}

function token(doc: Document, state: GameState, unit: UnitState, before?: Before): SVGElement {
  const group = svg(doc, "g", { class: `token side-${unit.side}` });
  if (before && (before.tile.x !== unit.x || before.tile.y !== unit.y)) {
    const from = place(before.tile);
    const to = place(unit);
    group.classList.add("is-arriving");
    group.setAttribute(
      "style",
      `--from: translate(${from.left - to.left}px, ${from.top - to.top}px)`,
    );
  } else if (before && before.hp > unit.hp) {
    group.classList.add("is-hit");
  }

  group.append(svg(doc, "ellipse", { class: "shadow", cx: 0, cy: 3, rx: 15, ry: 7 }));
  if (unit.facing) group.append(facingArrow(doc, unit.facing));
  group.append(tokenBody(doc, unit.side));
  group.append(svg(doc, "text", { class: "glyph", x: 0, y: -14 }, UNIT_NAMES[unit.type].glyph));

  const max = UNITS[unit.type].hp;
  if (max > 0) {
    const width = Math.round((28 * Math.max(0, unit.hp)) / max);
    group.append(
      svg(doc, "rect", { class: "hp-track", x: -14, y: -41, width: 28, height: 4, rx: 1 }),
      svg(doc, "rect", { class: "hp-fill", x: -14, y: -41, width, height: 4, rx: 1 }),
    );
  }
  if (unit.wait > 0) {
    group.append(badge(doc, "wait", 15, -30, String(unit.wait), `waiting ${unit.wait}`));
  }
  const marks = statusMarks(effects(state, unit.id));
  marks.forEach(({ words, mark }, index) => {
    const left = (index - (marks.length - 1) / 2) * 14;
    group.append(badge(doc, "status", left, -52, mark, words));
  });
  return group;
}

/** "e5: South Lancer, 38 of 38 hit points, facing north, waiting 1", then any notes. */
function label(name: string, state: GameState, unit: UnitState | undefined, notes: string[]) {
  const parts: string[] = [];
  if (unit) {
    parts.push(unitName(unit));
    const max = UNITS[unit.type].hp;
    if (max > 0) parts.push(`${unit.hp} of ${max} hit points`);
    if (unit.facing) parts.push(`facing ${DIRECTION_NAMES[unit.facing]}`);
    if (unit.wait > 0) parts.push(`waiting ${unit.wait}`);
    parts.push(...statusMarks(effects(state, unit.id)).map(({ words }) => words));
  }
  parts.push(...notes);
  return parts.length > 0 ? `${name}: ${parts.join(", ")}` : name;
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
function compass(doc: Document): SVGElement {
  const rose = svg(doc, "g", {
    class: "compass",
    transform: "translate(-228 26)",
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

interface Cell {
  tile: Tile;
  element: SVGGElement;
  marks: SVGGElement;
  piece: SVGGElement;
}

/** The isometric board, an ARIA grid of 109 focusable cells. */
export function createBoard(
  doc: Document,
  onActivate: (tile: Tile) => void,
): { element: SVGSVGElement; update(match: Match): void; focus(): void } {
  const element = svg(doc, "svg", {
    class: "board",
    viewBox: "-300 -36 600 348",
    role: "grid",
    "aria-label": "Board",
    "aria-rowcount": 11,
    "aria-colcount": 11,
    // Chrome otherwise gives the svg itself a tab stop before the roving cell.
    tabindex: -1,
  });
  element.append(defs(doc), compass(doc));

  const cells = new Map<string, Cell>();
  for (let y = 0; y <= 10; y++) {
    const row = svg(doc, "g", { role: "row", "aria-rowindex": y + 1 });
    for (let x = 0; x <= 10; x++) {
      if (isTile(x, y)) {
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
    }
    element.append(row);
  }

  let roving = cells.get("f6")?.element;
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
      const x = cell.tile.x + STEP[way].x;
      const y = cell.tile.y + STEP[way].y;
      const next = isTile(x, y) ? cells.get(tileName({ x, y })) : undefined;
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

  let before = new Map<string, Before>();
  let shown: Match | undefined;

  function update(match: Match): void {
    // A new game reuses the unit ids, so nothing carries over from the last one.
    if (match !== shown) before = new Map();
    shown = match;
    element.classList.toggle("is-waiting", match.locked);
    const { state } = match;
    const view = match.view();
    const units = new Map(state.units.map((unit) => [tileName(unit), unit]));
    const previews = new Map(view.previews.map((preview) => [preview.unit, preview]));
    const lit = HIGHLIGHTS.map((highlight) => ({
      ...highlight,
      names: new Set(highlight.tiles(view).map(tileName)),
    }));
    const selected = state.units.find((unit) => unit.id === view.selected);
    const aimed = view.aimed && tileName(view.aimed);

    for (const [name, cell] of cells) {
      const unit = units.get(name);
      const on = lit.filter((highlight) => highlight.names.has(name));
      for (const highlight of lit)
        cell.element.classList.toggle(highlight.name, on.includes(highlight));
      cell.marks.replaceChildren(
        ...on.map(({ pattern }) =>
          svg(doc, "polygon", {
            class: `highlight ${pattern}`,
            points: DIAMOND,
            fill: `url(#${pattern})`,
          }),
        ),
      );
      cell.piece.replaceChildren(...(unit ? [token(doc, state, unit, before.get(unit.id))] : []));

      const isSelected = !!selected && unit === selected;
      cell.element.classList.toggle("is-selected", isSelected);
      cell.element.classList.toggle("is-aimed", name === aimed);
      if (isSelected) cell.element.setAttribute("aria-selected", "true");
      else cell.element.removeAttribute("aria-selected");

      const notes = isSelected ? ["selected"] : [];
      if (name === aimed) notes.push("aimed at");
      const preview = unit && previews.get(unit.id);
      if (preview && selected) notes.push(describeForecast(selected, preview));
      notes.push(...on.map((highlight) => highlight.note));
      cell.element.setAttribute("aria-label", label(name, state, unit, notes));
    }
    before = new Map(
      state.units.map((unit) => [unit.id, { tile: { x: unit.x, y: unit.y }, hp: unit.hp }]),
    );
  }

  /** Puts the keyboard focus on the board's one tabbable cell. */
  function focus(): void {
    roving?.focus();
  }

  return { element, update, focus };
}
