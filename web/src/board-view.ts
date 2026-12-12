import { boardTiles, effects, unitIn, UNITS } from "@spirecrown/engine";
import type { GameState, Side, Tile, UnitState } from "@spirecrown/engine";
import { svg } from "./dom";
import {
  createGrid,
  goalMark,
  highlight,
  hpWidth,
  tetherLine,
  tokenTop,
  unitToken,
  viewBoxFor,
} from "./grid";
import type { Match, MatchView } from "./match";
import { DIRECTION_NAMES, marking, SIDE_NAMES, statusMarks, unitName } from "./names";
import { describeForecast } from "./log";
import { tileName } from "./notation";
import { tethers } from "./scene";
import type { Look, Settings } from "./settings";
import { createStage, motionPace } from "./stage";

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
  if (max > 0) {
    const width = hpWidth(unit.hp, max);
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
 * A dashed line from each caster to every unit its focus holds, from middle to middle, hidden while
 * the board's animation draws it in. It is decoration over what the cells' names say.
 */
function tetherLines(
  doc: Document,
  state: GameState,
  seat: Side,
  look: Look,
  staged: (key: string) => boolean,
): SVGLineElement[] {
  return tethers(state).map(({ caster, target, key }) => {
    const line = tetherLine(doc, caster, target, seat, look);
    line.setAttribute("data-tether", key);
    line.classList.toggle("is-staged", staged(key));
    return line;
  });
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
 *
 * It always draws the state after the last command. When that command is the next one after the
 * last drawn, and `pace` is above 0, the stage plays it over the board; `onIdle` is called when it
 * has finished on its own, so that the page can draw what waited for it.
 */
export function createBoard(
  doc: Document,
  onActivate: (tile: Tile) => void,
  options: { pace?: () => number; onIdle?: () => void } = {},
): {
  element: SVGSVGElement;
  update(match: Match, seat?: Side, look?: Look, goals?: Tile[]): boolean;
  focus(): void;
  readonly moving: boolean;
  /** The seat the board is drawn from just now, which waits for the animation to turn. */
  readonly seat: Side;
  idle(): Promise<void>;
} {
  const tiles = boardTiles();
  const { pace = () => motionPace(doc), onIdle = () => {} } = options;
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
  const drawnTethers = svg(doc, "g", { class: "tethers" });
  grid.overlay.append(drawnTethers);

  let shown: Match | undefined;
  /** The number of the last command drawn, and the look and state the stage plays in. */
  let drawn = 0;
  let staged: { look: Look; state: GameState } | null = null;
  let look: Look = "figures";
  let updating = false;

  const stage = createStage(doc, {
    cells,
    overlay: grid.overlay,
    seat: () => grid.seat,
    look: () => look,
    draw: (state, unit) => unitFigure(doc, state, unit, grid.seat, look),
    // The board already shows the end state: it only stops hiding what the stage stood in for.
    // During an update the board is being drawn anyway, so the page isn't asked to draw it again.
    onIdle: () => {
      for (const hidden of element.querySelectorAll(".is-staged")) {
        hidden.classList.remove("is-staged");
      }
      if (!updating) onIdle();
    },
  });

  function update(
    match: Match,
    seat = match.seat,
    chosen: Look = "figures",
    goals: Tile[] = [],
  ): boolean {
    updating = true;
    try {
      return draw(match, seat, chosen, goals);
    } finally {
      updating = false;
    }
  }

  /** Plays the next command over the board, or ends what plays when anything else changed. */
  function animate(match: Match): void {
    const { last } = match;
    const speed = pace();
    if (last && last.number === drawn + 1 && last.after === match.state && speed > 0) {
      stage.play(last.before, last.events, last.after, speed);
      staged = { look, state: match.state };
    } else if (
      stage.playing &&
      (staged?.state !== match.state || staged.look !== look || speed === 0)
    ) {
      stage.finish();
    }
    drawn = last?.number ?? 0;
  }

  function draw(match: Match, seat: Side, chosen: Look, goals: Tile[]): boolean {
    look = chosen;
    // A new game reuses the unit ids, so nothing carries over from the last one, and it is drawn
    // from its own seat at once, whichever seat the last game had.
    if (match !== shown) {
      stage.finish();
      drawn = match.last?.number ?? 0;
    } else {
      animate(match);
    }
    // The board keeps its seat while the stage plays, so a command is seen from where it was made.
    const swung = match === shown && seat !== grid.seat && !stage.playing;
    if (!stage.playing) grid.turn(seat);
    shown = match;
    const from = grid.seat;
    element.setAttribute("aria-label", `Board, seen from ${SIDE_NAMES[from]}'s side`);
    // A spectator's match is always locked, yet its board takes a click to read a unit.
    element.classList.toggle("is-waiting", match.locked && !match.watching);
    const { state } = match;
    const view = match.view();
    const units = new Map(state.units.map((unit) => [tileName(unit), unit]));
    const previews = new Map(view.previews.map((preview) => [preview.unit, preview]));
    const lit = HIGHLIGHTS.map((highlight) => ({
      ...highlight,
      names: new Set(highlight.tiles(view).map(tileName)),
    }));
    const selected = unitIn(state, view.selected);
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
        ...(unit ? [unitFigure(doc, state, unit, from, look, stage.holds(unit.id))] : []),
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
    drawnTethers.replaceChildren(...tetherLines(doc, state, from, look, stage.holds));
    return swung;
  }

  return {
    element,
    update,
    focus,
    get moving() {
      return stage.playing;
    },
    get seat() {
      return grid.seat;
    },
    idle: () => stage.idle(),
  };
}
