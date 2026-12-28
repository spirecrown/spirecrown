import { formationTiles } from "@spirecrown/engine";
import type { Tile } from "@spirecrown/engine";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { createFormationView } from "../src/formation-view";
import { UNIT_NAMES } from "../src/names";
import { tileName } from "../src/notation";
import { Builder } from "../src/roster";
import { createRosterTable } from "../src/roster-table";
import type { Look } from "../src/settings";
import { askForMenu } from "./dom-helpers";
import { placeOf, team } from "./helpers";

const CELL = '[role="gridcell"]';

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** The box that reaches `across` to each side of a place, `up` above it, and `down` below it. */
function boxAt(at: { left: number; top: number }, across: number, up: number, down = up): Box {
  return {
    left: at.left - across,
    right: at.left + across,
    top: at.top - up,
    bottom: at.top + down,
  };
}

function within(inner: Box, outer: Box): boolean {
  return (
    inner.left >= outer.left &&
    inner.right <= outer.right &&
    inner.top >= outer.top &&
    inner.bottom <= outer.bottom
  );
}

function overlap(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** A field drawn into a fresh document for this builder, and the changes it has reported. */
function drawn(builder: Builder) {
  const dom = new JSDOM("<!doctype html><body></body>");
  const doc = dom.window.document;
  let changes = 0;
  const view = createFormationView(doc, builder, () => (changes += 1));
  doc.body.append(view.element);
  view.update();
  const cell = (name: string) => {
    const found = view.element.querySelector(`${CELL}[data-tile="${name}"]`);
    if (!found) throw new Error(`no cell ${name}`);
    return found;
  };
  const key = (target: Element, name: string) =>
    target.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: name, bubbles: true }));
  return {
    view,
    cells: () => [...view.element.querySelectorAll(CELL)],
    cell,
    key,
    changes: () => changes,
  };
}

function nameOf(tile: Tile): string {
  return tileName(tile);
}

describe("formation-view", () => {
  // Plan: the field has 49 grid cells, and a cell's label gives the tile, the unit, and "front row" on row 4.
  it("formation-view: the field has 49 grid cells, one for each formation tile", () => {
    const { view, cells } = drawn(new Builder([]));
    expect(cells()).toHaveLength(49);
    expect(
      cells()
        .map((each) => each.getAttribute("data-tile"))
        .sort(),
    ).toEqual(formationTiles().map(nameOf).sort());
    expect(
      view.element.matches('[role="grid"]') || view.element.querySelector('[role="grid"]'),
    ).toBeTruthy();
  });

  // Touch pass: Chrome on Android opens its menu on a long press, which would end a drag.
  it("formation-view: a finger held on the field opens no menu", () => {
    const { cells } = drawn(new Builder([]));
    expect(askForMenu(cells()[0] as Element)).toBe(false);
  });

  it("formation-view: a cell's label gives the tile and the unit, and says front row on row 4 only", () => {
    const placed = team(["knight", "cleric"]);
    const front = formationTiles().find(({ y }) => y === 4) as Tile;
    const builder = new Builder([...placed, { type: "scout", ...front }]);
    const { cell, cells } = drawn(builder);
    const names = Object.values(UNIT_NAMES).map(({ name }) => name);
    for (const unit of builder.view().formation) {
      const label = cell(nameOf(unit)).getAttribute("aria-label") ?? "";
      expect(label).toContain(nameOf(unit));
      expect(label).toContain(UNIT_NAMES[unit.type].name);
    }
    for (const each of cells()) {
      const name = each.getAttribute("data-tile") ?? "";
      const label = each.getAttribute("aria-label") ?? "";
      const tile = formationTiles().find((candidate) => nameOf(candidate) === name) as Tile;
      expect(label, name).toContain(name);
      expect(/front row/.test(label), name).toBe(tile.y === 4);
      const holds = builder.view().formation.some(({ x, y }) => x === tile.x && y === tile.y);
      expect(
        names.some((unit) => label.includes(unit)),
        name,
      ).toBe(holds);
    }
  });

  // Plan: Enter on a cell places the unit in hand. (Whether the roster button shows aria-pressed
  // belongs to the roster table, which is not part of this module.)
  it("formation-view: Enter on a cell places the unit in hand", () => {
    const builder = new Builder([]);
    const { view, cell, key, changes } = drawn(builder);
    const spot = tileName(formationTiles()[24] as Tile);
    builder.choose("knight");
    key(cell(spot), "Enter");
    view.update();
    expect(builder.view().formation.map(nameOf)).toEqual([spot]);
    expect(builder.view().formation[0]?.type).toBe("knight");
    expect(cell(spot).getAttribute("aria-label")).toContain(UNIT_NAMES.knight.name);
    expect(changes()).toBeGreaterThan(0);
  });

  // Plan: choosing a roster button sets aria-pressed, and Enter on a cell places the unit.
  it("formation-view: choosing a roster button sets aria-pressed, and Enter on a cell places the unit", () => {
    const builder = new Builder([]);
    const { view, cell, key } = drawn(builder);
    const roster = createRosterTable(view.element.ownerDocument, builder, () => roster.update());
    roster.update();
    const button = roster.element.querySelector<HTMLButtonElement>(
      'button[aria-pressed][data-type="cleric"]',
    );
    if (!button) throw new Error("no roster button for the Mender");
    expect(button.getAttribute("aria-pressed")).toBe("false");
    button.click();
    expect(button.getAttribute("aria-pressed")).toBe("true");
    const spot = tileName(formationTiles()[10] as Tile);
    key(cell(spot), "Enter");
    view.update();
    expect(builder.view().formation).toEqual([
      { type: "cleric", ...(formationTiles()[10] as Tile) },
    ]);
    expect(cell(spot).getAttribute("aria-label")).toContain(UNIT_NAMES.cleric.name);
  });

  it("formation-view: Delete on a cell holding a unit removes it", () => {
    const builder = new Builder(team(["knight", "cleric"]));
    const { view, cell, key } = drawn(builder);
    const spot = tileName(formationTiles()[0] as Tile);
    expect(cell(spot).getAttribute("aria-label")).toContain(UNIT_NAMES.knight.name);
    key(cell(spot), "Delete");
    view.update();
    expect(builder.view().formation.map((unit) => unit.type)).toEqual(["cleric"]);
    expect(cell(spot).getAttribute("aria-label")).not.toContain(UNIT_NAMES.knight.name);
  });
});

