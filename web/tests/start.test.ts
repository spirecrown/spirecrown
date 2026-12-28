// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { polyfillDialogs, showPage } from "./dom-helpers";
import type { Page } from "./dom-helpers";

// start.ts is the script play.html, team.html, units.html, games.html, game.html, profile.html, and
// leaderboard.html load. It runs as it is imported, against the page it is in, so each test puts a
// page in the document and then imports it.

const PAGES = [
  "play",
  "team",
  "units",
  "games",
  "game",
  "profile",
  "leaderboard",
] as const satisfies readonly Page[];

const LOADING = "Loading the game…";
const FAILED =
  "The game couldn't start. Reload to try again; if it keeps happening, check your connection.";

const UNITS_LOADING = "Loading the units…";
const UNITS_FAILED =
  "The units couldn't load. Reload to try again; if it keeps happening, check your connection.";

const GAMES_LOADING = "Loading your games…";
const GAMES_FAILED =
  "Your games couldn't load. Reload to try again; if it keeps happening, check your connection.";

const PROFILE_LOADING = "Loading the profile…";
const PROFILE_FAILED =
  "The profile couldn't load. Reload to try again; if it keeps happening, check your connection.";

const LEADERBOARD_LOADING = "Loading the leaderboard…";
const LEADERBOARD_FAILED =
  "The leaderboard couldn't load. Reload to try again; if it keeps happening, check your connection.";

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
  for (const name of PAGES) vi.doMock(`../src/${name}`, standIn(name));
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

/**
 * The alerts that say something. A page may keep an empty one of its own, as games.html may, or a
 * hidden one, as game.html does.
 */
function alerts(): Element[] {
  return [...document.querySelectorAll('[role="alert"]')].filter(
    (alert) => alert.textContent?.trim() !== "" && !alert.closest("[hidden]"),
  );
}

afterEach(() => {
  localStorage.clear();
  for (const name of PAGES) vi.doUnmock(`../src/${name}`);
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("start: loading the page", () => {
  // The unit guide: the units page has its own loading line and failure alert. The replays row
  // gives My games its own as well, and the profiles row a profile, whose heading is empty until
  // the profile arrives. The leaderboard's are its own too.
  it.each([
    ["units", UNITS_LOADING, UNITS_FAILED, "Units"],
    ["games", GAMES_LOADING, GAMES_FAILED, "My games"],
    ["profile", PROFILE_LOADING, PROFILE_FAILED, ""],
    ["leaderboard", LEADERBOARD_LOADING, LEADERBOARD_FAILED, "Leaderboard"],
  ] as const)(
    "start: %s.html says its own loading words, and if it can't load, its own alert with Reload",
    async (page, loadingWords, failedWords, heading) => {
      let fail: (error: Error) => void = () => undefined;
      const loading = new Promise<void>((_resolve, reject) => (fail = reject));
      const reported = vi.fn();
      vi.stubGlobal("reportError", reported);
      const { asked } = await open(page, () => loading);
      expect(asked).toEqual([page]);
      expect(line()?.textContent).toBe(loadingWords);

      fail(new TypeError("Failed to fetch dynamically imported module"));
      const alert = await vi.waitFor(() => {
        const [found] = alerts();
        if (!found) throw new Error("no alert yet");
        return found;
      });
      expect(alert.querySelector("p")?.textContent).toBe(failedWords);
      expect([...alert.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
        "Reload",
      ]);
      expect(document.body.textContent).not.toContain(loadingWords);
      expect(document.querySelector("h1")?.textContent).toBe(heading);
      expect(reported).toHaveBeenCalledOnce();
    },
  );

  // Plan: start reads data-page and imports ./play or ./team. Game archive: or ./game. Profiles:
  // or ./profile. Leaderboard: or ./leaderboard.
  it.each(["play", "team", "game", "profile", "leaderboard"] as const)(
    "start: on %s.html it loads that page's module and no other",
    async (page) => {
      const { asked } = await open(page, async () => undefined);
      expect(asked).toEqual([page]);
    },
  );

  // Replays plan, test 54: "as the play and team cases do." "`PAGES` gains `games: () =>
  // import("./games")`." Its loading line and failure alert are checked above, and Settings below.
  it("start: the games page loads its module", async () => {
    const { asked } = await open("games", async () => undefined);
    expect(asked).toEqual(["games"]);
  });

  // Plan: the loading line shows until the page module resolves and is then removed.
  it.each(["play", "team", "game"] as const)(
    'start: %s.html says "Loading the game…" until its module has run, and then the line is removed',
    async (page) => {
      let finish = (): void => undefined;
      const loading = new Promise<void>((resolve) => (finish = resolve));
      await open(page, () => loading);

      const shown = line();
      expect(shown?.textContent?.trim()).toBe(LOADING);
      expect(shown?.closest("[hidden]")).toBeNull();
      expect(alerts()).toEqual([]);

      finish();
      await vi.waitFor(() => expect(shown?.isConnected).toBe(false));
      expect(document.body.textContent).not.toContain(LOADING);
      expect(alerts()).toEqual([]);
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
        const [found] = alerts();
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
  it.each(PAGES)(
    "start: %s.html has Settings at the end of its header while its module still loads",
    async (page) => {
      await open(page, () => new Promise<void>(() => undefined));
      const header = document.querySelector("header.play-header");
      expect(header?.lastElementChild?.textContent).toBe("Settings");
      expect(document.querySelector("dialog.settings")).not.toBeNull();
    },
  );
});
