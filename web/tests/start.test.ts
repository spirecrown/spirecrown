// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { polyfillDialogs, showPage } from "./dom-helpers";
import type { Page } from "./dom-helpers";

// start.ts is the script play.html, team.html, and units.html load. It runs as it is imported,
// against the page it is in, so each test puts a page in the document and then imports it.

const LOADING = "Loading the game…";
const FAILED =
  "The game couldn't start. Reload to try again; if it keeps happening, check your connection.";

const UNITS_LOADING = "Loading the units…";
const UNITS_FAILED =
  "The units couldn't load. Reload to try again; if it keeps happening, check your connection.";

/**
 * Opens the page and runs start.ts on it. Every page module is stood in for: `load` is how the
 * one start.ts asks for loads, and `asked` names it. Resolves once start.ts has asked.
 */
async function open(page: Page, load: () => Promise<void>): Promise<{ asked: Page[] }> {
  showPage(page);
  polyfillDialogs();
  const asked: Page[] = [];
  const standIn = (name: Page) => async () => {
    asked.push(name);
    await load();
    return {};
  };
  vi.doMock("../src/play", standIn("play"));
  vi.doMock("../src/team", standIn("team"));
  vi.doMock("../src/units", standIn("units"));
  // However start.ts ends when the load fails, the page is what the tests look at; but if it
  // stops before it asks for a module, that is the failure to report.
  let stopped: unknown;
  void import("../src/start").catch((error: unknown) => (stopped = error));
  await vi.waitFor(() => {
    if (asked.length === 0) throw stopped ?? new Error("start.ts has asked for no page module");
  });
  return { asked };
}

function line(): Element | null {
  return document.querySelector('[role="status"]');
}

