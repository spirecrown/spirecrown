// @vitest-environment jsdom
//
// The play page and new versions before an online game: play.ts runs on play.html, as start.ts
// would load it, at a room's link or at the address an update reloaded to.
import { afterEach, describe, expect, it, vi } from "vitest";
import { offerLessons } from "../src/lesson-offer";
import { polyfillDialogs, showPage, words } from "./dom-helpers";
import { memory, ROOM } from "./helpers";

/**
 * Opens play.html at `address` and runs play.ts on it, after start.ts's offer of the lessons when
 * the device is `fresh`, never offered them.
 */
async function openPlay(address: string, fresh = false): Promise<void> {
  showPage("play");
  polyfillDialogs();
  // The clock the page ticks a game on is left still.
  vi.useFakeTimers({ toFake: ["setInterval"] });
  history.replaceState(null, "", address);
  const welcome = document.querySelector<HTMLDialogElement>("dialog#welcome");
  if (fresh && welcome) offerLessons(welcome, memory(), location.search);
  await import("../src/play");
}

/**
 * Stands in for the page's update check, which says whether a new version is ready, and for the
 * takeover, which `applies` or not.
 */
function newVersion(ready: boolean, applies = true) {
  const applyLatest = vi.fn(async () => applies);
  vi.doMock("../src/offline", async (original) => ({
    ...(await original<typeof import("../src/offline")>()),
    ensureLatest: async () => ready,
    applyLatest,
  }));
  return applyLatest;
}

/** The addresses of the sockets the page opens, none of which ever connects. */
function sockets(): string[] {
  const opened: string[] = [];
  vi.stubGlobal(
    "WebSocket",
    class extends EventTarget {
      constructor(url: string) {
        super();
        opened.push(url);
      }
      send(): void {}
      close(): void {}
    },
  );
  return opened;
}

afterEach(() => {
  vi.doUnmock("../src/offline");
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetModules();
  history.replaceState(null, "", "/");
});

describe("play: a new version before an online game", () => {
  // Offline plan, decision 12, and play-page.test.ts's addition (this file runs the page's module,
  // which needs a document, so it is not in play-page.test.ts, which reads the HTML in Node).
  it("play: /play?updated opens the dialog on the online choice, saying the page is up to date, and the address drops updated", async () => {
    await openPlay("/play?opponent=online&updated");

    const dialog = document.querySelector<HTMLDialogElement>("dialog#setup");
    expect(dialog?.open).toBe(true);
    const note = document.getElementById(dialog?.getAttribute("aria-describedby") ?? "");
    expect(words(note)).toBe("Spirecrown is up to date. Press Start to create your game.");
    expect(note?.hidden).toBe(false);
    expect(dialog?.querySelector<HTMLInputElement>('input[name="opponent"]:checked')?.value).toBe(
      "online",
    );
    expect(location.search).toBe("");
  });

  // Review: start.ts offers the lessons on this visit too, and the dialog opened over the offer at
  // once, which then stayed open over the online game.
  it("play: /play?updated on a device never offered the lessons opens the dialog once the offer is answered", async () => {
    await openPlay("/play?opponent=online&updated", true);
    const welcome = document.querySelector<HTMLDialogElement>("dialog#welcome");
    const dialog = document.querySelector<HTMLDialogElement>("dialog#setup");
    expect(welcome?.open).toBe(true);
    expect(dialog?.open).toBe(false);

    welcome?.close();
    expect(dialog?.open).toBe(true);
    const note = document.getElementById(dialog?.getAttribute("aria-describedby") ?? "");
    expect(words(note)).toBe("Spirecrown is up to date. Press Start to create your game.");
  });

  it("play: a room's link on an old version reloads onto the new one before it joins", async () => {
    const applyLatest = newVersion(true);
    const opened = sockets();
    await openPlay(`/play?room=${ROOM}`);
    expect(applyLatest).toHaveBeenCalledOnce();
    expect(opened).toEqual([]);
  });

  // Review: a new version that never took over reloaded the page onto the old one, again and
  // again, so it never joined.
  it("play: a room's link joins on the version it has when the new one doesn't take over", async () => {
    const applyLatest = newVersion(true, false);
    const opened = sockets();
    await openPlay(`/play?room=${ROOM}`);
    expect(applyLatest).toHaveBeenCalledOnce();
    expect(opened).toHaveLength(1);
  });

  it("play: a room's link on the server's version joins at once", async () => {
    const applyLatest = newVersion(false);
    const opened = sockets();
    await openPlay(`/play?room=${ROOM}`);
    expect(applyLatest).not.toHaveBeenCalled();
    expect(opened).toHaveLength(1);
    expect(new URL(opened[0] ?? "").pathname).toBe(`/api/rooms/${ROOM}`);
  });
});
