// @vitest-environment jsdom
//
// The offer of the lessons on the play page: once, to a device never offered them nor begun one,
// made by start.ts as the page loads and answered before or after the page's module carries on.
import axe from "axe-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadLearning, markOffered } from "../src/learn-store";
import { afterOffer, offerLessons } from "../src/lesson-offer";
import { polyfillDialogs, showPage, words } from "./dom-helpers";
import { memory } from "./helpers";

const NOTE =
  "Ten short lessons teach the game on its own board, from moving a unit to a first game against the computer. You can come back to them at any time from Learn.";

function welcome(): HTMLDialogElement {
  return document.querySelector("#welcome") as HTMLDialogElement;
}

beforeEach(() => {
  showPage("play");
  polyfillDialogs();
});

describe("lesson offer", () => {
  it("lesson offer: a device never offered sees New to Spirecrown? once, with Start the lessons focused", () => {
    const storage = memory();
    const carryOn = vi.fn();
    offerLessons(welcome(), storage, "?opponent=computer&start");
    afterOffer(welcome(), carryOn);
    const dialog = welcome();
    expect(dialog.open).toBe(true);
    expect(words(document.getElementById(dialog.getAttribute("aria-labelledby") ?? ""))).toBe(
      "New to Spirecrown?",
    );
    expect(words(document.getElementById(dialog.getAttribute("aria-describedby") ?? ""))).toBe(
      NOTE,
    );
    const focused = document.activeElement;
    expect(words(focused)).toBe("Start the lessons");
    expect(focused?.getAttribute("href")).toBe("/play?lesson=moving");
    expect(loadLearning(storage).offered).toBe(true);
    expect(carryOn).not.toHaveBeenCalled();
  });

  it("lesson offer: Skip or Escape closes it and carries on; it doesn't show again", () => {
    const ways: Record<string, (dialog: HTMLDialogElement) => void> = {
      skip: (dialog) => (dialog.querySelector(".skip") as HTMLButtonElement).click(),
      // A browser fires cancel on Escape, then closes the dialog.
      escape: (dialog) => {
        if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
      },
    };
    for (const [name, close] of Object.entries(ways)) {
      showPage("play");
      const storage = memory();
      const carryOn = vi.fn();
      offerLessons(welcome(), storage, "");
      afterOffer(welcome(), carryOn);
      close(welcome());
      expect(welcome().open, name).toBe(false);
      expect(carryOn).toHaveBeenCalledTimes(1);

      showPage("play");
      const again = vi.fn();
      offerLessons(welcome(), storage, "");
      afterOffer(welcome(), again);
      expect(welcome().open).toBe(false);
      expect(again).toHaveBeenCalledTimes(1);
    }
  });

  it("lesson offer: a device that has begun a lesson isn't offered", () => {
    const storage = memory();
    // A lesson marks the offer as it begins, as play.ts does.
    markOffered(storage);
    const carryOn = vi.fn();
    offerLessons(welcome(), storage, "");
    afterOffer(welcome(), carryOn);
    expect(welcome().open).toBe(false);
    expect(carryOn).toHaveBeenCalledTimes(1);
  });

  it("lesson offer: an address naming a room, a game to watch, the arenas, or a lesson isn't offered", () => {
    for (const search of ["?room=k7m2q9xr4t", "?watch=bad", "?arenas", "?lesson=moving"]) {
      showPage("play");
      const storage = memory();
      offerLessons(welcome(), storage, search);
      expect(welcome().open, search).toBe(false);
      expect(loadLearning(storage).offered, search).toBe(false);
    }
  });

  // Performance budgets: the offer was made once the rules had loaded, so on a phone it was the
  // page's largest paint, 4.6 s in. start.ts makes it at once, and Skip may come before the page's
  // module carries on.
  it("lesson offer: skipped before the page's module loads, the visit carries on when it does", () => {
    offerLessons(welcome(), memory(), "");
    (welcome().querySelector(".skip") as HTMLButtonElement).click();
    const carryOn = vi.fn();
    afterOffer(welcome(), carryOn);
    expect(carryOn).toHaveBeenCalledTimes(1);
  });

  it("lesson offer: the open dialog passes axe-core", async () => {
    offerLessons(welcome(), memory(), "");
    const results = await axe.run(document, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map(({ id, nodes }) => `${id}: ${nodes.length}`)).toEqual([]);
  });
});
