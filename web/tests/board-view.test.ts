import { attackableTiles, boardTiles, isTile, movableTiles, UNITS } from "@spirecrown/engine";
import type { Direction, Placement, Side, Tile } from "@spirecrown/engine";
import { describe, expect, it, vi } from "vitest";
import { boardSeat } from "../src/board-view";
import { hpWidth } from "../src/grid";
import { Match } from "../src/match";
import { SIDE_NAMES, UNIT_NAMES } from "../src/names";
import { parseTile, tileName } from "../src/notation";
import { blank, fakeAnimate } from "./board-helpers";
import { askForMenu, read } from "./dom-helpers";
import { scene, sceneLength } from "../src/scene";
import {
  aimedVolley,
  arena,
  confirming,
  DEFAULT_TEAM,
  HITS,
  KNIGHT,
  matchAt,
  newMatch,
  placeOf,
  unitOf,
} from "./helpers";

const ROW = '[role="row"]';
const WAYS: Record<Direction, string> = { N: "north", E: "east", S: "south", W: "west" };

/** A board drawn into a fresh document for this match. */
function drawn(match: Match) {
  const made = blank();
  made.board.update(match);
  return made;
}

/** A game with North to move, drawn for the one human, who plays `seat`: the other side is not played here. */
function seated(seat: Side, team: Placement[] = DEFAULT_TEAM) {
  const { match } = newMatch(team, team, "north", HITS, [seat]);
  return { match, ...drawn(match) };
}

/** Presses the arrows in turn, starting on f6: each reaches its tile, which alone is then tabbable. */
function walk({ cell, doc, key, tabbable }: ReturnType<typeof drawn>, steps: [string, string][]) {
  (cell("f6") as SVGElement).focus();
  for (const [arrow, expected] of steps) {
    key(doc.activeElement as Element, arrow);
    expect(doc.activeElement?.getAttribute("data-tile"), arrow).toBe(expected);
    expect(tabbable()).toEqual([doc.activeElement]);
  }
}

function first<T>(list: T[]): T {
  const [head] = list;
  if (head === undefined) throw new Error("expected at least one highlighted cell");
  return head;
}

function tiled(cells: Element[]): string[] {
  return cells.map((each) => each.getAttribute("data-tile") ?? "").sort();
}

function names(tiles: Tile[]): string[] {
  return tiles.map(tileName).sort();
}

/** The classes of a cell, or of anything drawn inside it, that name a pattern. */
function patternsOf(cell: Element): string {
  return [cell, ...cell.querySelectorAll("*")]
    .flatMap((each) => [...each.classList])
    .filter((name) => /pattern/i.test(name))
    .sort()
    .join(" ");
}

