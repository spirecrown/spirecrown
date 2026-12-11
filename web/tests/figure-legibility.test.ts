import { readFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";
import type { Side } from "@spirecrown/engine";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { unitToken } from "../src/grid";

const SPRITE = readFileSync(new URL("../src/figures.svg", import.meta.url), "utf8");
const CSS = readFileSync(new URL("../src/board.css", import.meta.url), "utf8");
const DOCS = readFileSync(new URL("../../docs/figures.md", import.meta.url), "utf8");
const root = new JSDOM(SPRITE, { contentType: "image/svg+xml" }).window.document.documentElement;
const views = [...root.querySelectorAll("symbol")].map((symbol) => ({
  id: symbol.id.replace(/^figure-/, ""),
  type: symbol.id.replace(/^figure-|-(front|back)$/g, ""),
  inner: symbol.innerHTML,
}));

/** A declaration of one of board.css's rules, so a test draws or measures it as the page does. */
function declared(selector: string, property: string): string {
  const escaped = selector.replace(/\./g, "\\.");
  const rule = new RegExp(`\\n${escaped}\\s*\\{([^}]*)\\}`).exec(CSS)?.[1] ?? "";
  const value = new RegExp(`${property}:\\s*([^;]+);`).exec(rule)?.[1];
  if (!value) throw new Error(`board.css's ${selector} has no ${property}`);
  return value.trim();
}

/** Every shape filled and nothing stroked: the drawing as its coordinates give it. */
const SHAPES = ".fig-body, .fig-shade, .fig-trim, .fig-detail { fill: #000000; }";

const SILHOUETTE = [
  SHAPES,
  `.fig-body { stroke: #000000; stroke-width: ${declared(".fig-body", "stroke-width")}; stroke-linejoin: ${declared(".fig-body", "stroke-linejoin")}; }`,
  ".fig-detail { stroke: #000000; stroke-width: 1.5; }",
].join(" ");

/** The 390-pixel phone's board: 366 pixels across for 600 units. */
const PHONE = (390 - 24) / 600;

interface Picture {
  width: number;
  height: number;
  alpha: (x: number, y: number) => number;
}

/** A figure's own box, as its symbol's viewBox gives it. */
const FIGURE_BOX = [0, 0, 40, 44] as const;

function render(
  inner: string,
  zoom: number,
  style = SILHOUETTE,
  [left, top, wide, tall]: readonly number[] = FIGURE_BOX,
): Picture {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${wide}" height="${tall}" viewBox="${left} ${top} ${wide} ${tall}"><style>${style}</style>${inner}</svg>`;
  // The drawings have no text, so the system's fonts, slow to load, are left out.
  const image = new Resvg(svg, {
    fitTo: { mode: "zoom", value: zoom },
    font: { loadSystemFonts: false },
  }).render();
  const { width, height, pixels } = image;
  return { width, height, alpha: (x, y) => pixels[(y * width + x) * 4 + 3] ?? 0 };
}

/** The pixels in the silhouette, as indexes, and how many rows it spans. */
function silhouette(inner: string): { inside: Set<number>; rows: number } {
  const { width, height, alpha } = render(inner, PHONE);
  const inside = new Set<number>();
  const rows: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (alpha(x, y) >= 128) {
        inside.add(y * width + x);
        rows.push(y);
      }
    }
  }
  return { inside, rows: rows.length > 0 ? Math.max(...rows) - Math.min(...rows) + 1 : 0 };
}

const shapes = new Map(views.map((view) => [view.id, silhouette(view.inner)]));

function shapeOf(id: string) {
  const found = shapes.get(id);
  if (!found) throw new Error(`no view ${id}`);
  return found;
}

