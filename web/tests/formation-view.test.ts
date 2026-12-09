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
import { team } from "./helpers";

const CELL = '[role="gridcell"]';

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

/** A field that redraws after every change, as the team page's is, with pointers to press it. */
function live(builder: Builder) {
  const dom = new JSDOM("<!doctype html><body></body>");
  const doc = dom.window.document;
  const view = createFormationView(doc, builder, () => view.update());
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
    expect(named[0]?.getAttribute("role")).toBe("region");
    expect(roster.element.getAttribute("aria-labelledby")).toBeNull();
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
  // Review (2.5.3): the glyph on a token is text on the tile, so the tile's name holds it.
  it("formation-view: a tile's name holds the glyph its token shows", () => {
    const builder = new Builder(team(["knight"]));
    const { cell } = live(builder);
    expect(cell(formationTiles()[0] as Tile).getAttribute("aria-label")).toMatch(
      /^\w\d+: Vanguard, marked Va/,
    );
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
