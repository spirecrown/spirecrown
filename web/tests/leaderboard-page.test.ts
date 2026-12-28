// @vitest-environment jsdom
//
// The leaderboard, leaderboard.html wired by showLeaderboard: the list loaded from the API, in a
// table with each player's rank, name, and rating, and when it was made; or the words for a list
// with no one on it, or one not made yet; or the problem that kept it from loading, with a way to
// try again. `fetch` is the stand-in server of the account page's tests. Each test names the test
// of the leaderboard plan it is.
import { describe, expect, it, vi } from "vitest";
import { SITE } from "@spirecrown/protocol/downloads";
import { LEADERBOARD_SIZE, LISTED_DAYS, REFRESH_MINUTES } from "@spirecrown/protocol/leaderboard";
import type { Leaderboard } from "@spirecrown/protocol/leaderboard";
import { PROBLEMS } from "../src/api";
import { showLeaderboard } from "../src/leaderboard-page";
import { button, each, read, shown, showPage, text } from "./dom-helpers";
import { answer, ok, sent, settle, standInServer } from "./fetch-helpers";

const LOAD = "GET /api/leaderboard";
const UPDATED = "Updated 10 December 2026 at 14:30 UTC.";
const NO_ONE =
  "No one is on the leaderboard yet. Play rated games in the arenas: once your rating settles, you are listed for every week in which you play one.";
const BEING_MADE = "The leaderboard is being made. Come back in 10 minutes.";

/** The list of the plan's "What the player sees", made at 14:30 UTC on 10 December 2026. */
function list(over: Partial<Leaderboard> = {}): Leaderboard {
  return {
    refreshedAt: Date.UTC(2026, 11, 10, 14, 30),
    players: [
      { name: "mira", rating: 1742 },
      { name: "keltz", rating: 1612 },
      { name: "ana", rating: 1500 },
    ],
    ...over,
  };
}

/** Which of the page's three states are shown: the table, the empty list's words, and the failed load. */
function states(): boolean[] {
  return [".leaderboard", ".leaderboard-empty", ".leaderboard-failed"].map(shown);
}

/** The table's rows, each as its cells read. */
function table(): string[][] {
  return [...document.querySelectorAll(".leaderboard tbody tr")].map((row) =>
    [...row.children].map((cell) => cell.textContent?.trim() ?? ""),
  );
}

/** The empty section's link to the arenas, as [its words, its address]. */
function arenasLink(): (string | null | undefined)[] {
  const link = document.querySelector(".leaderboard-empty a");
  return [link?.textContent, link?.getAttribute("href")];
}

const TO_ARENAS = ["Play a rated game in the arenas", "/play?arenas"];

/** leaderboard.html, wired, after the server answered. */
async function open(): Promise<void> {
  showPage("leaderboard");
  await showLeaderboard(document);
  await settle();
}

standInServer();

