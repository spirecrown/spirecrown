// The page the picture's sprites are drawn from: the empty board, framed as the picture is, and an
// atlas of every unit as the board draws it, all from the board's own drawing code. The sprite
// script, picture-sprites.ts, opens it in Chrome; the test of the sprites hashes it with the
// stylesheets to see that they were drawn from the board as it is now.
import { createHash } from "node:crypto";
import { SIDES, UNITS } from "@spirecrown/engine";
import type { Direction, UnitType } from "@spirecrown/engine";
import { PICTURE } from "@spirecrown/protocol";
import { BOARD } from "../src/board-view";
import { svg } from "../src/dom";
import { faces } from "../src/figures";
import { createGrid, hitPointBar, unitToken } from "../src/grid";

/** The picture's size, which picture-sprites.ts gives Chrome's window. */
export { PICTURE };
/**
 * The stylesheets the sprites are drawn with, from web/: the page links two, and play.css imports
 * board.css.
 */
export const STYLES = ["src/style.css", "src/play.css", "src/board.css"];
/** How many pixels a unit of the board's view box takes in the picture. */
export const SCALE = 1.75;
/** The look the picture draws its units in: the board's own, unless a player picks letters. */
const LOOK = "figures" as const;
/**
 * Each sprite's cell, in user units around the tile's center, wide enough for any token, and whole
 * pixels from the center at SCALE.
 */
const CELL = { left: -24, top: -48, width: 48, height: 64 };
const COLUMNS = 10;

const FACINGS: (Direction | null)[] = ["N", "E", "S", "W", null];

/**
 * Every sprite by name, one for each type, side, and facing the type can have (none alone for a
 * unit that never faces): the unit's base, figure, and facing arrow, as the board draws it from
 * South's seat, without the halo a selected tile shows.
 */
function sprites(doc: Document): [string, SVGGElement][] {
  const types = Object.keys(UNITS) as UnitType[];
  return types.flatMap((type) =>
    SIDES.flatMap((side) =>
      (faces(type) ? FACINGS : [null]).map((facing): [string, SVGGElement] => {
        const token = unitToken(doc, type, side, facing, BOARD.seat, LOOK);
        token.querySelector(".halo")?.remove();
        return [`${type}-${side}-${facing ?? "none"}`, token];
      }),
    ),
  );
}

function html(element: Element): string {
  return element.outerHTML;
}

/** The sprite page's HTML. */
export function spritePage(doc: Document): string {
  const board = createGrid(doc, { ...BOARD, onActivate: () => undefined }).element;
  const [, , boardWidth = 0, boardHeight = 0] = BOARD.viewBox.split(" ").map(Number);
  const [width, height] = [boardWidth * SCALE, boardHeight * SCALE];
  const cell = { width: CELL.width * SCALE, height: CELL.height * SCALE };
  const cells = sprites(doc).map(([name, layer]) =>
    svg(
      doc,
      "svg",
      {
        class: "board sprite",
        "data-sprite": name,
        viewBox: `${CELL.left} ${CELL.top} ${CELL.width} ${CELL.height}`,
      },
      layer,
    ),
  );
  // One bar a side, whose colors and place the script reads.
  const bars = SIDES.map((side) =>
    svg(
      doc,
      "g",
      { class: `token side-${side}`, "data-bar": side },
      ...hitPointBar(doc, 1, 1, LOOK),
    ),
  );
  // The figures every token's <use> points to, which the drawing code put in the document.
  const shared = doc.querySelector("svg.shared");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <link rel="stylesheet" href="/src/style.css" />
    <link rel="stylesheet" href="/src/play.css" />
    <style>
      html,
      body {
        background: none;
      }
      .frame {
        position: relative;
        width: ${PICTURE.width}px;
        height: ${PICTURE.height}px;
        background: var(--bg);
      }
      .frame .board {
        position: absolute;
        left: ${(PICTURE.width - width) / 2}px;
        top: ${Math.floor((PICTURE.height - height) / 2)}px;
        width: ${width}px;
        height: ${height}px;
      }
      .atlas {
        display: grid;
        grid-template-columns: repeat(${COLUMNS}, ${cell.width}px);
        width: ${COLUMNS * cell.width}px;
      }
      .atlas .board {
        width: ${cell.width}px;
        height: ${cell.height}px;
      }
    </style>
  </head>
  <body class="play">
    ${shared ? html(shared) : ""}
    <div class="frame">${html(board)}</div>
    <div class="atlas">${cells.map(html).join("")}</div>
    <svg class="board bars" viewBox="-20 -60 40 20" width="40" height="20">${bars.map(html).join("")}</svg>
  </body>
</html>
`;
}

/** The SHA-256, in hex, of the sprite page and the stylesheets it draws with. */
export function spriteSource(html: string, css: string[]): string {
  const hash = createHash("sha256");
  for (const text of [html, ...css]) hash.update(text);
  return hash.digest("hex");
}