/**
 * A field that redraws after every change, as the team page's is, with pointers to press it, in
 * the look `look` gives.
 */
function live(builder: Builder, look: () => Look = () => "figures") {
  const dom = new JSDOM("<!doctype html><body></body>");
  const doc = dom.window.document;
  const view = createFormationView(doc, builder, () => view.update(), look);
  doc.body.append(view.element, view.list);
  view.update();
  const cell = (tile: Tile) => {
    const found = view.element.querySelector(`${CELL}[data-tile="${tileName(tile)}"]`);
    if (!found) throw new Error(`no cell ${tileName(tile)}`);
    return found;
  };
  const pointer = (target: EventTarget, type: string, x = 0) =>
    target.dispatchEvent(
      new dom.window.PointerEvent(type, {
        bubbles: true,
        pointerId: 1,
        isPrimary: true,
        pointerType: "mouse",
        clientX: x,
      }),
    );
  return { doc, win: dom.window, view, cell, pointer };
}

describe("formation-view: review fixes", () => {
  const [first, second] = formationTiles() as [Tile, Tile];

  // Review: a release outside the window ends in pointercancel or lostpointercapture, which must
  // clean up the ghost and the listeners.
  for (const ending of ["pointercancel", "lostpointercapture"]) {
    it(`formation-view: a drag ended by ${ending} removes the ghost and puts the unit back`, () => {
      const builder = new Builder(team(["knight", "cleric"]));
      const { doc, cell, pointer } = live(builder);
      doc.elementFromPoint = () => null;
      pointer(cell(first), "pointerdown");
      pointer(doc, "pointermove", 40);
      expect(doc.querySelector(".drag-ghost")).not.toBeNull();
      expect(builder.view().hand).toEqual({ from: "field", tile: first });
      pointer(doc, ending);
      expect(doc.querySelector(".drag-ghost")).toBeNull();
      expect(builder.view().hand).toBeNull();
      expect(sortedTypes(builder)).toEqual(["cleric", "knight"]);
      // The listeners are gone: a later move starts nothing.
      pointer(doc, "pointermove", 80);
      expect(doc.querySelector(".drag-ghost")).toBeNull();
    });
  }

  // Review: redrawing the field replaced the token under the finger as a drag began.
  it("formation-view: the token under the pointer stays the same node as a drag starts", () => {
    const builder = new Builder(team(["knight", "cleric"]));
    const { doc, cell, pointer } = live(builder);
    const token = cell(first).querySelector(".piece")?.firstElementChild;
    expect(token).toBeTruthy();
    pointer(cell(first), "pointerdown");
    pointer(doc, "pointermove", 40);
    expect(cell(first).querySelector(".piece")?.firstElementChild).toBe(token);
    doc.elementFromPoint = () => cell(second);
    pointer(doc, "pointerup", 40);
    expect(builder.view().formation).toContainEqual({ type: "knight", ...second });
  });

  // Review: the On-the-field list is drawn again after every change, which dropped the focus.
  it("formation-view: a Remove button's focus passes to the next one, and stays through a redraw", () => {
    const builder = new Builder(team(["knight", "cleric", "pyromancer"]));
    const { doc, view } = live(builder);
    const buttons = () => [...view.list.querySelectorAll("button")];
    buttons()[1]?.focus();
    view.update();
    expect(doc.activeElement).toBe(buttons()[1]);
    buttons()[1]?.click();
    expect(buttons()).toHaveLength(2);
    expect(doc.activeElement).toBe(buttons()[1]);
  });

  // Review: two landmarks took the name "Roster".
  it("formation-view: the roster has one landmark named by its heading", () => {
    const doc = new JSDOM("<!doctype html><body></body>").window.document;
    const roster = createRosterTable(doc, new Builder([]), () => undefined);
    doc.body.append(roster.element);
    const named = doc.querySelectorAll('[aria-labelledby="roster-heading"]');
    expect(named).toHaveLength(1);
    expect(named[0]).toBe(roster.element);
    expect(roster.element.getAttribute("role")).toBe("region");
  });

  // Review: browsers read touch-action from the svg, not from its groups.
  it("formation-view: touch-action is set on the field svg and not on its cells", () => {
    const css = readFileSync(new URL("../src/team.css", import.meta.url), "utf8");
    const rule = (selector: string) =>
      new RegExp(`${selector.replace(/\./g, "\\.")}\\s*\\{[^}]*touch-action`).test(css);
    expect(rule(".board.field")).toBe(true);
    expect(rule(".field .cell.has-unit")).toBe(false);
  });
});

