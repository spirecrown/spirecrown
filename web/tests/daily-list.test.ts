// @vitest-environment jsdom
//
// My games' daily games, games.html's section wired by createDailyList: the account's daily games
// in three groups, each game one link to its room, read again every minute while the page is shown. `fetch` is the
// stand-in server of the account page's tests, so `dailyGames` is the page's own call over it.
// Each test names the test of the daily games plan it is. The page loads the section only on a
// device signed in (games.ts), so a guest's page reads nothing. The plan gives the section no
// return value, so the tests fix this much:
//   - They wait for the server's answer, not for the call, on a clock they wind by hand.
//   - The tests share one document, and a page left listening to it would read along with the
//     next one; what each page adds to the document and the window is taken away after it, and
//     its timers are cleared.
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DailyGames, DailyListing } from "@spirecrown/protocol";
import { rememberName, signedInName } from "../src/account-link";
import { dailyGames } from "../src/api";
import { byClock } from "../src/clock";
import { createDailyList, DAILY_REFRESH_MS } from "../src/daily-list";
import { button, each, loadSheets, shown, showPage, text } from "./dom-helpers";
import { answer, ok, refused, sent, standInServer, waiting } from "./fetch-helpers";
import type { Reply } from "./fetch-helpers";
import { memory } from "./helpers";

const READ = "GET /api/daily";
const SECOND = 1000;
const HOUR = 60 * 60 * SECOND;
const DAY = 24 * HOUR;
// Thursday 10 December 2026, 09:00 UTC.
const NOW = Date.UTC(2026, 11, 10, 9);
// Noon UTC is 9 December wherever the tests run.
const SINCE = Date.UTC(2026, 11, 9, 12);
const UNREACHED = "Spirecrown couldn't be reached. Check your connection and try again.";
const GROUPS = [".your-turn", ".their-turn", ".waiting"];

const MIRA = { kind: "account", name: "mira" } as const;
const TOVA = { kind: "account", name: "tova" } as const;
const BEGUN = { turnTime: "day", arena: false, since: SINCE, begun: true, yourTurn: true } as const;
const WAITING = { ...BEGUN, begun: false, yourTurn: false, deadline: null, opponent: null };

// The listings of the server's test 28, as GET /api/daily orders them.
const ONE_DAY: DailyListing = {
  ...BEGUN,
  room: "k7m2q9xr4t",
  deadline: NOW + DAY + 3 * HOUR,
  opponent: MIRA,
};
const TWO_DAYS: DailyListing = {
  ...BEGUN,
  room: "abcdefghjk",
  turnTime: "three-days",
  deadline: NOW + 2 * DAY,
  opponent: TOVA,
};
const THEIRS: DailyListing = {
  ...BEGUN,
  room: "mnpqrstvwx",
  yourTurn: false,
  deadline: NOW + 5 * HOUR,
  opponent: MIRA,
};
const ARENA: DailyListing = { ...WAITING, room: "zzzzzzzzzz", arena: true };
const LISTED = [ONE_DAY, TWO_DAYS, THEIRS, ARENA];

/** What GET /api/daily answers for these games. */
function listOf(...games: DailyListing[]): Reply {
  return ok({ games, limit: 20 } satisfies DailyGames);
}

// What takes away each listener the page under test added to the document or the window.
const unwire: (() => void)[] = [];

/** Ends the page under test: its listeners are taken away and its timers cleared. */
function leave(): void {
  for (const remove of unwire.splice(0)) remove();
  vi.clearAllTimers();
}

