// Helpers for the tests of the board and its animation, each in a fresh jsdom document.
import type { Tile } from "@spirecrown/engine";
import { JSDOM } from "jsdom";
import { createBoard } from "../src/board-view";

const CELL = '[role="gridcell"]';

/**
 * A board in a fresh document, not yet drawn, and the tiles its cells have reported. With no
 * `pace`, it reads the document's, which jsdom leaves at 0, so nothing animates.
 */
export function blank(options: Parameters<typeof createBoard>[2] = {}) {
  const dom = new JSDOM("<!doctype html><body></body>");
  const doc = dom.window.document;
  const activated: Tile[] = [];
  const board = createBoard(doc, (tile) => activated.push(tile), options);
  doc.body.append(board.element);
  const cells = () => [...board.element.querySelectorAll(CELL)];
  const cell = (name: string) => {
    const found = board.element.querySelector(`${CELL}[data-tile="${name}"]`);
    if (!found) throw new Error(`no cell ${name}`);
    return found;
  };
  const key = (target: Element, name: string) =>
    target.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: name, bubbles: true }));
  /** The name a screen reader gives the grid. */
  const gridName = () => doc.querySelector('[role="grid"]')?.getAttribute("aria-label");
  const tabbable = () => cells().filter((each) => each.getAttribute("tabindex") === "0");
  return { dom, doc, board, activated, cells, cell, key, gridName, tabbable };
}

export interface Animated {
  element: Element;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
}

/**
 * Gives the document's elements an `animate` that records each call, since jsdom has no Web
 * Animations, and returns the record. `fail` makes the first call throw.
 */
export function fakeAnimate(window: JSDOM["window"], fail = false): Animated[] {
  const calls: Animated[] = [];
  window.Element.prototype.animate = function (
    this: Element,
    keyframes: Keyframe[],
    options: KeyframeAnimationOptions,
  ) {
    if (fail && calls.length === 0) {
      calls.push({ element: this, keyframes, options });
      throw new Error("the animation failed");
    }
    calls.push({ element: this, keyframes, options });
    return { finished: Promise.resolve(), cancel() {}, finish() {} } as unknown as Animation;
  } as Element["animate"];
  return calls;
}
