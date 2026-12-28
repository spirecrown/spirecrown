// @vitest-environment jsdom
//
// The tournaments page, tournaments.html wired by createTournamentsPage: the tournaments in
// progress, upcoming, and finished, each one link to its page, and the form that creates one.
// `fetch` is the stand-in server of the account page's tests, so `tournaments` and
// `createTournament` are the page's own calls over it. Each test names the line of the
// tournaments plan it checks. Where the plan leaves a detail open, the tests fix this much:
//   - createTournamentsPage(doc, { read, create, now, storage, go, zone }): `go` leaves for an
//     address, as the team page's does, and `zone` is the zone the list's times are written in,
//     the device's when it is left out, as `byClock` has it; the tests give UTC, so that the
//     plan's words read the same on every machine.
//   - A finished listing's `winner` is `{ name, points }`, as TournamentInfo's is: the plan's
//     TournamentListing names the winner alone, and its words need the points.
//   - The form's status line is the `role="status"` inside the form.
//   - A start time is read from the time input as the browser reads a local date and time.
import type { TournamentList, TournamentListing } from "@spirecrown/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { SITE } from "@spirecrown/protocol/downloads";
import { rememberName } from "../src/account-link";
import { createTournament, PROBLEMS, tournaments } from "../src/api";
import { createTournamentsPage } from "../src/tournaments-page";
import { button, isShown, shown, shownText, showPage, text, violations } from "./dom-helpers";
import { answer, ok, refused, sent, standInServer } from "./fetch-helpers";
import type { Reply } from "./fetch-helpers";
import { memory, TOURNAMENT } from "./helpers";
import { SATURDAY } from "./tournament-helpers";

const READ = "GET /api/tournaments";
const CREATE = "POST /api/tournaments";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
// Thursday 10 December 2026, 09:00 UTC.
const NOW = Date.UTC(2026, 11, 10, 9);

const WEEKLY = "Weekly Arena, Saturday 12 December at 17:00, 4 hours, Standard turns, rated";
const NONE = "None right now.";
const LIMIT = "You've created 12 tournaments today, the most in a day. Try again tomorrow.";
const WHEN = "Choose a start time from now to 7 days ahead.";
const RATED_ONLY = "Only with Standard turns, and only for a listed tournament.";
const SIGN_IN = "Tournaments are for signed-in players. Sign in to create one.";

/** "How tournaments work", exactly as the plan has it. */
const HOW = [
  "Joining. Any signed-in player can join, before the start or while it runs, with one of their teams. The Weekly Arena is for players with at least 5 rated games.",
  "Pairing. Once it starts, you're paired as soon as you're free, with an opponent near your place in the standings, and never twice in a row with the same one unless only the two of you are left. You may not play everyone. Keep the tournament's page open to be paired; to stop, press Pause.",
  "Your game. It opens by itself. If you don't open it within a minute, there's no game and you're paused. The game is played under the usual rules and turn times.",
  "Points. A win is worth 2 points, a draw 1, and a loss nothing. After two wins in a row you're on a streak, marked ×2: every result counts double until a game you don't win. A draw before turn 20 is worth nothing, and so is a second draw without a win between, unless it lasted 60 turns.",
  "The end. When time runs out, the standings freeze and the player with the most points wins. Games still being played are finished, but don't count. Nobody is paired in the last 2 minutes. Ties go to the better performance: the average of your opponents' ratings, plus 500 for each win and minus 500 for each loss.",
  "Rated tournaments change your rating with each game, as rated games in the arenas do.",
];

/** The Weekly Arena as the list has it before its start, with 23 players joined. */
function listing(over: Partial<TournamentListing> = {}): TournamentListing {
  return {
    id: TOURNAMENT,
    name: "Weekly Arena",
    startsAt: SATURDAY,
    minutes: 240,
    turnTime: "standard",
    rated: true,
    status: "created",
    players: 23,
    winner: null,
    ...over,
  };
}

