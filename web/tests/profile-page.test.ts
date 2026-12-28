// @vitest-environment jsdom
//
// A player's profile, profile.html wired by showProfile: the account the address names, loaded
// from the API, with its rating, its chart, its totals, its units, and its games; or a closed
// account; or No such player; or the problem that kept it from loading, with a way to try again.
// `fetch` is the stand-in server of the account page's tests. Each test names the test of the
// profiles plan it is.
//
// The plan has the page read the name from `location`; the tests hand showProfile the address, as
// the game page's hand showGame its own.
import { beforeEach, describe, expect, it } from "vitest";
import type { GameHistory, Profile } from "@spirecrown/protocol";
import { ACCOUNT_KEY } from "../src/account-link";
import { PROBLEMS } from "../src/api";
import { showProfile } from "../src/profile-page";
import { ENDED, GAME, listing } from "./archive-helpers";
import {
  button,
  each,
  isShown,
  polyfillDialogs,
  read,
  shown,
  shownText,
  showPage,
  text,
} from "./dom-helpers";
import { answer, ok, refused, sent, settle, standInServer } from "./fetch-helpers";
import type { Reply } from "./fetch-helpers";
import { fakeStorage } from "./helpers";

type Open = Extract<Profile, { kind: "open" }>;

const LOAD = "GET /api/players/keltz";
const GAMES = `${LOAD}/games`;
const NOT_RATED = "Not rated yet. Rated games in the arenas give a rating.";
const MISSING =
  "No Spirecrown player has this name. A profile is gone once its account is deleted.";

function deviationWords(deviation: number): string {
  return `Rating deviation: ${deviation}. The lower it is, the surer the rating; above 110 the rating is provisional and shown with a question mark.`;
}

/** Noon UTC on this day; the month counts from 1. */
function noon(year: number, month: number, date: number): number {
  return Date.UTC(year, month - 1, date, 12);
}

/**
 * keltz's profile in the numbers of the plan's "What the player sees": joined on 10 December
 * 2026, rated 1612 over 48 rated games, with 120 games in all and a chart of four days.
 */
function profile(over: Partial<Open> = {}): Open {
  return {
    kind: "open",
    name: "keltz",
    joinedAt: noon(2026, 12, 10),
    rating: { rating: 1612, provisional: false, deviation: 62, games: 48 },
    history: [
      { at: noon(2026, 12, 10), rating: 1742, provisional: true },
      { at: noon(2026, 12, 20), rating: 1420, provisional: false },
      { at: noon(2027, 2, 1), rating: 1650, provisional: false },
      { at: noon(2027, 3, 3), rating: 1612, provisional: false },
    ],
    totals: { games: 120, won: 64, lost: 50, drew: 6 },
    units: [
      { unit: "knight", games: 110 },
      { unit: "cleric", games: 74 },
      { unit: "scout", games: 61 },
      { unit: "pyromancer", games: 40 },
      { unit: "assassin", games: 12 },
    ],
    tournaments: [],
    ...over,
  };
}

function history(games: GameHistory["games"] = [], next: string | null = null): Reply {
  return ok({ games, next } satisfies GameHistory);
}

/** Which of the page's three states are shown: the profile, No such player, and the failed load. */
function states(): boolean[] {
  return [".profile", ".profile-missing", ".profile-failed"].map(shown);
}

/** The requests sent so far, as "METHOD path". */
function asked(): string[] {
  return sent.map(({ key }) => key);
}

/**
 * profile.html at this address, wired, after the server answered; signed in on this device or not,
 * and in one of the apps or not.
 */
async function open(
  pathname = "/@/keltz",
  signedInAs: string | null = null,
  app = false,
): Promise<void> {
  showPage("profile");
  polyfillDialogs();
  const storage = fakeStorage();
  if (signedInAs) storage.setItem(ACCOUNT_KEY, signedInAs);
  await showProfile(document, storage, { pathname }, app);
  await settle();
}

function expectMissing(): void {
  expect(states()).toEqual([false, true, false]);
  const heading = document.querySelector(".profile-missing h1");
  expect(heading?.textContent).toBe("No such player");
  expect(document.activeElement).toBe(heading);
  expect(document.title).toBe("No such player | Spirecrown");
  const section = document.querySelector(".profile-missing");
  expect(section && shownText(section)).toBe(`No such player ${MISSING} Play a game`);
  expect(document.querySelector(".profile-missing a")?.getAttribute("href")).toBe("/play");
}

standInServer();

// A profile with no games to list, unless a test gives it some.
beforeEach(() => {
  answer(GAMES, history());
});

