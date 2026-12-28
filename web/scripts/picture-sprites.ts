// Draws the sprites the picture of a game's final board is put together from, in Chrome, from the
// board's own drawing code and the site's CSS and fonts: crates/spirecrown-picture/sprites/
// board.png, atlas.png, and sprites.json. Run it with `pnpm --filter @spirecrown/web sprites`
// whenever the board's drawing or its CSS changes, and commit what it writes.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import { drawInChrome, WEB } from "./chrome.ts";

const OUT = new URL("../crates/spirecrown-picture/sprites/", WEB);

/** A CSS color as "#rrggbbaa". */
function hex(color: string): string {
  const [r = 0, g = 0, b = 0, a = 1] = (color.match(/[\d.]+/g) ?? []).map(Number);
  return `#${[r, g, b, Math.round(a * 255)].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

console.log("Drawing the sprite page from the board's code.");
// The board's code imports its modules without file extensions, and the figures as raw text, as
// Vite resolves them.
const { module: page } = await runnerImport<typeof import("./sprite-page")>(
  fileURLToPath(new URL("scripts/sprite-page.ts", WEB)),
  { configFile: false, logLevel: "warn" },
);
const html = page.spritePage(new JSDOM().window.document);
const css = await Promise.all(page.STYLES.map((path) => readFile(new URL(path, WEB), "utf8")));

const { board, atlas, read } = await drawInChrome(html, page.PICTURE, async (tab) => {
  console.log("Drawing the empty board.");
  const board = await tab.locator(".frame").screenshot();
  console.log("Drawing the atlas of sprites.");
  const atlas = await tab.locator(".atlas").screenshot({ omitBackground: true });

  console.log("Reading each sprite's box and anchor, and the hit point bar's colors.");
  const read = await tab.evaluate(() => {
    /** Where a point of an svg's user space falls, in pixels from an element's corner. */
    const at = (target: SVGSVGElement, from: Element) => {
      const matrix = target.getScreenCTM();
      const corner = from.getBoundingClientRect();
      if (!matrix) throw new Error("an svg has no transform to the screen");
      return { x: matrix.e - corner.left, y: matrix.f - corner.top, scale: matrix.a };
    };
    const frame = document.querySelector(".frame");
    const atlas = document.querySelector(".atlas");
    const board = document.querySelector<SVGSVGElement>(".frame svg");
    if (!frame || !atlas || !board) throw new Error("the sprite page is missing a part");
    const origin = at(board, frame);

    const sprites: Record<string, Record<"x" | "y" | "w" | "h" | "ax" | "ay", number>> = {};
    for (const sprite of atlas.querySelectorAll<SVGSVGElement>("svg[data-sprite]")) {
      const box = sprite.getBoundingClientRect();
      const corner = atlas.getBoundingClientRect();
      const anchor = at(sprite, atlas);
      sprites[sprite.dataset["sprite"] ?? ""] = {
        x: box.left - corner.left,
        y: box.top - corner.top,
        w: box.width,
        h: box.height,
        ax: anchor.x,
        ay: anchor.y,
      };
    }

    const bar = (side: string, part: string) => {
      const rect = document.querySelector<SVGRectElement>(`[data-bar="${side}"] .${part}`);
      if (!rect) throw new Error(`no ${part} for ${side}`);
      return rect;
    };
    const colors = (side: string) => ({
      track: getComputedStyle(bar(side, "hp-track")).fill,
      fill: getComputedStyle(bar(side, "hp-fill")).fill,
    });
    const track = bar("north", "hp-track");
    const geometry = ["x", "y", "width", "height"].map((name) => Number(track.getAttribute(name)));
    return {
      scale: origin.scale,
      origin: [origin.x, origin.y],
      north: colors("north"),
      south: colors("south"),
      bar: geometry,
      sprites,
    };
  });
  return { board, atlas, read };
});

const index = {
  source: page.spriteSource(html, css),
  scale: read.scale,
  origin: read.origin,
  hp: {
    north: { track: hex(read.north.track), fill: hex(read.north.fill) },
    south: { track: hex(read.south.track), fill: hex(read.south.fill) },
    bar: read.bar,
  },
  sprites: read.sprites,
};
await writeFile(new URL("board.png", OUT), board);
await writeFile(new URL("atlas.png", OUT), atlas);
await writeFile(new URL("sprites.json", OUT), `${JSON.stringify(index, null, 2)}\n`);
const kb = (bytes: Buffer) => Math.round(bytes.length / 1024);
console.log(
  `Wrote board.png (${kb(board)} KB), atlas.png (${kb(atlas)} KB), and sprites.json: ${Object.keys(index.sprites).length} sprites.`,
);
