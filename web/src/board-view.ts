import { boardTiles, effects, UNITS } from "@spirecrown/engine";
import type { GameState, Side, Tile, UnitState } from "@spirecrown/engine";
import { svg } from "./dom";
import { createGrid, goalMark, highlight, place, tokenTop, unitToken, viewBoxFor } from "./grid";
import type { Match, MatchView } from "./match";
import { DIRECTION_NAMES, marking, SIDE_NAMES, statusMarks, unitName } from "./names";
import { describeForecast } from "./log";
import { tileName } from "./notation";
import type { Look, Settings } from "./settings";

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
] as const;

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
    // The space, which is never drawn, keeps a tile's texts apart where they are read as one, as
    // "Lb 1 V" (WCAG 2.5.3).
    svg(doc, "text", { y: 3 }, ` ${text}`),
  );
}

interface Before {
  tile: Tile;
  hp: number;
}

/**
 * A unit as the board draws it: its token with its hit points, wait, and status marks, and, given
 * where it stood before, its arrival or its hit.
 */
export function unitFigure(
  doc: Document,
  state: GameState,
  unit: UnitState,
  seat: Side,
  look: Look = "figures",
  before?: Before,
): SVGElement {
  const group = unitToken(doc, unit.type, unit.side, unit.facing, seat, look);
  if (before && (before.tile.x !== unit.x || before.tile.y !== unit.y)) {
    const from = place(before.tile, seat);
    const to = place(unit, seat);
    group.classList.add("is-arriving");
    group.setAttribute(
      "style",
      `--from: translate(${from.left - to.left}px, ${from.top - to.top}px)`,
    );
  } else if (before && before.hp > unit.hp) {
    group.classList.add("is-hit");
  }

  // The marks keep their spacing from the top of what is drawn, in either look.
  const top = tokenTop(look);
  const max = UNITS[unit.type].hp;
  if (max > 0) {
    const width = Math.round((28 * Math.max(0, unit.hp)) / max);
    const y = top - 9;
    group.append(
      svg(doc, "rect", { class: "hp-track", x: -14, y, width: 28, height: 4, rx: 1 }),
      svg(doc, "rect", { class: "hp-fill", x: -14, y, width, height: 4, rx: 1 }),
    );
  }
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
 * "e5: South Lancer, 38 of 38 hit points, facing north", then notes; with two-letter marks, or with
 * badges, "marked La 1" after the unit's name.
 */
function label(
  name: string,
  state: GameState,
  unit: UnitState | undefined,
  look: Look,
  notes: string[],
) {
  const parts: string[] = [];
  if (unit) {
    const marks = statusMarks(effects(state, unit.id));
    const badges = [
      ...(unit.wait > 0 ? [String(unit.wait)] : []),
      ...marks.map(({ mark }) => mark),
    ];
    const marked = marking(unit.type, look, badges);
    parts.push(unitName(unit), ...(marked ? [marked] : []));
    const max = UNITS[unit.type].hp;
    if (max > 0) parts.push(`${unit.hp} of ${max} hit points`);
    if (unit.facing) parts.push(`facing ${DIRECTION_NAMES[unit.facing]}`);
    if (unit.wait > 0) parts.push(`waiting ${unit.wait}`);
    parts.push(...marks.map(({ words }) => words));
  }
  parts.push(...notes);
  return parts.length > 0 ? `${name}: ${parts.join(", ")}` : name;
}

/**
 * The seat to draw the board from: South when both sides are played at this screen and the board
 * is set to stay, and otherwise the match's.
 */
export function boardSeat(match: Match, orientation: Settings["orientation"]): Side {
  return orientation === "fixed" && match.plays("north") && match.plays("south")
    ? "south"
    : match.seat;
}

/**
 * The isometric board, an ARIA grid of 109 focusable cells, drawn from `seat`, the match's own
 * unless given. `update` marks `goals`, the tiles a lesson's step asks for, and says whether it
 * turned the same match's board, as at one screen when the turn passes.
 */
export function createBoard(
  doc: Document,
  onActivate: (tile: Tile) => void,
): {
  element: SVGSVGElement;
  update(match: Match, seat?: Side, look?: Look, goals?: Tile[]): boolean;
  focus(): void;
} {
  const tiles = boardTiles();
  const grid = createGrid(doc, {
    tiles,
    ...viewBoxFor(tiles),
    label: "Board",
    className: "board",
    seat: "south",
    start: "f6",
    onActivate,
  });
  const { element, cells, focus } = grid;

  let before = new Map<string, Before>();
  let shown: Match | undefined;

  function update(
    match: Match,
    seat = match.seat,
    look: Look = "figures",
    goals: Tile[] = [],
  ): boolean {
    // A new game is drawn from its own seat at once, whichever seat the last game had.
    const swung = match === shown && seat !== grid.seat;
    grid.turn(seat);
    element.setAttribute("aria-label", `Board, seen from ${SIDE_NAMES[seat]}'s side`);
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
    const asked = new Set(goals.map(tileName));

    for (const [name, cell] of cells) {
      const unit = units.get(name);
      const on = lit.filter((highlight) => highlight.names.has(name));
      for (const highlight of lit)
        cell.element.classList.toggle(highlight.name, on.includes(highlight));
      const goal = asked.has(name);
      cell.element.classList.toggle("is-goal", goal);
      cell.marks.replaceChildren(
        ...on.map(({ pattern }) => highlight(doc, pattern)),
        ...(goal ? [goalMark(doc)] : []),
      );
      cell.piece.replaceChildren(
        ...(unit ? [unitFigure(doc, state, unit, seat, look, before.get(unit.id))] : []),
      );

      const isSelected = !!selected && unit === selected;
      const isAimed = name === aimed;
      cell.element.classList.toggle("is-selected", isSelected);
      cell.element.classList.toggle("is-aimed", isAimed);
      if (isSelected) cell.element.setAttribute("aria-selected", "true");
      else cell.element.removeAttribute("aria-selected");

      const notes = isSelected ? ["selected"] : [];
      if (isAimed && view.mode === "attack") notes.push("aimed at");
      const preview = unit && previews.get(unit.id);
      if (preview && selected) notes.push(describeForecast(selected, preview));
      notes.push(...on.map((highlight) => highlight.note));
      if (isAimed && view.mode === "move") notes.push("chosen, choose again to move here");
      if (goal) notes.push("the step's goal");
      cell.element.setAttribute("aria-label", label(name, state, unit, look, notes));
    }
    before = new Map(
      state.units.map((unit) => [unit.id, { tile: { x: unit.x, y: unit.y }, hp: unit.hp }]),
    );
    return swung;
  }

  return { element, update, focus };
}