afterEach(() => {
  localStorage.clear();
  vi.doUnmock("../src/play");
  vi.doUnmock("../src/team");
  vi.doUnmock("../src/units");
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("start: loading the page", () => {
  // The unit guide: the units page has its own loading line and failure alert.
  it("start: the units page says Loading the units…, and if it can't load, the units' alert with Reload", async () => {
    let fail: (error: Error) => void = () => undefined;
    const loading = new Promise<void>((_resolve, reject) => (fail = reject));
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    const { asked } = await open("units", () => loading);
    expect(asked).toEqual(["units"]);
    expect(line()?.textContent).toBe(UNITS_LOADING);

    fail(new TypeError("Failed to fetch dynamically imported module"));
    const alert = await vi.waitFor(() => {
      const found = document.querySelector('[role="alert"]');
      if (!found) throw new Error("no alert yet");
      return found;
    });
    expect(alert.querySelector("p")?.textContent).toBe(UNITS_FAILED);
    expect([...alert.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "Reload",
    ]);
    expect(document.body.textContent).not.toContain(UNITS_LOADING);
    expect(document.querySelector("h1")?.textContent).toBe("Units");
    expect(reported).toHaveBeenCalledOnce();
  });

  // Plan: start reads data-page and imports ./play or ./team.
  it.each(["play", "team"] as const)(
    "start: on %s.html it loads that page's module and no other",
    async (page) => {
      const { asked } = await open(page, async () => undefined);
      expect(asked).toEqual([page]);
    },
  );

  // Plan: the loading line shows until the page module resolves and is then removed.
  it.each(["play", "team"] as const)(
    'start: %s.html says "Loading the game…" until its module has run, and then the line is removed',
    async (page) => {
      let finish = (): void => undefined;
      const loading = new Promise<void>((resolve) => (finish = resolve));
      await open(page, () => loading);

      const shown = line();
      expect(shown?.textContent?.trim()).toBe(LOADING);
      expect(shown?.closest("[hidden]")).toBeNull();
      expect(document.querySelector('[role="alert"]')).toBeNull();

      finish();
      await vi.waitFor(() => expect(shown?.isConnected).toBe(false));
      expect(document.body.textContent).not.toContain(LOADING);
      expect(document.querySelector('[role="alert"]')).toBeNull();
    },
  );

  // Legal pages plan: start.ts writes the footer's year before it loads the page, so the year is
  // right even when the game can't start.
  it.each(["play", "team", "units"] as const)(
    "start: %s.html's footer reads this year before its module loads",
    async (page) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2031-03-01T12:00:00Z"));
      let year: string | null | undefined;
      await open(page, async () => {
        year = document.querySelector("footer [data-year]")?.textContent;
      });
      expect(year).toBe("2031");
    },
  );

  // Review: the Larger board was wired only once the rules had loaded, so the room kept for the
  // board was the smaller board's and the panel moved down when the larger board arrived.
  it("start: on play.html a Larger board chosen in Settings is shown before the module loads", async () => {
    localStorage.setItem("spirecrown.settings", JSON.stringify({ size: "larger" }));
    let shown: [boolean | undefined, string | null | undefined] = [undefined, undefined];
    await open("play", async () => {
      shown = [
        document.querySelector("#board")?.classList.contains("is-zoomed"),
        document.querySelector("#zoom-board")?.getAttribute("aria-pressed"),
      ];
    });
    expect(shown).toEqual([true, "true"]);
  });

  // Performance budgets: the offer was made once the rules had loaded, so on a phone it was the
  // play page's largest paint, 4.6 s after Play now.
  it("start: on play.html the lessons are offered before the module loads", async () => {
    let offered: boolean | undefined;
    await open("play", async () => {
      offered = document.querySelector<HTMLDialogElement>("#welcome")?.open;
    });
    expect(offered).toBe(true);
  });

  // Plan: a rejected load shows the alert and a Reload button that reloads. Review: the alert
  // is worded to be true for a bug in the page's module as well as a failed download. Errors-report
  // plan: the error goes to reportError, which logs it as uncaught and reports it to the server.
  it.each([
    ["play", "can't load", new TypeError("Failed to fetch dynamically imported module")],
    ["team", "can't load", new TypeError("Failed to fetch dynamically imported module")],
    ["play", "throws as it runs", new RangeError("a bug in the page")],
    ["team", "throws as it runs", new RangeError("a bug in the page")],
  ] as const)(
    "start: when %s.html's module %s, an alert says so, with a Reload button that reloads, and the error is reported",
    async (page, _how, error) => {
      const reload = vi.fn();
      vi.stubGlobal("location", { reload });
      const reported = vi.fn();
      vi.stubGlobal("reportError", reported);
      await open(page, () => Promise.reject(error));

      const alert = await vi.waitFor(() => {
        const found = document.querySelector('[role="alert"]');
        if (!found) throw new Error("no alert yet");
        return found;
      });
      expect(alert.textContent).toContain(FAILED);
      expect(document.body.textContent).not.toContain(LOADING);
      // Vitest wraps an error thrown by a stood-in module, with the error as its cause.
      expect(reported).toHaveBeenCalledOnce();
      const [shown] = reported.mock.calls[0] ?? [];
      expect(shown === error || (shown as Error).cause === error).toBe(true);

      const button = [...document.querySelectorAll("button")].find(
        (each) => each.textContent?.trim() === "Reload",
      );
      expect(reload).not.toHaveBeenCalled();
      button?.click();
      // After asking for a new version, which a page no service worker serves never has.
      await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    },
  );
});

describe("start: settings", () => {
  // Settings plan: the Settings button and dialog are built by start.ts, before the page's rules
  // load, so they work on a slow connection and even when the page fails to start.
  it.each(["play", "team", "units"] as const)(
    "start: %s.html has Settings at the end of its header while its module still loads",
    async (page) => {
      await open(page, () => new Promise<void>(() => undefined));
      const header = document.querySelector("header.play-header");
      expect(header?.lastElementChild?.textContent).toBe("Settings");
      expect(document.querySelector("dialog.settings")).not.toBeNull();
    },
  );
});
