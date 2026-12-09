import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { wireZoom } from "../src/zoom";
import { memory } from "./helpers";

function drawn(storage: ReturnType<typeof memory>) {
  const doc = new JSDOM(
    '<div id="board"><button id="zoom" aria-pressed="false">Larger board</button></div>',
  ).window.document;
  const button = doc.querySelector<HTMLButtonElement>("#zoom");
  const wrap = doc.querySelector<HTMLElement>("#board");
  if (!button || !wrap) throw new Error("no zoom toggle");
  wireZoom(button, wrap, storage);
  return { button, wrap };
}

describe("zoom: the larger board on a phone", () => {
  // Review (2.5.8): a toggle draws the board larger so its tiles can be tapped.
  it("zoom: the toggle is pressed and the board marked larger, and back", () => {
    const { button, wrap } = drawn(memory());
    expect(button.getAttribute("aria-pressed")).toBe("false");
    button.click();
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(wrap.classList.contains("is-zoomed")).toBe(true);
    button.click();
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(wrap.classList.contains("is-zoomed")).toBe(false);
  });

  it("zoom: the choice is remembered for the visit", () => {
    const storage = memory();
    drawn(storage).button.click();
    const again = drawn(storage);
    expect(again.button.getAttribute("aria-pressed")).toBe("true");
    expect(again.wrap.classList.contains("is-zoomed")).toBe(true);
  });
});