describe("figure legibility", () => {
  it("figure legibility: every figure stands tall enough to read on a 390-pixel phone", () => {
    for (const { id, type } of views) {
      const { rows } = shapeOf(id);
      expect(rows, `${id} is ${rows} pixels tall`).toBeGreaterThanOrEqual(
        type === "shrub" ? 11 : 18,
      );
    }
  });

  it("figure legibility: no two units' silhouettes overlap by more than 85 percent at phone size", () => {
    for (const a of views) {
      for (const b of views) {
        const sameView = a.id.endsWith("-front") === b.id.endsWith("-front");
        if (a.type < b.type && sameView) {
          const one = shapeOf(a.id).inside;
          const other = shapeOf(b.id).inside;
          const both = [...one].filter((index) => other.has(index)).length;
          const either = one.size + other.size - both;
          expect(both / either, `${a.id} and ${b.id}`).toBeLessThanOrEqual(0.85);
        }
      }
    }
  });

  it("figure legibility: a unit is the same height from the front and the back", () => {
    for (const { id } of views.filter((view) => view.id.endsWith("-back"))) {
      const front = shapeOf(id.replace(/-back$/, "-front")).rows;
      expect(Math.abs(shapeOf(id).rows - front), id).toBeLessThanOrEqual(2);
    }
  });

  it("figure legibility: every view stands as tall as its brief in docs/figures.md, within a unit", () => {
    // A brief's height is its row's last cell, and the tallest point it names: "34, bow to 40".
    const brief = new Map(
      DOCS.split("\n").flatMap((line) => {
        const type = /\(`([\w-]+)`\)/.exec(line)?.[1];
        const tallest = Math.max(...(line.split("|").at(-2)?.match(/\d+/g) ?? []).map(Number));
        return type ? [[type, tallest] as const] : [];
      }),
    );
    const zoom = 8;
    for (const { id, type, inner } of views) {
      const { width, height, alpha } = render(inner, zoom, SHAPES);
      const drawn = [...Array(height).keys()].filter((y) =>
        [...Array(width).keys()].some((x) => alpha(x, y) >= 128),
      );
      const tall = 42 - Math.min(...drawn) / zoom;
      expect(Math.abs(tall - (brief.get(type) ?? 0)), `${id} is ${tall} tall`).toBeLessThanOrEqual(
        1,
      );
    }
  });

  it("figure legibility: nothing is drawn against the edge of the box", () => {
    for (const { id, inner } of views) {
      const { width, height, alpha } = render(inner, 4);
      const edge: number[] = [];
      for (let x = 0; x < width; x++) edge.push(alpha(x, 0), alpha(x, height - 1));
      for (let y = 0; y < height; y++) edge.push(alpha(0, y), alpha(width - 1, y));
      expect(Math.max(...edge), id).toBe(0);
    }
  });

  // Review (WCAG 1.4.1): a figure covers most of its base, so the two sides' bases must still differ
  // in shape where it leaves them showing, and not by color alone.
  it("figure legibility: every view leaves at least 25 square pixels of where the two bases differ showing on a 390-pixel phone", () => {
    const doc = new JSDOM("<!doctype html><body></body>").window.document;
    const token = (side: Side) => unitToken(doc, "knight", side, null, "south");
    const figure = token("north").querySelector("use.figure");
    const at = `${figure?.getAttribute("x")} ${figure?.getAttribute("y")}`;
    const style = `${SILHOUETTE} .base { fill: #000000; stroke: #000000; stroke-width: ${declared(".base", "stroke-width")}; }`;
    const zoom = 8;
    const box = [-24, -46, 48, 60];
    const [north, south] = (["north", "south"] as const).map((side) =>
      render(token(side).querySelector(".base")?.outerHTML ?? "", zoom, style, box),
    ) as [Picture, Picture];
    for (const { id, inner } of views) {
      const drawn = render(`<g transform="translate(${at})">${inner}</g>`, zoom, style, box);
      let showing = 0;
      for (let y = 0; y < drawn.height; y++) {
        for (let x = 0; x < drawn.width; x++) {
          const differ = north.alpha(x, y) >= 128 !== south.alpha(x, y) >= 128;
          if (differ && drawn.alpha(x, y) < 128) showing += 1;
        }
      }
      const pixels = (showing / zoom ** 2) * PHONE ** 2;
      expect(pixels, `${id} leaves ${pixels.toFixed(1)}`).toBeGreaterThanOrEqual(25);
    }
  });

  // Review (1.4.11): where the arrow lies on a figure its outline draws it, so the part outside the
  // fill, half the stroke, is at least a pixel wide on the phone.
  it("figure legibility: the facing arrow's outline shows at least a pixel wide on a 390-pixel phone", () => {
    expect(declared(".token .facing", "paint-order")).toBe("stroke");
    const outside = Number(declared(".token .facing", "stroke-width")) / 2;
    expect(outside * PHONE).toBeGreaterThanOrEqual(1);
  });
});