/** Lets every answer that is ready run, and what it started, with no time passing. */
async function answered(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

/**
 * games.html's daily games, wired in place of the page before it, on a device that remembers keltz
 * as signed in. The server answers each read with the next of these, and has answered the first.
 */
async function open(replies: Reply[]) {
  leave();
  showPage("games");
  answer(READ, ...replies);
  const storage = memory();
  rememberName(storage, "keltz");
  const targets = [document, window].map((target) => ({
    target,
    added: vi.spyOn(target, "addEventListener"),
  }));
  createDailyList(document, { read: dailyGames, now: () => NOW, storage });
  for (const { target, added } of targets) {
    for (const [type, listener, options] of added.mock.calls) {
      unwire.push(() => target.removeEventListener(type, listener, options));
    }
    added.mockRestore();
  }
  await answered();
  return storage;
}

/** How many times the page has read its games. */
function reads(): number {
  return sent.filter(({ key }) => key === READ).length;
}

/** The links of a group, first to last. */
function links(group: string): HTMLAnchorElement[] {
  return [...document.querySelectorAll<HTMLAnchorElement>(`${group} .daily-list a`)];
}

/** What the links of a group say, first to last. */
function rows(group: string): string[] {
  return each(`${group} .daily-list a`);
}

/** The time a link tells: its `datetime` as `Date.now` counts it, and its words. */
function timeIn(link: HTMLAnchorElement | undefined): [number, string | null | undefined] {
  const time = link?.querySelector("time");
  return [new Date(time?.getAttribute("datetime") ?? "").getTime(), time?.textContent];
}

/** The tab is hidden, or shown again, and the page hears of it. */
function visibility(state: "hidden" | "visible"): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

/** The page's axe-core violations, each with the elements it names. axe-core keeps its own time. */
async function violations() {
  vi.useRealTimers();
  // jsdom lays nothing out and reads no stylesheet, so colors are checked where the styles are.
  const found = await axe.run(document, { rules: { "color-contrast": { enabled: false } } });
  vi.useFakeTimers();
  return found.violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)]);
}

standInServer();

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  leave();
  vi.useRealTimers();
  delete (document as { visibilityState?: string }).visibilityState;
});

