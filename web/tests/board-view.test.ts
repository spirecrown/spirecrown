import { attackableTiles, isTile, movableTiles, UNITS } from "@spirecrown/engine";
import type { Direction, Tile } from "@spirecrown/engine";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { createBoard } from "../src/board-view";
import type { Match } from "../src/match";
import { SIDE_NAMES, UNIT_NAMES } from "../src/names";
import { parseTile, tileName } from "../src/notation";
import { aimedVolley, DEFAULT_TEAM, KNIGHT, newMatch } from "./helpers";

const CELL = '[role="gridcell"]';
const WAYS: Record<Direction, string> = { N: "north", E: "east", S: "south", W: "west" };

/** A board drawn into a fresh document, and the tiles its cells have reported. */
function drawn(match: Match) {
  const dom = new JSDOM("<!doctype html><body></body>");
  const doc = dom.window.document;
  const activated: Tile[] = [];
  const board = createBoard(doc, (tile) => activated.push(tile));
  doc.body.append(board.element);
  board.update(match);
  const cells = () => [...board.element.querySelectorAll(CELL)];
  const cell = (name: string) => {
    const found = board.element.querySelector(`${CELL}[data-tile="${name}"]`);
    if (!found) throw new Error(`no cell ${name}`);
    return found;
  };
  const key = (target: Element, name: string) =>
    target.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: name, bubbles: true }));
  return { dom, doc, board, activated, cells, cell, key };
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

  it("board-view: each unit token shows its glyph", () => {
    const { match } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM);
    const { cell } = drawn(match);
    for (const unit of match.state.units) {
      expect(cell(tileName(unit)).textContent, unit.id).toContain(UNIT_NAMES[unit.type].glyph);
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

  it("board-view: exactly one cell is tabbable, and the arrow keys move focus by board direction", () => {
    const { cells, cell, doc, key } = drawn(newMatch(DEFAULT_TEAM, DEFAULT_TEAM).match);
    expect(doc.querySelector('[role="grid"]')?.getAttribute("tabindex")).toBe("-1");
    const tabbable = () => cells().filter((each) => each.getAttribute("tabindex") === "0");
    expect(tabbable()).toHaveLength(1);
    expect(cells().filter((each) => each.getAttribute("tabindex") === "-1")).toHaveLength(108);

    (cell("f6") as SVGElement).focus();
    for (const [arrow, expected] of [
      ["ArrowUp", "f5"],
      ["ArrowRight", "g5"],
      ["ArrowDown", "g6"],
      ["ArrowLeft", "f6"],
    ] as const) {
      key(doc.activeElement as Element, arrow);
      expect(doc.activeElement?.getAttribute("data-tile"), arrow).toBe(expected);
      expect(tabbable()).toEqual([doc.activeElement]);
    }
  });

  it("board-view: a click, Enter, or Space on a cell activates its tile", () => {
    const { cell, activated, dom, key } = drawn(newMatch(DEFAULT_TEAM, DEFAULT_TEAM).match);
    cell("e3").dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    key(cell("g5"), "Enter");
    key(cell("c7"), " ");
    expect(activated).toEqual([parseTile("e3"), parseTile("g5"), parseTile("c7")]);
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
});

describe("board-view: review fixes", () => {
  it("board-view: a new game is drawn fresh, with no token sliding in from the last game", () => {
    const old = newMatch(KNIGHT, KNIGHT).match;
    const { board, doc } = drawn(old);
    old.activate({ x: 5, y: 4 });
    old.activate({ x: 5, y: 5 });
    board.update(old);
    expect(doc.querySelectorAll(".is-arriving")).toHaveLength(1);
    board.update(newMatch(KNIGHT, KNIGHT).match);
    expect(doc.querySelectorAll(".is-arriving")).toHaveLength(0);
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
  // Review (2.5.3): the glyph on a token is text on the tile, so the tile's name holds it.
  it("board-view: a tile's name holds the glyph its token shows", () => {
    const { match } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM);
    const { cell } = drawn(match);
    const [unit] = match.state.units;
    if (!unit) throw new Error("no units");
    const { name, glyph } = UNIT_NAMES[unit.type];
    expect(cell(tileName(unit)).getAttribute("aria-label")).toContain(`${name}, marked ${glyph}`);
  });

  it("board-view: a waiting unit's tile name has the wait badge's number after the glyph", () => {
    // Some units of the default team start the game waiting.
    const { match } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM);
    const { cell } = drawn(match);
    const waiting = match.state.units.filter((unit) => unit.wait > 0);
    expect(waiting.length).toBeGreaterThan(0);
    for (const unit of waiting) {
      const { glyph } = UNIT_NAMES[unit.type];
      expect(cell(tileName(unit)).getAttribute("aria-label")).toContain(
        `marked ${glyph} ${unit.wait}`,
      );
    }
  });
});