describe("board-view", () => {
  it("board-view: the board has 109 grid cells, one for each tile of the engine's board", () => {
    const { board, cells, doc } = drawn(newMatch(DEFAULT_TEAM, DEFAULT_TEAM).match);
    expect(cells()).toHaveLength(109);
    const expected: string[] = [];
    for (let x = 0; x <= 10; x++) {
      for (let y = 0; y <= 10; y++) if (isTile(x, y)) expected.push(tileName({ x, y }));
    }
    expect(tiled(cells())).toEqual(expected.sort());

    expect(board.element.ownerDocument).toBe(doc);
    expect(board.element.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(
      board.element.matches('[role="grid"]') || board.element.querySelector('[role="grid"]'),
    ).toBeTruthy();
  });

  it("board-view: each unit's label gives tile, side, name, hit points, facing, and wait", () => {
    const { match } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM);
    const { cell } = drawn(match);
    expect(match.state.units).toHaveLength(20);
    for (const unit of match.state.units) {
      const parts = [
        tileName(unit),
        SIDE_NAMES[unit.side],
        UNIT_NAMES[unit.type].name,
        `${unit.hp} of ${UNITS[unit.type].hp} hit points`,
      ];
      if (unit.facing) parts.push(`facing ${WAYS[unit.facing]}`);
      if (unit.wait > 0) parts.push(`waiting ${unit.wait}`);
      const label = cell(tileName(unit)).getAttribute("aria-label") ?? "";
      expect(label, unit.id).toMatch(new RegExp(parts.join(".*")));
    }
  });

  it("board-view: an empty tile's label names the tile alone", () => {
    const { cell } = drawn(newMatch(DEFAULT_TEAM, DEFAULT_TEAM).match);
    const label = cell("f6").getAttribute("aria-label") ?? "";
    expect(label).toContain("f6");
    expect(label).not.toMatch(/hit points/);
  });

  // Unit-figures plan, test 11: each unit stands as its figure on its side's base, with no glyph.
  it("board-view: each unit stands as its figure, on its side's base", () => {
    const { match } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM);
    const { cell } = drawn(match);
    for (const unit of match.state.units) {
      const at = cell(tileName(unit));
      const uses = at.querySelectorAll("use.figure");
      expect(uses, unit.id).toHaveLength(1);
      expect(uses[0]?.getAttribute("href"), unit.id).toMatch(
        new RegExp(`^#figure-${unit.type}-(front|back)$`),
      );
      const bases = at.querySelectorAll(".base");
      expect(bases, unit.id).toHaveLength(1);
      expect(bases[0]?.tagName, unit.id).toBe(unit.side === "north" ? "ellipse" : "path");
      expect(at.querySelector(".glyph"), unit.id).toBeNull();
    }
  });

  // Unit-figures plan, test 12: the two-letter marks are today's tokens.
  it("board-view: with two-letter marks, each token shows its glyph", () => {
    const { match } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM);
    const { board, cell } = drawn(match);
    board.update(match, match.seat, "letters");
    for (const unit of match.state.units) {
      const at = cell(tileName(unit));
      expect(at.textContent, unit.id).toContain(UNIT_NAMES[unit.type].glyph);
      expect(at.querySelector("use"), unit.id).toBeNull();
    }
  });

  it("board-view: a unit that moves is relabeled on its new tile and not on its old one", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    const { board, cell } = drawn(match);
    match.activate({ x: 5, y: 4 });
    match.activate({ x: 5, y: 5 });
    board.update(match);
    expect(cell("f6").getAttribute("aria-label")).toContain(UNIT_NAMES.knight.name);
    expect(cell("f5").getAttribute("aria-label")).not.toContain(UNIT_NAMES.knight.name);
  });

  // Own-side-down plan, test 1. Decision: "The arrow keys follow the screen. [...] From South's
  // seat, Up is north, as today." At one screen with South to move, the seat is South's.
  it("board-view: from South's seat, the arrow keys move by board direction as the screen shows it", () => {
    const south = drawn(newMatch(DEFAULT_TEAM, DEFAULT_TEAM, "south").match);
    const { cells, doc, tabbable } = south;
    expect(doc.querySelector('[role="grid"]')?.getAttribute("tabindex")).toBe("-1");
    expect(tabbable()).toHaveLength(1);
    expect(cells().filter((each) => each.getAttribute("tabindex") === "-1")).toHaveLength(108);

    walk(south, [
      ["ArrowUp", "f5"],
      ["ArrowRight", "g5"],
      ["ArrowDown", "g6"],
      ["ArrowLeft", "f6"],
    ]);
  });

  it("board-view: a click, Enter, or Space on a cell activates its tile", () => {
    const { cell, activated, dom, key } = drawn(newMatch(DEFAULT_TEAM, DEFAULT_TEAM).match);
    cell("e3").dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    key(cell("g5"), "Enter");
    key(cell("c7"), " ");
    expect(activated).toEqual([parseTile("e3"), parseTile("g5"), parseTile("c7")]);
  });

  // Touch pass: a press held on a tile is a slow tap, not a call for the browser's menu.
  it("board-view: a finger held on the board opens no menu, and Shift+F10 still does", () => {
    const { cell } = drawn(newMatch(DEFAULT_TEAM, DEFAULT_TEAM).match);
    expect(askForMenu(cell("e3"))).toBe(false);
    expect(askForMenu(cell("e3"), "key")).toBe(true);
  });

  it("board-view: the highlighted cells match the match's view and carry a pattern class, not color alone", () => {
    const { match } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM);
    const { board, cells } = drawn(match);
    const state = match.state;
    const lit = (name: string) => cells().filter((each) => each.classList.contains(name));

    match.activate({ x: 4, y: 2 });
    board.update(match);
    expect(tiled(lit("is-move"))).toEqual(names(movableTiles(state, "n7")));
    expect(lit("is-target")).toHaveLength(0);
    const movePattern = patternsOf(first(lit("is-move")));

    match.setMode("attack");
    board.update(match);
    expect(lit("is-move")).toHaveLength(0);
    expect(tiled(lit("is-target"))).toEqual(names(attackableTiles(state, "n7")));
    const targetPattern = patternsOf(first(lit("is-target")));

    expect(movePattern).not.toBe("");
    expect(targetPattern).not.toBe("");
    expect(movePattern).not.toBe(targetPattern);
    for (const each of lit("is-target")) expect(patternsOf(each)).toBe(targetPattern);
  });

  it("board-view: the aimed area is highlighted on its own cells, with a pattern", () => {
    const { match } = aimedVolley();
    const { cells } = drawn(match);
    const area = cells().filter((each) => each.classList.contains("is-area"));
    expect(tiled(area)).toEqual(names(match.view().area));
    expect(area.length).toBeGreaterThan(1);
    for (const each of area) expect(patternsOf(each)).not.toBe("");
  });

  // Aim-explainer plan, test 33. Decision: "The board's tile names keep the short forecast ("60%
  // chance, 17 damage"); the working is only in the panel."
  it("board-view: a tile's name keeps the short forecast, without the working", () => {
    const { match } = aimedVolley();
    const { cell } = drawn(match);
    const { previews } = match.view();
    expect(previews).toHaveLength(2);
    for (const { unit, damage } of previews) {
      const name = cell(tileName(unitOf(match.state, unit))).getAttribute("aria-label") ?? "";
      expect(name).toContain("chance");
      expect(name).toContain(`${damage} damage`);
      expect(name).not.toMatch(/Block|Why/);
    }
  });
});

