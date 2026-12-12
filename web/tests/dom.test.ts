// @vitest-environment jsdom
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { anyDialogOpen, createVoice, documentOf, failureAlert, find } from "../src/dom";
import { frame } from "./dom-helpers";

describe("dom", () => {
  // Plan: the pages' key handlers ignore every key while any <dialog> is open.
  it("dom: anyDialogOpen is false with every dialog closed and true while any one is open", () => {
    const doc = new JSDOM("<!doctype html><body><dialog></dialog><dialog></dialog></body>").window
      .document;
    expect(anyDialogOpen(doc)).toBe(false);
    doc.querySelectorAll("dialog")[1]?.setAttribute("open", "");
    expect(anyDialogOpen(doc)).toBe(true);
  });

  it("dom: documentOf gives a node's document, and a document itself", () => {
    const doc = new JSDOM("<!doctype html><body><p></p></body>").window.document;
    expect(documentOf(doc)).toBe(doc);
    expect(documentOf(doc.body)).toBe(doc);
  });

  // Review: the play and team pages and the How to play dialog each built this alert by hand.
  it("dom: failureAlert is an alert holding the words and a button that runs retry", () => {
    const doc = new JSDOM("<!doctype html><body></body>").window.document;
    const retry = vi.fn();
    const alert = failureAlert(doc, "It couldn't load.", "Try again", retry);
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.querySelector("p")?.textContent).toBe("It couldn't load.");
    const button = alert.querySelector("button");
    expect(button?.getAttribute("type")).toBe("button");
    expect(button?.textContent).toBe("Try again");
    button?.click();
    expect(retry).toHaveBeenCalledOnce();
  });

  it("dom: find gives the first match under the root, and names the selector the page lacks", () => {
    const doc = new JSDOM('<!doctype html><body><p class="a">1</p><p class="a">2</p></body>').window
      .document;
    expect(find(doc.body, ".a").textContent).toBe("1");
    expect(() => find(doc, ".b")).toThrow("The page has no .b");
  });

  // Review: a delayed game's turn reaches a spectator as several entries at once, and each
  // replaced the last in the live region, so a screen reader could read only the last.
  it("voice: words said in one frame stay in the region together, and the next frame starts afresh", async () => {
    const region = document.createElement("p");
    const say = createVoice(document, region);
    say("North moves.");
    say("North attacks.");
    say("South to move.");
    expect(region.textContent).toBe("North moves. North attacks. South to move.");
    await frame();
    say("South moves.");
    expect(region.textContent).toBe("South moves.");
  });
});