function sortedTypes(builder: Builder): string[] {
  return builder
    .view()
    .formation.map((unit) => unit.type)
    .sort();
}

describe("formation-view: accessibility review", () => {
  // Review (2.5.3): text on a tile is in its name, so the glyph is named only when it shows.
  // Unit-figures plan, test 20.
  it("formation-view: a tile's name holds the glyph only with two-letter marks", () => {
    const front = formationTiles().find(({ y }) => y === 4) as Tile;
    const back = formationTiles()[0] as Tile;
    for (const tile of [back, front]) {
      const { cell } = live(new Builder([{ type: "knight", ...tile }]));
      const row = tile.y === 4 ? ", front row" : "";
      expect(cell(tile).getAttribute("aria-label")).toBe(`${tileName(tile)}: Vanguard${row}`);
    }
    const { cell } = live(new Builder(team(["knight"])), () => "letters");
    expect(cell(back).getAttribute("aria-label")).toMatch(/^\w\d+: Vanguard, marked Va/);
  });

  // Review: the selection ring shows around a token, not only on the tile under it.
  it("formation-view: a token has a halo for the selection ring", () => {
    const builder = new Builder(team(["knight"]));
    const { cell } = live(builder);
    expect(cell(formationTiles()[0] as Tile).querySelector(".token .halo")).not.toBeNull();
  });

  // Review (2.5.8): at 390 pixels wide less the page's padding, a tile is at least 24 tall.
  it("formation-view: the field's tiles are at least 24 pixels tall on a 390-pixel phone", () => {
    const { view } = live(new Builder([]));
    const width = Number(view.element.getAttribute("viewBox")?.split(" ")[2]);
    expect((32 * (390 - 2 * 12)) / width).toBeGreaterThanOrEqual(24);
  });

  // Review: ten units cost one Tab in the list, not ten.
  it("formation-view: the On-the-field list is one tab stop, and the arrows move along it", () => {
    const builder = new Builder(team(["knight", "cleric", "pyromancer"]));
    const { doc, win, view } = live(builder);
    const buttons = () => [...view.list.querySelectorAll("button")];
    const stops = () => buttons().filter((button) => button.tabIndex === 0);
    expect(stops()).toEqual([buttons()[0]]);
    const press = (key: string) =>
      doc.activeElement?.dispatchEvent(new win.KeyboardEvent("keydown", { key, bubbles: true }));
    buttons()[0]?.focus();
    press("ArrowDown");
    expect(doc.activeElement).toBe(buttons()[1]);
    press("End");
    expect(doc.activeElement).toBe(buttons()[2]);
    press("ArrowDown");
    expect(doc.activeElement).toBe(buttons()[2]);
    press("Home");
    expect(doc.activeElement).toBe(buttons()[0]);
    view.update();
    expect(stops()).toEqual([buttons()[0]]);
  });
});