describe("board-view: review fixes", () => {
  // Animation plan: the stage stands in for the moving token, and "a different match finishes
  // the stage".
  it("board-view: a new game is drawn fresh, with no token walking in from the last game", () => {
    const old = newMatch(KNIGHT, KNIGHT).match;
    const { board, doc, dom } = blank({ pace: () => 1 });
    fakeAnimate(dom.window);
    board.update(old);
    old.activate({ x: 5, y: 4 });
    old.activate({ x: 5, y: 5 });
    board.update(old);
    expect(doc.querySelectorAll(".actor")).toHaveLength(1);
    board.update(newMatch(KNIGHT, KNIGHT).match);
    expect(doc.querySelectorAll(".actor, .is-staged")).toHaveLength(0);
  });

  it("board-view: a held Enter activates once", () => {
    const { dom, cell, activated } = drawn(newMatch(DEFAULT_TEAM, DEFAULT_TEAM).match);
    const target = cell("f6");
    for (const repeat of [false, true, true]) {
      target.dispatchEvent(
        new dom.window.KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true }),
      );
    }
    expect(activated).toHaveLength(1);
  });
});

describe("board-view: a computer opponent", () => {
  // Review: the grid is not marked busy, which could hide it from screen readers; a class frames it.
  it("board-view: the board is framed on the computer's turn, and never marked busy", () => {
    const { match } = newMatch(KNIGHT, KNIGHT, "south", undefined, ["north"]);
    const { board } = drawn(match);
    expect(board.element.classList.contains("is-waiting")).toBe(true);
    match.play({ type: "pass" });
    board.update(match);
    expect(board.element.classList.contains("is-waiting")).toBe(false);
    expect(board.element.hasAttribute("aria-busy")).toBe(false);
  });

  // Review: focus that fell to the page when the turn passed goes back to the board.
  it("board-view: focus() puts the focus on the one tabbable cell", () => {
    const { doc, board } = drawn(newMatch(KNIGHT, KNIGHT).match);
    board.focus();
    expect(doc.activeElement?.getAttribute("tabindex")).toBe("0");
    expect(doc.activeElement?.getAttribute("role")).toBe("gridcell");
  });
});

describe("board-view: accessibility review", () => {
  // Review (2.5.3): text on a tile is in its name, so the glyph is named only when it shows.
  // Unit-figures plan, test 18.
  it("board-view: a tile's name holds the glyph only when the token shows it", () => {
    const { match } = newMatch(DEFAULT_TEAM, [{ type: "beast-rider", x: 5, y: 4 }]);
    const { board, cell } = drawn(match);
    const lancer = match.state.units.find((unit) => unit.type === "beast-rider");
    if (!lancer) throw new Error("no Lancer");
    const name = () => cell(tileName(lancer)).getAttribute("aria-label") ?? "";
    expect(name()).toContain("South Lancer, 38 of 38");
    expect(name()).not.toContain("marked");
    board.update(match, match.seat, "letters");
    expect(name()).toContain("Lancer, marked La");
  });

  it("board-view: a waiting unit's tile name has the wait badge's number", () => {
    // Some units of the default team start the game waiting.
    const { match } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM);
    const { board, cell } = drawn(match);
    const waiting = match.state.units.filter((unit) => unit.wait > 0);
    expect(waiting.length).toBeGreaterThan(0);
    const name = (unit: (typeof waiting)[number]) =>
      cell(tileName(unit)).getAttribute("aria-label") ?? "";
    for (const unit of waiting) expect(name(unit), unit.id).toContain(`marked ${unit.wait}`);
    board.update(match, match.seat, "letters");
    for (const unit of waiting) {
      expect(name(unit), unit.id).toContain(`marked ${UNIT_NAMES[unit.type].glyph} ${unit.wait}`);
    }
  });
});