const UPCOMING = listing();
/** A casual tournament of mira's, on Sunday morning, which she alone has joined. */
const MIRAS = listing({
  id: "abcdefgh",
  name: "Arena by mira",
  startsAt: Date.UTC(2026, 11, 13, 9, 30),
  minutes: 90,
  turnTime: "long",
  rated: false,
  players: 1,
});
const STARTED = listing({ id: "mnpqrstv", status: "started", players: 41 });
const FINISHED = listing({
  id: "zzzzzzzz",
  status: "finished",
  players: 38,
  winner: { name: "mira", points: 24 },
});

function listOf(over: Partial<TournamentList> = {}): Reply {
  return ok({ upcoming: [], started: [], finished: [], ...over } satisfies TournamentList);
}

/** Lets every answer that is ready run, and what it started, with no time passing. */
async function answered(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

/**
 * tournaments.html, wired in place of the page before it, on a device that remembers keltz as
 * signed in, unless a guest's, after the server answered with this list. What it returns is the
 * addresses the page left for.
 */
async function open(list: Reply, { guest = false } = {}): Promise<Mock<(url: string) => void>> {
  vi.clearAllTimers();
  vi.setSystemTime(NOW);
  showPage("tournaments");
  answer(READ, list);
  const storage = memory();
  if (!guest) rememberName(storage, "keltz");
  const go = vi.fn<(url: string) => void>();
  createTournamentsPage(document, {
    read: tournaments,
    create: createTournament,
    now: () => Date.now(),
    storage,
    go,
    zone: "UTC",
  });
  await answered();
  return go;
}

/** The links of a section's list, each as its address and its words. */
function links(section: "started" | "upcoming" | "finished"): (string | null)[][] {
  return [...document.querySelectorAll(`.tournament-list.${section} a`)].map((link) => [
    link.getAttribute("href"),
    (link.textContent ?? "").replace(/\s+/g, " ").trim(),
  ]);
}

/** What the three sections say, headings included: in progress, upcoming, and finished. */
function sections(): string[] {
  return ["started", "upcoming", "finished"].map((section) => {
    const list = document.querySelector(`.tournament-list.${section}`)?.closest("section");
    return list ? shownText(list) : "";
  });
}

/** The form's control this label names. */
function control<E extends HTMLElement = HTMLInputElement>(label: string): E {
  const named = [...document.querySelectorAll<HTMLLabelElement>(".create-tournament label")].find(
    (each) => (each.textContent ?? "").replace(/\s+/g, " ").trim() === label,
  );
  if (!named?.control) throw new Error(`the form has no control labelled ${label}`);
  return named.control as E;
}

/** What the control's description says. */
function described(element: Element): string {
  const ids = (element.getAttribute("aria-describedby") ?? "").split(/\s+/);
  return ids.map((id) => document.getElementById(id)?.textContent?.trim() ?? "").join(" ");
}

function formStatus(): string {
  return text('.create-tournament [role="status"]');
}

/** The requests to create a tournament the page has sent, first to last. */
function posted(): unknown[] {
  return sent.filter(({ key }) => key === CREATE).map(({ body }) => body);
}

/** The time as a `datetime-local` input holds it: the device's own date and time, to the minute. */
function localTime(at: number): string {
  const date = new Date(at);
  const two = (part: number) => String(part).padStart(2, "0");
  const day = [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join("-");
  return `${day}T${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** The player chooses "At a time I choose" and types this time. */
function startAt(at: number): void {
  control("At a time I choose").click();
  const time = control("Start time, your time zone");
  time.value = localTime(at);
  for (const type of ["input", "change"]) time.dispatchEvent(new Event(type, { bubbles: true }));
}

async function create(): Promise<void> {
  button("Create tournament")?.click();
  await answered();
}

standInServer();

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("tournaments page", () => {
  // Plan, test 49.
  it("tournaments: the list reads as links, and the form makes a request", async () => {
    await open(listOf({ upcoming: [UPCOMING, MIRAS], started: [STARTED] }));
    expect(links("started")).toEqual([
      [`${location.origin}/t/${STARTED.id}`, `${WEEKLY}: in progress, 41 players, ends at 21:00.`],
    ]);
    expect(links("upcoming")).toEqual([
      [`${location.origin}/t/${TOURNAMENT}`, `${WEEKLY}: 23 players joined.`],
      [
        `${location.origin}/t/${MIRAS.id}`,
        "Arena by mira, Sunday 13 December at 09:30, 90 minutes, Long turns, casual: 1 player joined.",
      ],
    ]);
    expect(sections()).toEqual([
      expect.stringMatching(/^In progress /),
      expect.stringMatching(/^Upcoming /),
      `Finished ${NONE}`,
    ]);

    // A winner whose account is gone reads as the standings read them.
    const gone = { ...FINISHED, id: "yyyyyyyy", winner: { name: null, points: 1 } };
    const go = await open(listOf({ finished: [FINISHED, gone] }));
    expect(links("finished")).toEqual([
      [`${location.origin}/t/${FINISHED.id}`, `${WEEKLY}: won by mira with 24 points, 38 players.`],
      [
        `${location.origin}/t/${gone.id}`,
        `${WEEKLY}: won by a deleted player with 1 point, 38 players.`,
      ],
    ]);
    expect(sections().slice(0, 2)).toEqual([`In progress ${NONE}`, `Upcoming ${NONE}`]);

    // The form, as it opens for a signed-in player: Standard turns, 2 hours, in 5 minutes, listed.
    expect(shown(".create-tournament")).toBe(true);
    expect(shown(".create-signed-out")).toBe(false);
    const rated = control("Rated");
    const listed = control("List it under Upcoming, for anyone to find");
    const length = control<HTMLSelectElement>("Length");
    expect(control("Standard turns").checked).toBe(true);
    expect(control("In 5 minutes").checked).toBe(true);
    expect([...length.options].map((option) => option.text)).toEqual([
      "1 hour",
      "1 hour 30 minutes",
      "2 hours",
      "3 hours",
      "4 hours",
    ]);
    expect(length.selectedOptions[0]?.text).toBe("2 hours");
    expect([listed.checked, rated.disabled]).toEqual([true, false]);
    expect(described(rated)).toContain(RATED_ONLY);

    // Rated is for Standard turns and a listed tournament: either other choice unchecks it and
    // turns it off, and the reason stays in its description.
    if (!rated.checked) rated.click();
    control("Long turns, three times as long").click();
    expect([rated.disabled, rated.checked]).toEqual([true, false]);
    expect(described(rated)).toContain(RATED_ONLY);
    control("Standard turns").click();
    expect(rated.disabled).toBe(false);
    rated.click();
    listed.click();
    expect([rated.disabled, rated.checked]).toEqual([true, false]);
    listed.click();
    expect(rated.disabled).toBe(false);

    // The time input shows only for a time the player chooses.
    const time = control("Start time, your time zone");
    expect(time.type).toBe("datetime-local");
    expect(isShown(time)).toBe(false);
    control("At a time I choose").click();
    expect(isShown(time)).toBe(true);
    control("In 5 minutes").click();
    expect(isShown(time)).toBe(false);

    // Created: the request is what the form says, and the page goes to the tournament's own.
    rated.click();
    answer(CREATE, { status: 201, body: { id: TOURNAMENT } });
    expect(go).not.toHaveBeenCalled();
    await create();
    const requests = posted() as { startsAt: number }[];
    expect(requests).toEqual([
      {
        startsAt: expect.any(Number),
        minutes: 120,
        turnTime: "standard",
        rated: true,
        listed: true,
      },
    ]);
    const [{ startsAt } = { startsAt: 0 }] = requests;
    expect(Math.abs(startsAt - (NOW + 5 * MINUTE))).toBeLessThanOrEqual(SECOND);
    expect(go).toHaveBeenCalledExactlyOnceWith(`${location.origin}/t/${TOURNAMENT}`);
  });

  // Plan, test 49, its last two cases: what the form says when it can't create one.
  it("tournaments: the thirteenth in a day and a start outside the week say why", async () => {
    const go = await open(listOf());
    answer(CREATE, refused(409, "tournament-limit"));
    await create();
    expect(formStatus()).toBe(LIMIT);
    expect(PROBLEMS["tournament-limit"]).toBe(LIMIT);
    expect(go).not.toHaveBeenCalled();

    // A time over 7 days ahead, or already past, is refused in the form and never sent.
    const asked = posted().length;
    for (const at of [NOW + 8 * DAY, NOW - 60 * MINUTE]) {
      startAt(at);
      await create();
      expect(formStatus()).toBe(WHEN);
    }
    expect(posted()).toHaveLength(asked);

    // A time within the week is sent as the device reads it.
    answer(CREATE, { status: 201, body: { id: TOURNAMENT } });
    startAt(NOW + 2 * DAY);
    await create();
    expect(posted().at(-1)).toMatchObject({ startsAt: NOW + 2 * DAY });
    expect(go).toHaveBeenCalledExactlyOnceWith(`${location.origin}/t/${TOURNAMENT}`);
  });

  // Review: the apps serve no tournament's page, which only the server draws, so there each
  // tournament, and the one just made, is the site's, which the app opens in the browser.
  it("tournaments: in the apps, each tournament and the one made are on the site", async () => {
    vi.stubGlobal("location", new URL("tauri://localhost/tournaments"));
    try {
      const go = await open(listOf({ upcoming: [UPCOMING] }));
      expect(links("upcoming")).toEqual([
        [`${SITE}/t/${TOURNAMENT}`, `${WEEKLY}: 23 players joined.`],
      ]);
      answer(CREATE, { status: 201, body: { id: TOURNAMENT } });
      await create();
      expect(go).toHaveBeenCalledExactlyOnceWith(`${SITE}/t/${TOURNAMENT}`);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // Plan, "Web", tournaments.html: the form is for signed-in players, and "What the player sees",
  // when it fails: "No network: "Spirecrown couldn't be reached. Check your connection and try
  // again.""
  it("tournaments: a guest is asked to sign in, and a list that can't be read says why", async () => {
    await open(listOf({ upcoming: [UPCOMING] }), { guest: true });
    expect(shown(".create-signed-out")).toBe(true);
    expect(text(".create-signed-out")).toBe(SIGN_IN);
    expect(shown(".create-tournament")).toBe(false);
    expect(links("upcoming")).toHaveLength(1);

    await open("offline");
    expect(text(".tournaments-status")).toBe(PROBLEMS.network);
    expect(document.querySelector(".tournaments-status")?.getAttribute("role")).toBe("status");
  });

  // Plan, "Web": ""How tournaments work" (in `tournaments.html`, and linked from each
  // tournament's page), exactly".
  it("tournaments: How tournaments work says the rules as the plan writes them", async () => {
    await open(listOf());
    const how = document.querySelector("#how");
    const said = how ? shownText(how) : "";
    for (const line of HOW) expect(said).toContain(line);
    expect(text("#how h2")).toBe("How tournaments work");
    expect(text("h1")).toBe("Tournaments");
    expect(document.title).toBe("Tournaments | Spirecrown");
  });

  // Plan, test 48, the half that is the list; a tournament's own page is in
  // tournament-page.test.ts, beside what opens that page.
  it("tournament pages pass axe-core: the list with each section and the form", async () => {
    await open(listOf({ upcoming: [UPCOMING, MIRAS], started: [STARTED], finished: [FINISHED] }));
    expect(await violations()).toEqual([]);

    // The form with its time input shown and a refusal in its status line.
    vi.setSystemTime(NOW);
    startAt(NOW + 8 * DAY);
    await create();
    expect(formStatus()).toBe(WHEN);
    expect(await violations()).toEqual([]);

    // Each section is named by its own heading, and the fieldsets by their legends.
    for (const heading of ["started", "upcoming", "finished", "create", "how"]) {
      const named = document.getElementById(`${heading}-heading`);
      expect(named?.tagName, heading).toBe("H2");
      expect(named?.closest("section")?.getAttribute("aria-labelledby"), heading).toBe(named?.id);
    }
    const legends = [...document.querySelectorAll(".create-tournament fieldset > legend")];
    expect(legends.map((legend) => legend.textContent?.trim())).toEqual(["Turn time", "Starts"]);
    expect(document.querySelector("h1")?.getAttribute("tabindex")).toBe("-1");

    await open(listOf(), { guest: true });
    expect(await violations()).toEqual([]);
  });
});
