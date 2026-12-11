import { boardTiles, formationTiles } from "@spirecrown/engine";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { createBoard } from "../src/board-view";
import { createFormationView } from "../src/formation-view";
import { createGrid, drawTiles, viewBoxFor } from "../src/grid";
import { Builder } from "../src/roster";
import { DIAGRAMS, drawDiagram } from "../src/rules-diagrams";
import type { DiagramName } from "../src/rules-diagrams";
import { DEFAULT_TEAM } from "./helpers";

/** The two numbers of an element's `translate(…)`. */
function shift(element: Element | null): [number, number] {
  const [, left = "", top = ""] =
    /translate\((\S+) (\S+)\)/.exec(element?.getAttribute("transform") ?? "") ?? [];
  return [Number(left), Number(top)];
}

function blank(): Document {
  return new JSDOM("<!doctype html><body></body>").window.document;
}

describe("grid", () => {
  // How-to-play plan: the board and the diagrams share one document, and ids may not repeat. The
  // unit-figures plan: the figures are added to the same hidden svg, hidden from screen readers
  // and the keyboard.
  it("grid: one shared sprite of patterns and figures per document, however many boards and diagrams are drawn", () => {
    const doc = blank();
    doc.body.append(
      createBoard(doc, () => undefined).element,
      createFormationView(doc, new Builder(DEFAULT_TEAM), () => undefined).element,
      drawDiagram(doc, "moving"),
      drawDiagram(doc, "attacking"),
    );
    const shared = doc.querySelectorAll("svg.shared");
    expect(shared).toHaveLength(1);
    expect(shared[0]?.getAttribute("aria-hidden")).toBe("true");
    expect(shared[0]?.getAttribute("focusable")).toBe("false");
    expect(shared[0]?.querySelector("[tabindex]")).toBeNull();
    for (const id of ["pattern-dots", "pattern-stripes", "pattern-hatch", "figure-knight-front"]) {
      expect(doc.querySelectorAll(`[id="${id}"]`), id).toHaveLength(1);
    }
    expect(doc.getElementById("figure-knight-front")?.tagName).toBe("symbol");
    expect(doc.querySelectorAll("svg:not(.shared) defs")).toHaveLength(0);
    expect(doc.querySelectorAll("svg:not(.shared)")).toHaveLength(4);
  });

  it("grid: drawTiles draws the cells with no roles, and createGrid adds the grid's roles and one tab stop", () => {
    const doc = blank();
    const tiles = formationTiles();
    const options = {
      tiles,
      className: "board field",
      seat: "south" as const,
      ...viewBoxFor(tiles),
    };
    const drawn = drawTiles(doc, options);
    expect(drawn.cells.size).toBe(49);
    expect(drawn.element.hasAttribute("role")).toBe(false);
    expect(drawn.element.querySelector("[role], [tabindex], .focus-ring")).toBeNull();

    const grid = createGrid(doc, { ...options, label: "Field", start: "f3", onActivate: () => {} });
    expect(grid.element.getAttribute("role")).toBe("grid");
    expect(grid.element.getAttribute("aria-rowcount")).toBe("5");
    expect(grid.element.querySelectorAll('[role="row"]')).toHaveLength(5);
    expect(grid.element.querySelectorAll('[role="gridcell"]')).toHaveLength(49);
    expect(grid.element.querySelectorAll(".focus-ring")).toHaveLength(49);
    const stops = grid.element.querySelectorAll('[tabindex="0"]');
    expect(stops).toHaveLength(1);
    expect(stops[0]?.getAttribute("data-tile")).toBe("f3");
  });

  // The board's box and rose are worked out by viewBoxFor now, and come out as they were, with the
  // box's room above for a figure's badges (unit-figures plan).
  it("grid: viewBoxFor gives the whole board the box and the rose it had", () => {
    expect(viewBoxFor(boardTiles())).toEqual({
      viewBox: "-300 -40 600 352",
      compass: { left: -228, top: 26 },
    });
  });

  // Review: in the recovery window the rose's E touched c4, which is drawn over it.
  it("grid: the rose's letters stay clear of every tile and inside the box, in every diagram and in a one-row window", () => {
    const doc = blank();
    const row = boardTiles().filter(({ y }) => y === 5);
    const drawings = [
      ...(Object.keys(DIAGRAMS) as DiagramName[]).map((name) => drawDiagram(doc, name)),
      drawTiles(doc, { tiles: row, className: "board", seat: "south", ...viewBoxFor(row) }).element,
    ];
    for (const drawing of drawings) {
      const [roseLeft, roseTop] = shift(drawing.querySelector(".compass"));
      const at = (way: string) => {
        const letter = drawing.querySelector(`.compass text.way-${way}`);
        const x = Number(letter?.getAttribute("x"));
        const y = Number(letter?.getAttribute("y"));
        return { left: roseLeft + x, top: roseTop + y };
      };
      // A tile's floor lies below the line through its north and west corners, where
      // top + left / 2 is the same; the E's lower right corner must stay short of every such line.
      const floors = [...drawing.querySelectorAll("[data-tile]")].map((cell) => {
        const [left, top] = shift(cell);
        return top + left / 2 - 16;
      });
      const east = at("E");
      expect(east.top + (east.left + 5) / 2).toBeLessThanOrEqual(Math.min(...floors) - 4);
      const [boxLeft = 0, boxTop = 0] = (drawing.getAttribute("viewBox") ?? "")
        .split(" ")
        .map(Number);
      expect(at("N").top - 10).toBeGreaterThanOrEqual(boxTop);
      expect(at("W").left - 5).toBeGreaterThanOrEqual(boxLeft);
    }
  });
});