describe("my games", () => {
  // Plan, test 35.
  it("my games: the games are grouped, their turn first, each one link", async () => {
    await open([listOf(...LISTED)]);
    expect(sent.map(({ key }) => key)).toEqual([READ]);
    expect([".daily-signed-out", ".daily-signed-in", ...GROUPS].map(shown)).toEqual([
      false,
      true,
      true,
      true,
      true,
    ]);
    expect(each(".daily-signed-in h3")).toEqual([
      "Your turn",
      "Their turn",
      "Waiting for an opponent",
    ]);

    expect(rows(".your-turn")).toEqual([
      `Against mira, one day a turn: your turn, by ${byClock(ONE_DAY.deadline ?? 0, NOW)} (1 day 3 hours left).`,
      `Against tova, three days a turn: your turn, by ${byClock(TWO_DAYS.deadline ?? 0, NOW)} (2 days left).`,
    ]);
    expect(rows(".their-turn")).toEqual([
      `Against mira, one day a turn: their turn, until ${byClock(THEIRS.deadline ?? 0, NOW)}.`,
    ]);
    expect(rows(".waiting")).toEqual(["One day a turn, open in the arenas since 9 December."]);
    expect(timeIn(links(".your-turn")[0])).toEqual([
      ONE_DAY.deadline,
      byClock(ONE_DAY.deadline ?? 0, NOW),
    ]);

    // Each row is its link and nothing more, so the link's name says the whole row (WCAG 2.4.4).
    const all = GROUPS.flatMap(links);
    expect(all.map((link) => link.getAttribute("href"))).toEqual(
      LISTED.map(({ room }) => `/play?room=${room}`),
    );
    for (const link of all) {
      expect(link.parentElement?.matches("ol.daily-list > li")).toBe(true);
      expect(link.parentElement?.textContent).toBe(link.textContent);
    }

    expect(text(".daily-count")).toBe("You're in 4 of at most 20 daily games.");
    expect(shown(".daily-empty")).toBe(false);
    expect(text(".daily-status")).toBe("");
    expect(button("Try again")).toBeUndefined();
  });

  // Plan, games.css: "the your-turn rows' deadline in bold", in links that My games' kept games
  // otherwise draw bold whole; and the groups' headings in the page's heading font.
  it("my games: only the deadline of the player's own turn is bold, under headings of the page's", async () => {
    await open([listOf(...LISTED)]);
    loadSheets();
    const weight = (element: Element | null | undefined) =>
      element ? getComputedStyle(element).fontWeight : undefined;
    for (const link of GROUPS.flatMap(links)) expect(weight(link), link.textContent).toBe("400");
    expect(links(".your-turn").map((link) => weight(link.querySelector("time")))).toEqual([
      "700",
      "700",
    ]);
    expect(weight(links(".their-turn")[0]?.querySelector("time"))).not.toBe("700");
    const heading = getComputedStyle(document.querySelector(".your-turn h3") as Element);
    expect(heading.fontFamily).toBe("var(--display)");
  });

  // Plan, "Web", games-page.ts: the rows of an invite that waits and of a deleted opponent, and
  // the count at the limit.
  it("my games: a waiting invite, a deleted opponent, and a full list read as they are", async () => {
    const invite: DailyListing = { ...WAITING, room: "zzzzzzzzzz" };
    const deleted: DailyListing = { ...THEIRS, opponent: { kind: "deleted" } };
    await open([listOf(deleted, invite)]);
    expect(rows(".their-turn")).toEqual([
      `Against a deleted player, one day a turn: their turn, until ${byClock(THEIRS.deadline ?? 0, NOW)}.`,
    ]);
    expect(rows(".waiting")).toEqual(["One day a turn, waiting for your friend since 9 December."]);
    // A group with no games is hidden.
    expect(GROUPS.map(shown)).toEqual([false, true, true]);

    const full = Array.from({ length: 20 }, (_v, index) => ({
      ...THEIRS,
      room: `abcdefgh${String(index).padStart(2, "0")}`,
    }));
    await open([listOf(...full)]);
    expect(rows(".their-turn")).toHaveLength(20);
    expect(text(".daily-count")).toBe("You're in 20 daily games, the most at once.");
  });

  // Plan, test 36.
  it("my games: an empty list, a signed-out answer, and a failed read each say so", async () => {
    await open([listOf()]);
    expect([".daily-signed-in", ...GROUPS, ".daily-empty", ".daily-count"].map(shown)).toEqual([
      true,
      false,
      false,
      false,
      true,
      true,
    ]);
    expect(text(".daily-empty")).toBe(
      "You aren't in any daily games. Start one from the arenas, or invite a friend from a new game.",
    );
    expect(text(".daily-count")).toBe("You're in 0 of at most 20 daily games.");

    // The device remembers a name the server no longer takes.
    const storage = await open([refused(401, "signed-out")]);
    expect([".daily-signed-out", ".daily-signed-in"].map(shown)).toEqual([true, false]);
    expect(text(".daily-signed-out")).toBe(
      "Daily games are for signed-in players. Sign in to see yours.",
    );
    expect(signedInName(storage)).toBeNull();

    await open([listOf(...LISTED), "offline", listOf(ONE_DAY)]);
    const before = GROUPS.map(rows);
    await vi.advanceTimersByTimeAsync(DAILY_REFRESH_MS);
    expect(text(".daily-status")).toBe(UNREACHED);
    expect(document.querySelector(".daily-status")?.getAttribute("role")).toBe("status");
    expect(GROUPS.map(rows)).toEqual(before);
    expect(shown(".daily-signed-in")).toBe(true);

    button("Try again")?.click();
    await answered();
    expect(text(".daily-status")).toBe("");
    expect(button("Try again")).toBeUndefined();
    expect(GROUPS.map(rows).map((group) => group.length)).toEqual([1, 0, 0]);
  });

  // Plan, test 37. The rows are keyed by room, so a row that changes is the same element.
  it("my games: a refresh keeps the focus and announces nothing", async () => {
    expect(DAILY_REFRESH_MS).toBe(60 * SECOND);
    const sooner: DailyListing = { ...ONE_DAY, deadline: NOW + 5 * HOUR };
    await open([listOf(...LISTED), listOf(sooner, TWO_DAYS, THEIRS, ARENA)]);
    expect(reads()).toBe(1);

    const [first, second] = links(".your-turn");
    second?.focus();
    expect(document.activeElement).toBe(second);
    await vi.advanceTimersByTimeAsync(DAILY_REFRESH_MS - 1);
    expect(reads()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(reads()).toBe(2);
    expect(rows(".your-turn")[0]).toContain("(5 hours left).");
    expect(links(".your-turn")).toEqual([first, second]);
    expect(document.activeElement).toBe(second);
    expect(text(".daily-status")).toBe("");
    for (const live of document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')) {
      expect(live.textContent?.trim()).toBe("");
    }

    visibility("hidden");
    await vi.advanceTimersByTimeAsync(5 * DAILY_REFRESH_MS);
    expect(reads()).toBe(2);
    visibility("visible");
    await answered();
    expect(reads()).toBe(3);
  });

  // Review: a refresh that failed again read its problem out every minute, a signed-out answer
  // left the refreshes running, and a slow read could draw over a newer one.
  it("my games: a failure is said once, signed out stops the refreshes, and a slow read is dropped", async () => {
    await open([listOf(ONE_DAY), "offline", "offline", "offline"]);
    const status = document.querySelector(".daily-status");
    await vi.advanceTimersByTimeAsync(DAILY_REFRESH_MS);
    expect(status?.textContent).toBe(UNREACHED);
    await vi.advanceTimersByTimeAsync(DAILY_REFRESH_MS);
    expect(reads()).toBe(3);
    expect(status?.textContent).toBe(UNREACHED);
    // Try again says it again, told apart by a no-break space so that it is read.
    button("Try again")?.click();
    await answered();
    expect(status?.textContent).toBe(`${UNREACHED}\u00a0`);

    await open([listOf(ONE_DAY), refused(401, "signed-out"), listOf(ONE_DAY)]);
    await vi.advanceTimersByTimeAsync(DAILY_REFRESH_MS);
    expect(shown(".daily-signed-out")).toBe(true);
    const signedOut = reads();
    await vi.advanceTimersByTimeAsync(5 * DAILY_REFRESH_MS);
    visibility("visible");
    await answered();
    expect(reads()).toBe(signedOut);

    const slow = waiting<Reply>();
    await open([listOf(ONE_DAY), () => slow.promise, listOf(THEIRS)]);
    await vi.advanceTimersByTimeAsync(DAILY_REFRESH_MS);
    visibility("visible");
    await answered();
    expect(GROUPS.map(rows).map((group) => group.length)).toEqual([0, 1, 0]);
    slow.resolve(listOf(TWO_DAYS));
    await answered();
    expect(GROUPS.map(rows).map((group) => group.length)).toEqual([0, 1, 0]);
  });

  // Plan, "Web", games-page.ts: a focused game that moves to another group, and a Try again that
  // worked and is hidden, leave the focus on the heading rather than nowhere.
  it("my games: the focus goes to the heading when its link or Try again goes", async () => {
    const played: DailyListing = { ...ONE_DAY, yourTurn: false };
    await open([listOf(ONE_DAY), listOf(played), "offline", listOf(played)]);
    links(".your-turn")[0]?.focus();
    await vi.advanceTimersByTimeAsync(DAILY_REFRESH_MS);
    expect(rows(".their-turn")).toHaveLength(1);
    expect(document.activeElement?.id).toBe("daily-heading");

    await vi.advanceTimersByTimeAsync(DAILY_REFRESH_MS);
    const again = button("Try again");
    again?.focus();
    again?.click();
    await answered();
    expect(button("Try again")).toBeUndefined();
    expect(document.activeElement?.id).toBe("daily-heading");
  });

  // Plan, test 38.
  it("my games: the page passes axe-core", async () => {
    await open([listOf(...LISTED)]);
    expect(GROUPS.every(shown)).toBe(true);
    expect(await violations()).toEqual([]);
    // The heading can take the focus, and each group is named by its own.
    expect(document.querySelector("h2#daily-heading")?.getAttribute("tabindex")).toBe("-1");
    for (const group of GROUPS) {
      const section = document.querySelector(group);
      const named = document.getElementById(section?.getAttribute("aria-labelledby") ?? "");
      expect(named?.tagName, group).toBe("H3");
      expect(section?.contains(named), group).toBe(true);
    }

    await open([refused(401, "signed-out")]);
    expect(shown(".daily-signed-out")).toBe(true);
    expect(await violations()).toEqual([]);
  });

  // Plan, row 22: My games offline "says so through the existing problem words". The section's
  // script is in the offline copy; one that still can't load fails the page's module, which
  // start.ts reports and answers with "Your games couldn't load."
  it("my games: a section whose script can't load fails the page's module", async () => {
    const fetchFailed = new Error("Failed to fetch dynamically imported module");
    vi.resetModules();
    vi.doMock("../src/game-store", () => ({ openShelf: vi.fn() }));
    vi.doMock("../src/games-page", () => ({ createGamesPage: vi.fn() }));
    vi.doMock("../src/daily-list", () => {
      throw fetchFailed;
    });
    rememberName(localStorage, "mira");
    try {
      // Vitest gives a stand-in's error as the cause of its own.
      await expect(import("../src/games")).rejects.toMatchObject({ cause: fetchFailed });
    } finally {
      rememberName(localStorage, null);
      vi.doUnmock("../src/game-store");
      vi.doUnmock("../src/games-page");
      vi.doUnmock("../src/daily-list");
    }
  });
});