describe("leaderboard page", () => {
  // Plan, test 14. The heading is in the page as built, so the focus stays where it was.
  it("leaderboard page: the players in a table, ranked, each linked to their profile", async () => {
    answer(LOAD, ok(list()));
    await open();
    expect(sent.map(({ key }) => key)).toEqual([LOAD]);
    expect(states()).toEqual([true, false, false]);

    expect(table()).toEqual([
      ["1", "mira", "1742"],
      ["2", "keltz", "1612"],
      ["3", "ana", "1500"],
    ]);
    const [rank, player, rating] = document.querySelector(".leaderboard tbody tr")?.children ?? [];
    expect(rank?.matches("td")).toBe(true);
    expect(player?.matches('th[scope="row"]')).toBe(true);
    expect(rating?.matches("td")).toBe(true);
    const link = player?.querySelector("a");
    expect(link?.textContent).toBe("mira");
    expect(link?.getAttribute("href")).toBe(`${location.origin}/@/mira`);

    expect(each(".leaderboard thead th")).toEqual(["Rank", "Player", "Rating"]);
    expect(document.querySelectorAll('.leaderboard thead th[scope="col"]')).toHaveLength(3);
    expect(text(".leaderboard caption")).toBe("Players by rating, highest first");

    expect(shown(".leaderboard-updated")).toBe(true);
    expect(text(".leaderboard-updated")).toBe(UPDATED);
    expect(document.querySelector(".leaderboard-updated time")?.getAttribute("datetime")).toBe(
      "2026-12-10T14:30:00.000Z",
    );

    expect(document.title).toBe("Leaderboard | Spirecrown");
    expect(document.activeElement).toBe(document.body);
  });

  // The apps serve no profile, which only the server draws, so there each name links the site's,
  // which the app opens in the browser.
  it("leaderboard page: in the apps, each name links the profile on the site", async () => {
    answer(LOAD, ok(list()));
    vi.stubGlobal("location", new URL("tauri://localhost/leaderboard"));
    try {
      await open();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(document.querySelector(".leaderboard tbody a")?.getAttribute("href")).toBe(
      `${SITE}/@/mira`,
    );
  });

  // Plan, test 15.
  it("leaderboard page: no one listed says how to get on it", async () => {
    answer(LOAD, ok(list({ players: [] })));
    await open();
    expect(states()).toEqual([false, true, false]);
    expect(text(".leaderboard-empty p")).toBe(NO_ONE);
    expect(arenasLink()).toEqual(TO_ARENAS);
    expect(shown(".leaderboard-updated")).toBe(true);
    expect(text(".leaderboard-updated")).toBe(UPDATED);
  });

  // Plan, test 16. The first refresh comes within minutes of a deploy.
  it("leaderboard page: before the first refresh it says the list is being made", async () => {
    answer(LOAD, ok(list({ refreshedAt: null, players: [] })));
    await open();
    expect(states()).toEqual([false, true, false]);
    expect(text(".leaderboard-empty p")).toBe(BEING_MADE);
    expect(arenasLink()).toEqual(TO_ARENAS);
    expect(shown(".leaderboard-updated")).toBe(false);
  });

  // Plan, test 17. The alert reads the words, from PROBLEMS, and the focus stays where it was.
  // Review: a Try again that loads hides the alert that holds the focus, so the focus goes to the
  // heading.
  it("leaderboard page: a failed load says why and tries again", async () => {
    answer(LOAD, "offline", ok(list()));
    await open();
    expect(states()).toEqual([false, false, true]);
    expect(document.querySelector(".leaderboard-failed")?.getAttribute("role")).toBe("alert");
    expect(text(".leaderboard-failed p")).toBe(PROBLEMS.network);
    expect(PROBLEMS.network).toBe(
      "Spirecrown couldn't be reached. Check your connection and try again.",
    );
    expect(document.activeElement).toBe(document.body);

    const again = button("Try again");
    again?.focus();
    again?.click();
    await settle();
    expect(sent.map(({ key }) => key)).toEqual([LOAD, LOAD]);
    expect(states()).toEqual([true, false, false]);
    expect(table()).toHaveLength(3);
    expect(document.activeElement).toBe(document.querySelector("h1"));

    answer(LOAD, { status: 429 });
    await open();
    expect(states()).toEqual([false, false, true]);
    expect(text(".leaderboard-failed p")).toBe(
      "Too many tries from your network. Wait a minute and try again.",
    );
  });

  // Plan, test 18. The page's rules are words in leaderboard.html, and the numbers in them are
  // the protocol's. Search engines may list the page, at its clean address, which the sitemap
  // names. start.ts loads its module by its data-page, as start.test.ts checks.
  it("leaderboard page: the rules name LISTED_DAYS and REFRESH_MINUTES, and search engines may list it", () => {
    showPage("leaderboard");
    const rules = text(".leaderboard-rules");
    expect(rules).toContain(`The ${LEADERBOARD_SIZE} `);
    expect(rules).toContain(`last ${LISTED_DAYS} days`);
    expect(rules).toContain(`every ${REFRESH_MINUTES} minutes`);
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
    const canonical = "https://spirecrown.com/leaderboard";
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(canonical);
    expect(read("public/sitemap.xml")).toContain(`<loc>${canonical}</loc>`);
    expect(document.body.dataset["page"]).toBe("leaderboard");
  });
});