describe("formation-view: own side down", () => {
  // Own-side-down plan, test 18. Decision: "The team builder's field is drawn from North's own
  // side: the back row (row 1) nearest the player at the bottom, and the front row (row 5) at the
  // top."
  it("formation-view: the field is drawn from North's own side, front row above back row", () => {
    const { cell } = drawn(new Builder([]));
    const tiles = formationTiles();
    const has = (x: number, y: number) => tiles.some((tile) => tile.x === x && tile.y === y);
    const columns = [...new Set(tiles.map(({ x }) => x))].filter((x) => has(x, 0) && has(x, 4));
    expect(columns.length).toBeGreaterThan(0);
    for (const x of columns) {
      const front = cell(tileName({ x, y: 4 }));
      const back = cell(tileName({ x, y: 0 }));
      expect(placeOf(front).top, `column ${x}`).toBeLessThan(placeOf(back).top);
      // The farthest row is the grid's first.
      expect(front.closest('[role="row"]')?.getAttribute("aria-rowindex")).toBe("1");
    }
  });

  // Own-side-down plan, test 19. formation-view.ts: the viewBox is "the old box turned half a
  // circle [...] with the same 4-pixel margins and the same 40 pixels above the top tile's center
  // for a token's halo", and the compass stands "in the field's empty upper-right corner".
  it("formation-view: every tile and the rose fit inside the field's viewBox, clear of each other", () => {
    const { view, cells } = drawn(new Builder([]));
    const [left = NaN, top = NaN, width = NaN, height = NaN] = (
      view.element.getAttribute("viewBox") ?? ""
    )
      .split(" ")
      .map(Number);
    const viewBox = { left, top, right: left + width, bottom: top + height };

    const compass = view.element.querySelector(".compass");
    if (!compass) throw new Error("the field has no rose");
    const rose = boxAt(placeOf(compass), 40, 24);
    expect(within(rose, viewBox), "rose").toBe(true);

    // A tile with its token: half a tile to each side, the figure's halo above (unit-figures plan,
    // test 22), the board's edge below.
    // Review: the rose once sat clear of the tiles but under the halo of the token on c5.
    for (const each of cells()) {
      const name = each.getAttribute("data-tile") ?? "";
      const tile = boxAt(placeOf(each), 32, 46, 22);
      expect(within(tile, viewBox), name).toBe(true);
      expect(overlap(rose, tile), name).toBe(false);
    }
  });

  // Own-side-down plan, test 20: "the field's tiles are at least 24 pixels tall on a 390-pixel
  // phone", above, passes unchanged, because the viewBox keeps its width.
});

describe("formation-view: figures", () => {
  // Unit-figures plan, test 19: North places facing south, seen from North's own side.
  it("formation-view: a placed unit shows its back, facing the other side", () => {
    const [first, second] = formationTiles() as [Tile, Tile];
    const { cell } = live(
      new Builder([
        { type: "knight", ...first },
        { type: "barrier-ward", ...second },
      ]),
    );
    const knight = cell(first).querySelector("use.figure");
    expect(knight?.getAttribute("href")).toBe("#figure-knight-back");
    expect(knight?.hasAttribute("transform")).toBe(false);
    expect(cell(first).querySelector("ellipse.base")).not.toBeNull();
    const spire = cell(second).querySelector("use.figure");
    expect(spire?.getAttribute("href")).toBe("#figure-barrier-ward-front");
    expect(cell(second).querySelector(".facing")).toBeNull();
  });

  // Unit-figures plan, test 21: the token's key holds the look, so a new look redraws it.
  it("formation-view: a change of look redraws the field's tokens", () => {
    let look: Look = "figures";
    const { cell, view } = live(new Builder(team(["knight"])), () => look);
    const knight = () => cell(formationTiles()[0] as Tile);
    expect(knight().querySelector("use")).not.toBeNull();
    look = "letters";
    view.update();
    expect(knight().querySelector(".glyph")?.textContent).toBe("Va");
    expect(knight().querySelector("use")).toBeNull();
  });
});
