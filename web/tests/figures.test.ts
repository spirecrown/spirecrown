import { UNITS } from "@spirecrown/engine";
import type { UnitType } from "@spirecrown/engine";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { figureId, figureViews } from "../src/figures";

const TYPES = Object.keys(UNITS) as UnitType[];
const SPRITE = readFileSync(new URL("../src/figures.svg", import.meta.url));
const root = new JSDOM(SPRITE.toString("utf8"), { contentType: "image/svg+xml" }).window.document
  .documentElement;
const symbols = [...root.querySelectorAll("symbol")];

const SHAPES = ["path", "circle", "ellipse", "rect", "polygon", "polyline", "line", "g"];
const PAINTS = ["fig-body", "fig-shade", "fig-trim", "fig-detail"];
const FORBIDDEN = ["fill", "stroke", "style", "id", "href", "xlink:href", "color"];

describe("figures", () => {
  it("figures: the sprite has a front view of every unit type and a back view of every unit that faces", () => {
    const expected = TYPES.flatMap((type) => figureViews(type).map((view) => figureId(type, view)));
    expect(expected).toHaveLength(37);
    expect(symbols.map((symbol) => symbol.id).sort()).toEqual(expected.sort());
    for (const type of TYPES) {
      const still = ["lightning-ward", "barrier-ward", "shrub"].includes(type);
      expect(figureViews(type), type).toEqual(still ? ["front"] : ["front", "back"]);
    }
  });

  it("figures: every view is drawn in the same 40 by 44 box", () => {
    expect(root.tagName).toBe("svg");
    expect(root.getAttribute("class")).toBe("shared");
    expect(root.getAttribute("aria-hidden")).toBe("true");
    expect(root.getAttribute("focusable")).toBe("false");
    for (const symbol of symbols)
      expect(symbol.getAttribute("viewBox"), symbol.id).toBe("0 0 40 44");
  });

  it("figures: a view is drawn only with the four paint classes, and no colors, ids, text, or links of its own", () => {
    for (const symbol of symbols) {
      for (const each of symbol.querySelectorAll("*")) {
        const where = `${symbol.id} ${each.tagName}`;
        expect(SHAPES, where).toContain(each.tagName);
        if (each.tagName !== "g") {
          expect(each.classList, where).toHaveLength(1);
          expect(PAINTS, where).toContain(each.getAttribute("class"));
        }
        for (const name of FORBIDDEN)
          expect(each.hasAttribute(name), `${where} ${name}`).toBe(false);
      }
    }
  });

  it("figures: every view starts with its outlined body and carries the side's trim", () => {
    for (const symbol of symbols) {
      const drawn = [...symbol.querySelectorAll("*")].filter((each) => each.tagName !== "g");
      expect(drawn[0]?.getAttribute("class"), symbol.id).toBe("fig-body");
      expect(symbol.querySelector(".fig-trim"), symbol.id).not.toBeNull();
    }
  });

  it("figures: the sprite stays within its budget", () => {
    expect(SPRITE.length).toBeLessThanOrEqual(65_536);
    expect(gzipSync(SPRITE, { level: 9 }).length).toBeLessThanOrEqual(20_480);
  });
});