describe("profile page", () => {
  // Plan, test 24. The plan gives this test "test 3's numbers" and then the words of "What the
  // player sees", which are other numbers; the words are held.
  it("profile page: an open profile shows its name, joined day, rating, deviation, totals, and units", async () => {
    answer(LOAD, ok(profile()));
    await open();
    expect(asked()).toEqual([LOAD, GAMES]);
    expect(states()).toEqual([true, false, false]);
    expect(text(".profile h1")).toBe("keltz");
    expect(document.activeElement).toBe(document.querySelector(".profile h1"));
    expect(document.title).toBe("keltz | Spirecrown");
    expect(text(".profile-joined")).toBe("Joined 10 December 2026.");
    expect(shown(".profile-closed")).toBe(false);

    expect(text(".profile-rating")).toBe("1612, from 48 rated games.");
    expect(shown(".profile-deviation")).toBe(true);
    expect(text(".profile-deviation")).toBe(deviationWords(62));
    expect(document.querySelector(".rating-chart figure svg")?.getAttribute("role")).toBe("img");
    expect(text("#rating-chart-summary")).toContain(
      "keltz's rating by day, from 1742? on 10 December 2026 to 1612 on 3 March 2027.",
    );

    expect(text(".profile-totals")).toBe("120 games: 64 won, 50 lost, 6 drawn.");
    expect(shown(".units-heading")).toBe(true);
    expect(text(".units-heading")).toBe("Units played most");
    expect(each(".profile-units li")).toEqual([
      "Vanguard, in 110 of 120 games",
      "Mender, in 74 of 120 games",
      "Longbow, in 61 of 120 games",
      "Flamecaster, in 40 of 120 games",
      "Shade, in 12 of 120 games",
    ]);

    // One of each reads without its plural.
    answer(
      LOAD,
      ok(
        profile({
          rating: { rating: 1742, provisional: true, deviation: 397, games: 1 },
          history: [{ at: noon(2026, 12, 10), rating: 1742, provisional: true }],
          totals: { games: 1, won: 1, lost: 0, drew: 0 },
          units: [{ unit: "knight", games: 1 }],
        }),
      ),
    );
    await open();
    expect(text(".profile-rating")).toBe("1742?, provisional, from 1 rated game.");
    expect(text(".profile-totals")).toBe("1 game: 1 won, 0 lost, 0 drawn.");
    expect(each(".profile-units li")).toEqual(["Vanguard, in 1 of 1 game"]);
  });

  // Plan, test 25.
  it("profile page: a provisional rating says so, and an unrated one says Not rated yet", async () => {
    const days = [10, 11, 12].map((date) => ({
      at: noon(2026, 12, date),
      rating: 1500,
      provisional: true,
    }));
    answer(
      LOAD,
      ok(
        profile({
          rating: { rating: 1500, provisional: true, deviation: 251, games: 3 },
          history: days,
        }),
      ),
    );
    await open();
    expect(text(".profile-rating")).toBe("1500?, provisional, from 3 rated games.");
    expect(text(".profile-deviation")).toBe(deviationWords(251));
    expect(text(".rating-chart .chart-key")).toBe(
      "Dashed line: a provisional rating, shown with a question mark.",
    );

    answer(LOAD, ok(profile({ rating: null, history: [] })));
    await open();
    expect(text(".profile-rating")).toBe(NOT_RATED);
    expect(shown(".profile-deviation")).toBe(false);
    expect(document.querySelector(".rating-chart")?.childElementCount).toBe(0);
    expect(shownText(document.querySelector(".profile") ?? undefined)).not.toContain(
      "Rating deviation",
    );
    // Its games and its totals show all the same.
    expect(text(".profile-totals")).toBe("120 games: 64 won, 50 lost, 6 drawn.");
  });

  // Plan, test 26.
  it("profile page: no games and no units", async () => {
    answer(
      LOAD,
      ok(
        profile({
          rating: null,
          history: [],
          totals: { games: 0, won: 0, lost: 0, drew: 0 },
          units: [],
        }),
      ),
    );
    await open();
    expect(states()).toEqual([true, false, false]);
    expect(text(".profile-totals")).toBe("No games yet.");
    expect(shown(".units-heading")).toBe(false);
    expect(shown(".profile-units")).toBe(false);
    expect(each(".profile .game-list li")).toEqual([]);
    expect(shown(".games-empty")).toBe(true);
    expect(text(".games-empty")).toBe("No finished online games yet.");
    expect(button("Show older games")).toBeUndefined();
  });

  // Plan, test 27. A rated game's line ends with the change to this player's rating; the next
  // page is asked for by the cursor the first answer gave, as on the account page.
  it("profile page: the recent games come from the player's games route and page on", async () => {
    const march = noon(2027, 3, 3);
    const rated = listing({
      endedAt: march,
      opponent: { kind: "account", name: "mira" },
      rating: {
        before: { rating: 1601, provisional: false },
        after: { rating: 1612, provisional: false },
      },
    });
    const next = `${march}-${GAME}`;
    answer(LOAD, ok(profile()));
    answer(GAMES, history([rated], next));
    answer(`${GAMES}?before=${next}`, history([listing({ id: "a1b2c3d4e5", endedAt: ENDED })]));
    await open();
    expect(text("#games-heading")).toBe("Recent games");
    expect(shown(".games-empty")).toBe(false);

    const link = document.querySelector<HTMLAnchorElement>(".profile .game-list li a");
    expect(link?.getAttribute("href")).toBe(`/g/${GAME}`);
    expect(link?.textContent).toBe("3 March 2027: won against mira as North");
    expect(each(".profile .game-list li")).toEqual([
      "3 March 2027: won against mira as North, 42 turns. Rated: 1601 to 1612, up 11.",
    ]);

    button("Show older games")?.click();
    await settle();
    expect(asked()).toEqual([LOAD, GAMES, `${GAMES}?before=${next}`]);
    const older = each(".profile .game-list li");
    expect(older).toHaveLength(2);
    expect(older[1]).toContain("10 December 2026: won against Guest as North, 42 turns");
    expect(older[1]).not.toContain("Rated");
    expect(button("Show older games")).toBeUndefined();
  });

  // An account closed after its profile loaded is told as the profile's, not as the visitor's own.
  it("profile page: games refused for a closed account say the account is closed", async () => {
    answer(LOAD, ok(profile()));
    answer(GAMES, refused(403, "closed"));
    await open("/@/keltz", "mira");
    expect(text(".profile .games-status")).toBe("This account is closed.");
    expect(text(".profile .games-status")).not.toBe(PROBLEMS.closed);
  });

  // Plan, test 28. Nothing of a closed account is asked for or shown but its name.
  it("profile page: a closed account shows only that", async () => {
    answer("GET /api/players/mira", ok({ kind: "closed", name: "mira" } satisfies Profile));
    await open("/@/mira", "keltz");
    expect(asked()).toEqual(["GET /api/players/mira"]);
    expect(states()).toEqual([true, false, false]);
    expect(text(".profile h1")).toBe("mira");
    expect(document.activeElement).toBe(document.querySelector(".profile h1"));
    expect(document.title).toBe("mira | Spirecrown");
    expect(shownText(document.querySelector(".profile") ?? undefined)).toBe(
      "mira This account is closed.",
    );
    expect(shown(".profile-open")).toBe(false);
    expect(shown(".profile-joined")).toBe(false);
    expect(shown(".profile-report button")).toBe(false);
  });

  // Plan, test 29. A name the rules refuse can be no one's, so the server isn't asked.
  it("profile page: no such player, by the server or by the address", async () => {
    answer(LOAD, refused(404, "not-found"));
    await open();
    expect(asked()).toEqual([LOAD]);
    expectMissing();

    for (const pathname of ["/@/k", "/@/a/b", "/@/", "/profile.html"]) {
      sent.length = 0;
      await open(pathname);
      expect(asked(), pathname).toEqual([]);
      expectMissing();
    }
  });

  // Plan, test 30. The alert reads the words, from PROBLEMS; the focus stays where it was, which
  // is on Try again once it has been pressed.
  it("profile page: a failed load says why and tries again", async () => {
    answer(LOAD, "offline", refused(429, "rate"), ok(profile()));
    await open();
    expect(states()).toEqual([false, false, true]);
    expect(document.querySelector(".profile-failed")?.getAttribute("role")).toBe("alert");
    expect(text(".profile-failed p")).toBe(PROBLEMS.network);
    expect(PROBLEMS.network).toBe(
      "Spirecrown couldn't be reached. Check your connection and try again.",
    );
    expect(document.activeElement).toBe(document.body);

    const again = button("Try again");
    again?.focus();
    again?.click();
    await settle();
    expect(states()).toEqual([false, false, true]);
    expect(text(".profile-failed p")).toBe(PROBLEMS.rate);
    expect(PROBLEMS.rate).toBe("Too many tries from your network. Wait a minute and try again.");
    expect(document.activeElement).toBe(again);

    button("Try again")?.click();
    await settle();
    expect(asked()).toEqual([LOAD, LOAD, LOAD, GAMES]);
    expect(states()).toEqual([true, false, false]);
    expect(text(".profile h1")).toBe("keltz");
    expect(document.activeElement).toBe(document.querySelector(".profile h1"));
  });

  // Try again runs one load at a time: a second press while the first is under way would draw the
  // page twice, with a second report dialog and a second Show older games.
  it("profile page: Try again pressed twice while it loads loads once", async () => {
    answer(LOAD, "offline", ok(profile()));
    await open();
    expect(states()).toEqual([false, false, true]);
    button("Try again")?.click();
    button("Try again")?.click();
    await settle();
    expect(asked()).toEqual([LOAD, LOAD, GAMES]);
    expect(states()).toEqual([true, false, false]);
    expect(document.querySelectorAll("dialog.report")).toHaveLength(1);
  });

  // Tournaments plan, test 52. The results come newest first, as the server orders them, in a
  // section after the games.
  it("profile: tournament results are listed as links", async () => {
    const section = () =>
      [...document.querySelectorAll(".profile h2")]
        .find((heading) => heading.textContent === "Tournaments")
        ?.closest("section");
    const tournaments = [
      {
        id: "k7m2q9xr",
        name: "Weekly Arena",
        endedAt: noon(2026, 12, 12),
        rank: 1,
        players: 14,
        points: 18,
      },
      {
        id: "abcdefgh",
        name: "Arena by mira",
        endedAt: noon(2026, 12, 5),
        rank: 3,
        players: 6,
        points: 8,
      },
    ];
    answer(LOAD, ok(profile({ tournaments })));
    await open();
    const listed = section();
    expect(isShown(listed)).toBe(true);
    const links = [...(listed?.querySelectorAll("a") ?? [])];
    expect(links.map((link) => [link.getAttribute("href"), link.textContent])).toEqual([
      ["/t/k7m2q9xr", "1st of 14 in Weekly Arena, 12 December: 18 points"],
      ["/t/abcdefgh", "3rd of 6 in Arena by mira, 5 December: 8 points"],
    ]);
    expect(listed?.getAttribute("aria-labelledby")).toBe(listed?.querySelector("h2")?.id);
    const games = document.querySelector(".profile section.games");
    expect(games && listed && games.compareDocumentPosition(listed)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    answer(LOAD, ok(profile()));
    await open();
    expect(section()).toBeDefined();
    expect(isShown(section())).toBe(false);
  });

  // Plan, test 31. The device's name is compared as the server compares names, whatever its case.
  it("profile page: the report button is hidden on your own profile", async () => {
    answer(LOAD, ok(profile()));
    await open("/@/keltz", "KELTZ");
    expect(shown(".profile-report button")).toBe(false);

    for (const visitor of ["mira", null]) {
      await open("/@/keltz", visitor);
      expect(shown(".profile-report button"), String(visitor)).toBe(true);
      expect(text(".profile-report button")).toBe("Report keltz's name");
    }
    button("Report keltz's name")?.click();
    expect(document.querySelector("dialog.report")?.hasAttribute("open")).toBe(true);
    expect(text("#report-heading")).toBe("Report keltz's name");

    // The address may spell the name in any case; the page names the account as it is spelled.
    answer("GET /api/players/KELTZ", ok(profile()));
    answer("GET /api/players/KELTZ/games", history());
    await open("/@/KELTZ", "mira");
    expect(text(".profile h1")).toBe("keltz");
    expect(document.title).toBe("keltz | Spirecrown");
    expect(text(".profile-report button")).toBe("Report keltz's name");
  });

  // The apps can't sign in yet, so they offer no report, as the result dialog offers none there.
  it("profile page: the apps have no report button", async () => {
    answer(LOAD, ok(profile()));
    await open("/@/keltz", "mira", true);
    expect(states()).toEqual([true, false, false]);
    expect(shown(".profile-report button")).toBe(false);
  });
});

// The column's margin and padding are play.css's alone, so that its phone rule narrows the
// profile's whichever sheet a build puts first.
describe("profile.css", () => {
  // Leaderboard plan: the leaderboard takes the profile's column, so both pages' rules are
  // play.css's alone.
  it("profile.css: the profile's and the leaderboard's column take their padding from play.css, phone width included", () => {
    for (const sheet of ["src/profile.css", "src/leaderboard.css"]) {
      const rules = read(sheet).replace(/\/\*[^]*?\*\//g, "");
      expect(rules, sheet).not.toMatch(/\.(profile|leaderboard)-main\b/);
    }
    const play = read("src/play.css");
    expect(play).toMatch(
      /\.profile-main,\s*\.leaderboard-main\s*\{[^}]*padding: 1rem 1\.25rem 2rem/,
    );
    expect(play).toMatch(/\.profile-main,\s*\.leaderboard-main\s*\{[^}]*max-width: 44rem/);
    expect(play).toMatch(
      /@media \(max-width: 30rem\)\s*\{[^}]*\.profile-main,\s*\.leaderboard-main\s*\{\s*padding-inline: 0\.75rem/,
    );
  });
});
