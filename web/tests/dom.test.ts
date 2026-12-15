// @vitest-environment jsdom
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  afterNextFrame,
  afterPainted,
  anyDialogOpen,
  createVoice,
  documentOf,
  failureAlert,
  find,
  nextTask,
} from "../src/dom";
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

  it("dom: afterNextFrame resolves after the next frame, in a task of its own", async () => {
    const order: string[] = [];
    // A task queued by a frame callback before it runs first, and resolving within the frame would
    // come before that task.
    requestAnimationFrame(() => {
      order.push("frame");
      setTimeout(() => order.push("task queued in the frame"));
    });
    await afterNextFrame();
    order.push("after");
    expect(order).toEqual(["frame", "task queued in the frame", "after"]);
  });

  describe("afterPainted", () => {
    afterEach(() => vi.unstubAllGlobals());

    // Performance budgets: the play chunk was asked for a frame's callbacks after the offer was
    // shown, before the frame reached the screen, so on CI the offer's paint was sometimes counted
    // after the whole download.
    it("dom: afterPainted waits for the browser to report that element painted, not another", async () => {
      let report: (elements: Element[]) => void = () => undefined;
      const watched: unknown[] = [];
      vi.stubGlobal(
        "PerformanceObserver",
        class {
          static supportedEntryTypes = ["element", "paint"];
          constructor(callback: (list: { getEntries: () => { element: Element }[] }) => void) {
            report = (elements) =>
              callback({ getEntries: () => elements.map((element) => ({ element })) });
          }
          observe(options: unknown): void {
            watched.push(options);
          }
          disconnect(): void {
            report = () => undefined;
          }
        },
      );
      const note = document.createElement("p");
      let painted = false;
      const done = afterPainted(note).then(() => (painted = true));
      report([document.createElement("p")]);
      await nextTask();
      expect(painted).toBe(false);
      report([note]);
      await done;
      expect(painted).toBe(true);
      expect(watched).toEqual([{ type: "element", buffered: true }]);
    });

    // Review: an offer closed before it was painted is never reported, and the game never loaded.
    it("dom: afterPainted ends its wait after the next frame and the wait given, with no report", async () => {
      const disconnected = vi.fn();
      vi.stubGlobal(
        "PerformanceObserver",
        class {
          static supportedEntryTypes = ["element"];
          observe(): void {
            return undefined;
          }
          disconnect = disconnected;
        },
      );
      let frame = 0;
      requestAnimationFrame(() => (frame = performance.now()));
      await afterPainted(document.createElement("p"), 50);
      expect(frame).toBeGreaterThan(0);
      // A timer may fire a millisecond early by the clock's rounding.
      expect(performance.now() - frame).toBeGreaterThanOrEqual(49);
      expect(disconnected).toHaveBeenCalled();
    });

    it("dom: afterPainted, where the browser doesn't report element paints, waits for the next frame", async () => {
      vi.stubGlobal("PerformanceObserver", { supportedEntryTypes: ["paint"] });
      const order: string[] = [];
      requestAnimationFrame(() => order.push("frame"));
      await afterPainted(document.createElement("p"));
      expect(order).toEqual(["frame"]);
    });
  });

  it("dom: nextTask resolves in a task of its own, after the tasks already queued", async () => {
    const order: string[] = [];
    setTimeout(() => order.push("task queued before"));
    const done = nextTask().then(() => order.push("after"));
    await Promise.resolve();
    order.push("microtask");
    await done;
    expect(order).toEqual(["microtask", "task queued before", "after"]);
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