describe("board-view: figures", () => {
  /** The `use` that draws a unit's figure, after the board is drawn from `seat`. */
  function figureOf(match: Match, seat: Side): Element {
    const { board, cell } = drawn(match);
    board.update(match, seat);
    const unit = match.state.units.find((each) => each.id === "n1");
    const use = unit && cell(tileName(unit)).querySelector("use.figure");
    if (!use) throw new Error("no figure");
    return use;
  }

  /** North's knight at f5, facing south unless turned. */
  function knight(direction?: Direction): Match {
    const { match } = newMatch(KNIGHT, KNIGHT, "north");
    if (direction) match.play({ type: "face", unit: "n1", direction });
    return match;
  }

  // Unit-figures plan, test 13: the view and the mirror follow `turned(facing, seat)`.
  it("board-view: a figure shows its front or back, mirrored or not, as the screen shows its facing", () => {
    const cases: [Direction | undefined, Side, string, string | null][] = [
      [undefined, "south", "#figure-knight-front", "scale(-1 1)"],
      [undefined, "north", "#figure-knight-back", null],
      ["E", "south", "#figure-knight-front", null],
      ["W", "south", "#figure-knight-back", "scale(-1 1)"],
    ];
    for (const [direction, seat, href, transform] of cases) {
      const use = figureOf(knight(direction), seat);
      const where = `${direction ?? "S"} from ${seat}`;
      expect(use.getAttribute("href"), where).toBe(href);
      expect(use.getAttribute("transform"), where).toBe(transform);
    }
  });

  // Unit-figures plan, test 14.
  it("board-view: a unit that never faces shows its front and no arrow", () => {
    const { match } = newMatch(
      [
        { type: "lightning-ward", x: 5, y: 4 },
        { type: "knight", x: 4, y: 4 },
      ],
      KNIGHT,
    );
    const { cell } = drawn(match);
    const spire = cell("f5");
    expect(spire.querySelector("use")?.getAttribute("href")).toBe("#figure-lightning-ward-front");
    expect(spire.querySelector("use")?.hasAttribute("transform")).toBe(false);
    expect(spire.querySelector(".facing")).toBeNull();
  });

  // Unit-figures plan, test 15: a unit facing away stands in front of its own arrow otherwise.
  it("board-view: the facing arrow is drawn over the figure", () => {
    const { cell } = drawn(knight());
    const drawnInOrder = [...cell("f5").querySelectorAll(".token > *")];
    const figure = drawnInOrder.findIndex((each) => each.matches("use.figure"));
    const arrow = drawnInOrder.findIndex((each) => each.matches("polygon.facing"));
    expect(figure).toBeGreaterThanOrEqual(0);
    expect(arrow).toBeGreaterThan(figure);
  });

  // Unit-figures plan, test 16. North's Aegis Spire bars its knight (a status badge) and then waits.
  it("board-view: the hit points and badges sit above what is drawn", () => {
    const { match } = newMatch(
      [
        { type: "knight", x: 5, y: 4 },
        { type: "barrier-ward", x: 5, y: 3 },
      ],
      KNIGHT,
    );
    match.play({ type: "attack", unit: "n2", target: { x: 5, y: 4 } });
    const { board, cell } = drawn(match);
    const expected = [
      ["figures", "-51", "-62)", "translate(15 -40)"],
      ["letters", "-41", "-52)", "translate(15 -30)"],
    ] as const;
    for (const [look, bar, status, wait] of expected) {
      board.update(match, match.seat, look);
      const knightCell = cell("f5");
      const wardCell = cell("f4");
      expect(knightCell.querySelector(".hp-track")?.getAttribute("y"), look).toBe(bar);
      const badge = knightCell.querySelector(".status")?.getAttribute("transform") ?? "";
      expect(badge.endsWith(status), `${look}: ${badge}`).toBe(true);
      expect(wardCell.querySelector(".wait")?.getAttribute("transform"), look).toBe(wait);
    }
  });

  // Unit-figures plan, test 17: the box from 32 units to each side, 69 above, and 22 below.
  it("board-view: the board's top row and its badges fit inside the viewBox", () => {
    const { board, cells } = drawn(newMatch(DEFAULT_TEAM, DEFAULT_TEAM).match);
    expect(board.element.getAttribute("viewBox")).toBe("-300 -40 600 352");
    const [left = NaN, top = NaN, width = NaN, height = NaN] = (
      board.element.getAttribute("viewBox") ?? ""
    )
      .split(" ")
      .map(Number);
    for (const each of cells()) {
      const at = placeOf(each);
      const name = each.getAttribute("data-tile");
      expect(at.left - 32, name ?? "").toBeGreaterThanOrEqual(left);
      expect(at.left + 32, name ?? "").toBeLessThanOrEqual(left + width);
      expect(at.top - 69, name ?? "").toBeGreaterThanOrEqual(top);
      expect(at.top + 22, name ?? "").toBeLessThanOrEqual(top + height);
    }
  });
});

