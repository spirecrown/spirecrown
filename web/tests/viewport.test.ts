import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { followViewport } from "../src/viewport";

/** A page 800 pixels tall, with a visual viewport that a test moves, or none at all. */
function page(withViewport = true) {
  const { window } = new JSDOM("<!doctype html><body></body>");
  const root = window.document.documentElement;
  Object.defineProperty(root, "clientHeight", { value: 800 });
  const seen = Object.assign(new window.EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
  const win = { document: window.document, visualViewport: withViewport ? seen : null };
  followViewport(win as unknown as Window);
  const unseen = (edge: "top" | "bottom") => root.style.getPropertyValue(`--unseen-${edge}`);
  const move = (height: number, offsetTop: number, event = "resize", scale = 1) => {
    Object.assign(seen, { height, offsetTop, scale });
    seen.dispatchEvent(new window.Event(event));
  };
  return { unseen, move };
}

describe("viewport", () => {
  it("viewport: with nothing hidden, nothing is unseen", () => {
    const { unseen } = page();
    expect([unseen("top"), unseen("bottom")]).toEqual(["0px", "0px"]);
  });

  it("viewport: a keyboard over the bottom 300 pixels leaves them unseen", () => {
    const { unseen, move } = page();
    move(500, 0);
    expect([unseen("top"), unseen("bottom")]).toEqual(["0px", "300px"]);
  });

  // Safari scrolls the visual viewport down to show the field the keyboard would cover.
  it("viewport: a visual viewport scrolled down leaves the top unseen too", () => {
    const { unseen, move } = page();
    move(500, 120.4, "scroll");
    expect([unseen("top"), unseen("bottom")]).toEqual(["120px", "180px"]);
  });

  it("viewport: the keyboard gone, nothing is unseen again", () => {
    const { unseen, move } = page();
    move(500, 100);
    move(800, 0);
    expect([unseen("top"), unseen("bottom")]).toEqual(["0px", "0px"]);
  });

  // Safari's visual viewport can briefly be taller than the page as its bars slide away.
  it("viewport: a visual viewport taller than the page never gives a negative value", () => {
    const { unseen, move } = page();
    move(850, 0);
    expect(unseen("bottom")).toBe("0px");
  });

  it("viewport: a pinch zoom leaves nothing unseen, so the dialogs keep their size", () => {
    const { unseen, move } = page();
    move(267, 300, "resize", 3);
    expect([unseen("top"), unseen("bottom")]).toEqual(["0px", "0px"]);
  });

  it("viewport: a browser with no visual viewport sets nothing", () => {
    const { unseen } = page(false);
    expect([unseen("top"), unseen("bottom")]).toEqual(["", ""]);
  });
});