describe("board-view: own side down", () => {
  const opposite = (side: Side): Side => (side === "north" ? "south" : "north");

  // Own-side-down plan, test 2. Decision: "From North's seat, Up is south." What the player sees:
  // "From North's seat, Up from f6 reaches f7."
  it("board-view: from North's seat, Up goes south, Right west, Down north, and Left east", () => {
    walk(drawn(newMatch(DEFAULT_TEAM, DEFAULT_TEAM, "north").match), [
      ["ArrowUp", "f7"],
      ["ArrowRight", "e7"],
      ["ArrowDown", "e6"],
      ["ArrowLeft", "f6"],
    ]);
  });

  // Own-side-down plan, test 3. Decision: "The board is turned by laying each tile out at the
  // opposite tile's place, (10 − x, 10 − y)."
  it("board-view: from North's seat each tile is drawn where the opposite tile is drawn from South's", () => {
    const north = seated("north");
    const south = seated("south");
    for (const { x, y } of boardTiles()) {
      const name = tileName({ x, y });
      const across = tileName({ x: 10 - x, y: 10 - y });
      expect(placeOf(north.cell(name)), name).toEqual(placeOf(south.cell(across)));
    }
    // The middle tile is its own opposite.
    expect(placeOf(north.cell("f6"))).toEqual(placeOf(south.cell("f6")));
  });

  // Own-side-down plan, test 4. Decision: "The board is drawn from one seat at a time. That seat
  // is [...] the player's side against the computer". The South case is the roadmap's "A South
  // player sees their units at the bottom", checked while North is to move.
  it("board-view: the seat's own units are drawn lower on the screen than the other side's", () => {
    for (const seat of ["south", "north"] as const) {
      const { match, cell } = seated(seat);
      const meanTop = (side: Side) => {
        const tops = match.state.units
          .filter((unit) => unit.side === side)
          .map((unit) => placeOf(cell(tileName(unit))).top);
        return tops.reduce((sum, top) => sum + top, 0) / tops.length;
      };
      expect(meanTop(seat), seat).toBeGreaterThan(meanTop(opposite(seat)));
    }
  });

  // Own-side-down plan, test 5. Decision: "Tile names never change. From either seat, f6 is f6,
  // and a South Vanguard is still a South Vanguard". The grid's name says which side it is seen from.
  it("board-view: every tile's name and label are the same from both seats", () => {
    const north = seated("north");
    const south = seated("south");
    const labels = ({ cells }: typeof north) =>
      Object.fromEntries(
        cells().map((each): [string, string] => [
          each.getAttribute("data-tile") ?? "",
          each.getAttribute("aria-label") ?? "",
        ]),
      );
    expect(Object.keys(labels(north))).toHaveLength(109);
    expect(labels(north)).toEqual(labels(south));
    // "Each cell's name still begins with its tile name."
    for (const [name, label] of Object.entries(labels(north))) {
      expect(label.startsWith(name), name).toBe(true);
    }
    expect(north.gridName()).toBe("Board, seen from North's side");
    expect(south.gridName()).toBe("Board, seen from South's side");
  });

  // Own-side-down plan, test 6. Decision: "The grid's rows and columns follow the screen too.
  // From North's seat the DOM order is reversed [...] `aria-colindex` is `x + 1` from South's
  // seat and `11 − x` from North's seat."
  it("board-view: rows and columns are numbered and ordered as the screen shows them", () => {
    for (const [seat, farthest, row, column] of [
      ["south", "c1", "3", "5"],
      ["north", "i11", "9", "7"],
    ] as const) {
      const { board, cells, cell } = seated(seat);
      expect(cells()[0]?.getAttribute("data-tile"), seat).toBe(farthest);
      expect(cell("e3").closest(ROW)?.getAttribute("aria-rowindex"), seat).toBe(row);
      expect(cell("e3").getAttribute("aria-colindex"), seat).toBe(column);
      const rows = [...board.element.querySelectorAll(ROW)];
      expect(
        rows.map((each) => each.getAttribute("aria-rowindex")),
        seat,
      ).toEqual(Array.from({ length: 11 }, (_, index) => String(index + 1)));
    }
  });

  // Own-side-down plan, test 7. Decision: "At one screen the board turns as soon as the turn
  // passes". board-view.ts: update returns "`true` when this update turned a board that had
  // already been drawn from the other seat, and `false` on the first update and whenever the seat
  // is unchanged."
  it("board-view: at one screen the board turns when the turn passes, and update says so", () => {
    const { board, gridName } = blank();
    const { match } = newMatch(KNIGHT, KNIGHT, "north");
    // The grid starts from South's seat, so this first update turns it, and still says false.
    expect(board.update(match)).toBe(false);
    expect(gridName()).toBe("Board, seen from North's side");
    match.endTurn();
    expect(board.update(match)).toBe(true);
    expect(gridName()).toBe("Board, seen from South's side");
    expect(board.update(match)).toBe(false);
  });

  // Own-side-down plan, test 8. Decision: "The focus stays on the same tile when the board turns.
  // [...] The tab stop stays on the same tile." (WCAG 2.4.3)
  it("board-view: the focused tile keeps the focus and the tab stop when the board turns", () => {
    const { match } = newMatch(KNIGHT, KNIGHT, "north");
    const { board, cell, doc, tabbable } = drawn(match);
    (cell("e3") as SVGElement).focus();
    expect(doc.activeElement).toBe(cell("e3"));
    match.endTurn();
    board.update(match);
    expect(doc.activeElement).toBe(cell("e3"));
    expect(tabbable()).toEqual([cell("e3")]);
  });

  // Own-side-down plan, test 9. grid.ts: "the arrow points along `turned(facing, seat)`", and in
  // the compass "each spoke `way` points along `turned(way, seat)`". On screen, north runs up and
  // to the right from South's seat, and down and to the left from North's.
  it("board-view: the facing arrow and the rose point as the screen shows them from the seat", () => {
    for (const [seat, across, down] of [
      ["south", 1, -1],
      ["north", -1, 1],
    ] as const) {
      const { match, board, cell } = seated(seat, KNIGHT);
      const unit = match.state.units.find((each) => each.facing === "N");
      if (!unit) throw new Error("no unit faces north");
      const arrow = cell(tileName(unit)).querySelector(".facing");
      const [tip] = (arrow?.getAttribute("points") ?? "").split(" ");
      const [left, top] = (tip ?? "").split(",").map(Number);
      expect([Math.sign(left ?? NaN), Math.sign(top ?? NaN)], `${seat}: arrow`).toEqual([
        across,
        down,
      ]);

      const spoke = board.element.querySelector("line.way-N");
      const end = ["x2", "y2"].map((each) => Math.sign(Number(spoke?.getAttribute(each) ?? NaN)));
      expect(end, `${seat}: rose`).toEqual([across, down]);
    }
  });

  // Own-side-down plan, test 10, as the animation plan draws a move: the stand-in walks from its
  // old tile's place on screen, seen from the seat. North's knight steps from f5 to f6.
  it("board-view: a unit moving from North's seat walks from its old tile's place on screen", () => {
    for (const seat of ["north", "south"] as const) {
      const { match } = newMatch(KNIGHT, KNIGHT, "north", HITS, [seat]);
      const { board, cell, dom } = blank({ pace: () => 1 });
      const calls = fakeAnimate(dom.window);
      vi.useFakeTimers();
      board.update(match);
      expect(match.play({ type: "move", unit: "n1", to: { x: 5, y: 5 } })).toBe(true);
      board.update(match);
      vi.advanceTimersByTime(0);
      vi.useRealTimers();
      const walk = calls.find(({ element }) => element.matches(".actor"));
      const home = walk?.element.closest('[role="gridcell"]');
      const start = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(
        String(walk?.keyframes[0]?.transform),
      );
      if (!home || !start) throw new Error(`${seat}: the knight did not walk`);
      const at = placeOf(home);
      expect({ left: at.left + Number(start[1]), top: at.top + Number(start[2]) }, seat).toEqual(
        placeOf(cell("f5")),
      );
    }
  });

  // Review: the page first draws a game at one screen with North to move, behind the new-game
  // dialog. A new game as South then starts from South's seat, but no turn passed at one screen.
  it("board-view: a new game from the other seat is not reported as the board turning", () => {
    const { board, gridName } = blank();
    board.update(newMatch(DEFAULT_TEAM, DEFAULT_TEAM, "north").match);
    const { match } = newMatch(KNIGHT, KNIGHT, "north", HITS, ["south"]);
    expect(board.update(match)).toBe(false);
    expect(gridName()).toBe("Board, seen from South's side");
  });

  // Review: the rose was built twice at start-up. It is built once, and the board's turns redraw
  // its spokes.
  it("board-view: the board has one rose, and turning it redraws the spokes in place", () => {
    const { match } = newMatch(KNIGHT, KNIGHT, "north");
    const { board } = drawn(match);
    const roses = () => [...board.element.querySelectorAll(".compass")];
    const [rose] = roses();
    expect(roses()).toHaveLength(1);
    match.endTurn();
    board.update(match);
    expect(roses()).toEqual([rose]);
    expect(rose?.querySelectorAll("line")).toHaveLength(4);
  });
  // Tutorial plan: the tiles a step asks for get a mark the board uses for nothing else, and their
  // label gains "the step's goal". Review: a dashed ring was the focus ring's shape, so the mark
  // is four corner brackets, where the focus ring and the selection run all the way round.
  it("board-view: goal tiles get corner brackets, a shape no other mark has, and the step's goal in their label", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    // A unit selected and in move mode, so the other marks are drawn too.
    match.activate({ x: 5, y: 4 });
    const { board, cells, cell } = drawn(match);
    const f6 = parseTile("f6") as Tile;
    board.update(match, match.seat, "figures", [f6]);
    const goal = cell("f6");
    expect(goal.classList.contains("is-goal")).toBe(true);
    expect(goal.querySelectorAll(".goal-mark")).toHaveLength(1);
    // Four open brackets, where the focus ring is one closed diamond, drawn dashed.
    expect(goal.querySelector(".focus-ring")?.tagName).toBe("polygon");
    const mark = goal.querySelector(".goal-mark")?.getAttribute("d") ?? "";
    expect(mark.match(/M/g)).toHaveLength(4);
    expect(mark).not.toMatch(/Z/i);
    expect(read("src/play.css")).toMatch(/\.goal-mark \{[^}]*stroke: var\(--ring\)/);
    expect(read("src/play.css")).not.toMatch(/\.goal-mark \{[^}]*stroke-dasharray/);
    expect(goal.getAttribute("aria-label")).toMatch(/, the step's goal$/);
    const others = cells().filter((each) => each !== goal);
    expect(others.filter((each) => each.classList.contains("is-goal"))).toEqual([]);
    expect(others.filter((each) => each.querySelector(".goal-mark"))).toEqual([]);
    expect(
      others.filter((each) => /the step's goal/.test(each.getAttribute("aria-label") ?? "")),
    ).toEqual([]);
    // The move dots are drawn as highlights, not as goal marks.
    expect(board.element.querySelectorAll(".marks .highlight").length).toBeGreaterThan(0);

    board.update(match);
    expect(board.element.querySelectorAll(".goal-mark, .is-goal")).toHaveLength(0);
  });
});

describe("board-view: settings", () => {
  it("board-view: a fixed board at one screen stays from South's seat", () => {
    const { match } = newMatch(KNIGHT, KNIGHT, "north");
    expect(boardSeat(match, "fixed")).toBe("south");
    expect(boardSeat(match, "turns")).toBe("north");
    const computer = newMatch(KNIGHT, KNIGHT, "south", HITS, ["north"]).match;
    expect(boardSeat(computer, "fixed")).toBe("north");

    const { board, gridName } = blank();
    board.update(match, "south");
    expect(gridName()).toBe("Board, seen from South's side");
    match.endTurn();
    expect(board.update(match, "south")).toBe(false);
    expect(gridName()).toBe("Board, seen from South's side");
  });

  it("board-view: a move being confirmed is ringed and named", () => {
    const { match } = confirming();
    const { cell } = drawn(match);
    expect(cell("f6").classList.contains("is-aimed")).toBe(true);
    expect(cell("f6").getAttribute("aria-label")).toMatch(/chosen, choose again to move here$/);
    expect(cell("f6").getAttribute("aria-label")).not.toContain("aimed at");
  });

  // A move's empty tile had the selected unit's solid ring, so the two looked alike.
  it("board-view: a move being confirmed has the dashed ring of an aimed attack, the unit a solid one", () => {
    const { match } = confirming();
    const { doc, cell } = drawn(match);
    const style = doc.createElement("style");
    style.textContent = read("src/board.css");
    doc.head.append(style);
    const dashes = (tile: string) =>
      doc.defaultView
        ?.getComputedStyle(cell(tile).querySelector(".tile") as Element)
        .getPropertyValue("stroke-dasharray");
    expect(dashes("f6")).toBe("5 3");
    expect(cell("f5").classList.contains("is-selected")).toBe(true);
    expect(dashes("f5")).toBe("none");
  });
});

describe("board-view: animation", () => {
  // Animation plan, decision: at one screen the board "turns once the animation ends".
  it("board-view: at one screen the board turns once the animation ends", () => {
    vi.useFakeTimers();
    const { match } = newMatch(KNIGHT, KNIGHT, "north");
    const turns: boolean[] = [];
    const { board, dom, gridName } = blank({
      pace: () => 1,
      onIdle: () => turns.push(board.update(match)),
    });
    fakeAnimate(dom.window);
    board.update(match);
    match.endTurn();
    expect(board.update(match)).toBe(false);
    expect(gridName()).toBe("Board, seen from North's side");
    expect(board.moving).toBe(true);
    const last = match.last;
    if (!last) throw new Error("the pass was not kept");
    vi.advanceTimersByTime(sceneLength(scene(last.before, last.events, last.after)));
    vi.useRealTimers();
    expect(turns).toEqual([true]);
    expect(gridName()).toBe("Board, seen from South's side");
  });

  // Review: the panel ordered the rose for the next player while the board, and the arrow keys
  // with it, still showed the last one's side, so the page now reads the seat from the board.
  it("board-view: the board says which seat it is drawn from while the animation plays", () => {
    vi.useFakeTimers();
    const { match } = newMatch(KNIGHT, KNIGHT, "north");
    const { board, dom } = blank({ pace: () => 1 });
    fakeAnimate(dom.window);
    board.update(match);
    expect(board.seat).toBe("north");
    match.endTurn();
    board.update(match);
    expect(board.moving).toBe(true);
    expect(board.seat).toBe("north");
    const last = match.last;
    if (!last) throw new Error("the pass was not kept");
    vi.advanceTimersByTime(sceneLength(scene(last.before, last.events, last.after)));
    vi.useRealTimers();
    board.update(match);
    expect(board.seat).toBe("south");
  });

  // Animation plan, decision: "A living unit's hit-point bar is never empty".
  it("board-view: a living unit's bar is never empty", () => {
    const { match } = matchAt(arena([["dragon-tyrant", 5, 5, { hp: 1 }]], [["knight", 2, 10]]));
    const { cell } = drawn(match);
    expect(cell("f6").querySelector(".hp-fill")?.getAttribute("width")).toBe("1");
    expect(hpWidth(0, 68)).toBe(0);
    expect(hpWidth(68, 68)).toBe(28);
  });

  it("board-view: a focus draws a still, dashed tether from the caster to each unit it holds", () => {
    const held = arena(
      [["enchantress", 5, 5, { focus: { kind: "paralyze", targets: ["s1", "s2"] } }]],
      [
        ["knight", 5, 6],
        ["knight", 4, 5],
        ["knight", 2, 10],
      ],
    );
    const { board } = drawn(matchAt(held).match);
    const lines = [...board.element.querySelectorAll(".overlay .tethers line.tether")];
    expect(lines.map((line) => line.getAttribute("data-tether"))).toEqual(["n1>s1", "n1>s2"]);
    expect(lines[0]?.closest('[aria-hidden="true"]')).not.toBeNull();
  });
});

describe("board-view: a spectator", () => {
  // Spectate review: a spectator's match is always locked, but its board still reads a unit.
  it("board-view: a spectator's board is never framed as waiting", () => {
    const match = new Match({
      north: KNIGHT,
      south: KNIGHT,
      first: "north",
      humans: [],
      send: () => {},
    });
    const { board } = drawn(match);
    expect(match.locked).toBe(true);
    expect(board.element.classList.contains("is-waiting")).toBe(false);
  });

  // A spectator has no side, so the board would turn with every turn as at one screen.
  it("board-view: a spectator's board is drawn from South's seat whoever moves", () => {
    const match = new Match({
      north: KNIGHT,
      south: KNIGHT,
      first: "north",
      humans: [],
      send: () => {},
    });
    expect(match.state.toMove).toBe("north");
    expect(boardSeat(match, "turns")).toBe("south");
    expect(drawn(match).gridName()).toBe("Board, seen from South's side");
  });

  // Spectate plan: North is at the top until the spectator flips the board; a player can't flip.
  it("board-view: a spectator's flip turns the board to North's seat and back", () => {
    const watched = new Match({
      north: KNIGHT,
      south: KNIGHT,
      first: "north",
      humans: [],
      send: () => {},
    });
    watched.flip();
    expect(watched.isFlipped).toBe(true);
    expect(boardSeat(watched, "turns")).toBe("north");
    expect(drawn(watched).gridName()).toBe("Board, seen from North's side");
    watched.flip();
    expect(boardSeat(watched, "turns")).toBe("south");
    const played = new Match({
      north: KNIGHT,
      south: KNIGHT,
      first: "north",
      humans: ["south"],
      send: () => {},
    });
    played.flip();
    expect(played.isFlipped).toBe(false);
    expect(boardSeat(played, "turns")).toBe("south");
  });
});
