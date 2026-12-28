// @vitest-environment jsdom
//
// A tournament's page, tournament.html wired by createTournamentPage: its name, its clock, the
// player's own status, Join and Pause, and the standings, heard from the tournament's socket, or
// read once from the API for a finished one. `fetch` is the stand-in server of the account page's
// tests, and the socket a stand-in connection whose messages each test delivers, as the server
// would send them. Each test names the line of the tournaments plan it checks. Where the plan
// leaves a detail open, the tests fix this much:
//   - createTournamentPage(doc, { id, read, connect, now, storage, go }): `read` is api.ts's
//     `tournamentPage(id, page)`, `connect` makes the socket as OnlineGame's does, and `go` leaves
//     for an address, as the team page's does.
//   - The first read may name page 1 or no page; a later page of a finished tournament is read
//     with `?page=`.
//   - The page is told the time by `now` and keeps its clock with timers, which the tests wind.
import type { Placement } from "@spirecrown/engine";
import type {
  StandingRow,
  StandingsPage,
  TournamentInfo,
  TournamentPage,
  TournamentServerMessage,
} from "@spirecrown/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { rememberName } from "../src/account-link";
import { tournamentPage } from "../src/api";
import { PREPARED_TEAMS } from "../src/computer-teams";
import { encodeTeam } from "../src/team-code";
import { saveTeams } from "../src/team-store";
import type { SavedTeam } from "../src/team-store";
import { createTournamentPage } from "../src/tournament-page";
import { TEAM } from "../../protocol/tests/helpers";
import {
  anchor,
  button,
  each,
  isShown,
  polyfillDialogs,
  shown,
  shownText,
  showPage,
  text,
  violations,
} from "./dom-helpers";
import { answer, ok, sent, standInServer } from "./fetch-helpers";
import { DEFAULT_TEAM, fakeStorage, ROOM, sorted, TOURNAMENT } from "./helpers";
import {
  entryOf,
  heard,
  infoOf,
  row,
  SATURDAY,
  standingsOf,
  tournamentLink,
} from "./tournament-helpers";
import type { TournamentLink } from "./tournament-helpers";

const READ = `GET /api/tournaments/${TOURNAMENT}`;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** 12 minutes and 30 seconds before the Weekly Arena starts. */
const NOW = SATURDAY - 12 * MINUTE - 30 * SECOND;
/** A minute into the Weekly Arena. */
const RUNNING = SATURDAY + MINUTE;

const STARTED = infoOf({ status: "started", players: 14 });
const OVER = infoOf({ status: "finished", players: 38, winner: { name: "mira", points: 24 } });
/** A tournament keltz made, as its page is told of it before it starts. */
const MINE = infoOf({
  kind: "player",
  name: "Arena by keltz",
  creator: "keltz",
  minutes: 120,
  rated: false,
  ratedGames: null,
  players: 1,
});

// The standings of the plan's "What the player sees": mira on a streak, keltz, who reads the
// page, and tova, whose rating is provisional and who has paused.
const MIRA = row(1, "mira", {
  rating: { rating: 1612, provisional: false },
  points: 8,
  results: [2, 2, 4],
  fire: true,
});
const KELTZ = row(2, "keltz", { points: 3, results: [2, 0, 1] });
const TOVA = row(3, "tova", {
  rating: { rating: 1540, provisional: true },
  points: 2,
  results: [2, 0],
  paused: true,
});
const ROWS = [MIRA, KELTZ, TOVA];
/** The standings without the reader: wren holds the second place. */
const OTHERS = [MIRA, row(2, "wren", { points: 3, results: [2, 0, 1] }), TOVA];
/** The same three before the start, when nobody has played. */
const JOINERS = ROWS.map(({ rank, name }) => row(rank, name));

// The plan's words, from "What the player sees".
const JOINED =
  "You're in. You'll be paired when it starts. You can leave this page; if notifications are on, you'll be told when it begins.";
const WAITING = "Waiting for an opponent; you're paired as soon as one is free.";
const BEGUN = `It has begun. ${WAITING}`;
const PAIRED = "Paired against tova. Your game opens in 3 seconds.";
const PAUSED = "Paused. Press Resume to be paired again.";
const WON = "The tournament is over. mira won with 24 points.";
const LAST_MINUTES = "No more games are paired; the tournament ends in 1 minute.";
const SIGN_IN = "Tournaments are for signed-in players. Sign in to join.";
const CONDITION =
  "The Weekly Arena is for players with at least 5 rated games. You have 2. Play rated games in the arenas, then join.";
const RESUME_LATER = "You paused a moment ago, so you can resume in 2 minutes.";
const ABSENT =
  "You were paused because you didn't open your game in time. Press Resume to be paired again.";
const ASKED = "Cancel the tournament? Everyone who joined is told.";
const CANCELLED = "This tournament was cancelled.";

const WALL: SavedTeam = { id: "t1", name: "Wall", code: encodeTeam(TEAM) };

interface Opened {
  link: TournamentLink;
  /** The addresses the page left for. */
  go: Mock<(url: string) => void>;
}

interface Visit {
  /** Nobody is remembered as signed in on the device. */
  guest?: boolean;
  /** What the API answers with the info: a finished tournament's first page. */
  standings?: StandingsPage | null;
  teams?: SavedTeam[];
  at?: number;
}

/**
 * tournament.html, wired in place of the page before it, on a device that remembers keltz as
 * signed in, unless a guest's, after the API answered with this info.
 */
async function open(
  info: TournamentInfo,
  { guest = false, standings = null, teams = [], at = NOW }: Visit = {},
): Promise<Opened> {
  vi.clearAllTimers();
  vi.setSystemTime(at);
  showPage("tournament");
  polyfillDialogs();
  for (const key of [READ, `${READ}?page=1`]) {
    answer(key, ok({ info, standings } satisfies TournamentPage));
  }
  const storage = fakeStorage();
  if (!guest) rememberName(storage, "keltz");
  saveTeams(storage, teams);
  const link = tournamentLink();
  const go = vi.fn<(url: string) => void>();
  createTournamentPage(document, {
    id: TOURNAMENT,
    read: tournamentPage,
    connect: link.connect,
    now: () => Date.now(),
    storage,
    go,
  });
  await answered();
  return { link, go };
}

/** Lets every answer that is ready run, and what it started, with no time passing. */
async function answered(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

/**
 * The page of a tournament that isn't over, its socket open and these messages heard after the
 * tournament's first, which carries these standings.
 */
async function hearing(
  info: TournamentInfo,
  messages: TournamentServerMessage[] = [],
  { rows: listed = ROWS, ...visit }: Visit & { rows?: StandingRow[] } = {},
): Promise<Opened> {
  const opened = await open(info, { at: info.status === "started" ? RUNNING : NOW, ...visit });
  opened.link.wire.open();
  for (const message of [heard(info, listed), ...messages]) opened.link.wire.deliver(message);
  return opened;
}

/** The page of a tournament before its start, as keltz sees it: joined, or not yet. */
function early(info: TournamentInfo, joined: boolean, visit: Visit = {}): Promise<Opened> {
  const entry = joined ? entryOf({ rank: 2 }) : null;
  const rows = joined ? JOINERS : [];
  return hearing(info, [{ type: "you", entry }], { rows, ...visit });
}

/** The page of the running Weekly Arena as keltz sees it with this entry. */
function entered(over: Parameters<typeof entryOf>[0], visit: Visit = {}): Promise<Opened> {
  return hearing(
    STARTED,
    [{ type: "you", entry: entryOf({ rank: 2, points: 3, ...over }) }],
    visit,
  );
}

function status(): string {
  return text(".tournament-status");
}

function clock(): string {
  return text(".tournament-clock");
}

function rows(): HTMLTableRowElement[] {
  return [...document.querySelectorAll<HTMLTableRowElement>("table.standings tbody tr")];
}

/** What each cell of the standings says, a list a row. */
function standings(): string[][] {
  return rows().map((each) =>
    [...each.cells].map((cell) => (cell.textContent ?? "").replace(/\s+/g, " ").trim()),
  );
}

/** The players the standings link to, first to last. */
function players(): HTMLAnchorElement[] {
  return [...document.querySelectorAll<HTMLAnchorElement>("table.standings tbody a")];
}

/** The team the page's last message carried, in a fixed order. */
function teamSent({ link }: Opened): [string, Placement[]] {
  const message = link.wire.sent.at(-1);
  if (message?.type !== "join" && message?.type !== "team") throw new Error("no team was sent");
  return [message.type, sorted(message.team)];
}

function choose(team: string): void {
  const select = document.querySelector<HTMLSelectElement>("#tournament-team");
  if (!select) throw new Error("the page has no team select");
  select.value = team;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

standInServer();

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("tournament page", () => {
  // Plan, test 45.
  it("tournament page: before, during, and after", async () => {
    const before = await early(infoOf(), true);
    expect(text(".tournament-name")).toBe("Weekly Arena");
    expect(text(".tournament-facts")).toBe("4 hours, Standard turns, rated.");
    expect(clock()).toBe("Starts in 12 minutes");
    expect(status()).toBe(JOINED);
    // The clock is for the eye: it follows the time, and no live region holds it.
    await vi.advanceTimersByTimeAsync(31 * SECOND);
    expect(clock()).toBe("Starts in 11 minutes");
    expect(document.querySelector(".tournament-clock")?.closest("[role], [aria-live]")).toBeNull();
    expect(status()).toBe(JOINED);

    // It starts while the page is open, 1 hour 3 minutes and 30 seconds before its end.
    vi.setSystemTime(SATURDAY + 177 * MINUTE - 30 * SECOND);
    const waiting = entryOf({ state: "waiting", rank: 2, points: 3 });
    before.link.wire.deliver(heard(STARTED, ROWS));
    before.link.wire.deliver({ type: "you", entry: waiting });
    expect(status()).toBe(BEGUN);
    await vi.advanceTimersByTimeAsync(SECOND);
    expect(clock()).toBe("Ends in 1 hour 3 minutes");

    before.link.wire.deliver({ type: "paired", room: ROOM, opponent: "tova" });
    expect(status()).toContain(PAIRED);
    const now = anchor("Open it now");
    expect(isShown(now)).toBe(true);
    expect(now?.getAttribute("href")).toBe(`/play?room=${ROOM}`);
    await vi.advanceTimersByTimeAsync(3 * SECOND - 1);
    expect(before.go).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(before.go).toHaveBeenCalledExactlyOnceWith(`/play?room=${ROOM}`);

    // A page opened on a tournament already running says who waits without "It has begun" first
    // or with it; either way it says the player waits.
    await entered({ state: "waiting" });
    expect(status()).toContain(WAITING);
    expect(clock()).toBe("Ends in 3 hours 59 minutes");

    // A finished tournament is read once from the API, standings and all, and opens no socket.
    const final = standingsOf(ROWS, { pages: 2 });
    const after = await open(OVER, { standings: final, at: SATURDAY + 300 * MINUTE });
    expect(() => after.link.wire).toThrow();
    expect(status()).toBe(WON);
    expect(clock()).toBe("Finished");
    expect(players().map((each) => each.textContent)).toEqual(["mira", "keltz", "tova"]);
    answer(
      `${READ}?page=2`,
      ok({ info: OVER, standings: standingsOf([row(11, "wren")], { page: 2, pages: 2 }) }),
    );
    button("Next")?.click();
    await answered();
    expect(sent.at(-1)?.key).toBe(`${READ}?page=2`);
    expect(players().map((each) => each.textContent)).toEqual(["wren"]);
  });

  // Plan, test 46.
  it("tournament page: a guest, a condition, a pause delay, and an absence say so", async () => {
    const games = [{ room: ROOM, north: "mira", south: "tova" }];
    const guest = await open(STARTED, { guest: true, at: RUNNING });
    guest.link.wire.open();
    guest.link.wire.deliver({ ...heard(STARTED, ROWS), games });
    guest.link.wire.deliver({ type: "you", entry: null });
    expect(shown(".tournament-sign-in")).toBe(true);
    expect(text(".tournament-sign-in")).toBe(SIGN_IN);
    expect(anchor("Sign in")?.getAttribute("href")).toBe("/account");
    expect(button("Join")).toBeUndefined();
    // The standings and the games still show.
    expect(players()).toHaveLength(3);
    expect(each(".tournament-games li")).toHaveLength(1);

    const refused = await hearing(STARTED, [{ type: "you", entry: null }], { rows: OTHERS });
    expect(shown(".tournament-sign-in")).toBe(false);
    button("Join")?.click();
    expect(refused.link.wire.sent.at(-1)?.type).toBe("join");
    refused.link.wire.deliver({ type: "refused", reason: "condition", have: 2 });
    expect(status()).toBe(CONDITION);

    // A pause by choice in the top six: Resume can't be pressed for 2 minutes, and stays where
    // the focus can rest on it.
    const paused = await entered({ state: "paused", resumeAt: RUNNING + 2 * MINUTE });
    const resume = button("Resume");
    expect(resume?.getAttribute("aria-disabled")).toBe("true");
    expect(resume?.disabled).toBe(false);
    resume?.focus();
    resume?.click();
    paused.link.wire.deliver({ type: "refused", reason: "resume-later" });
    expect(status()).toBe(RESUME_LATER);
    expect(document.activeElement).toBe(resume);
    await vi.advanceTimersByTimeAsync(2 * MINUTE + SECOND);
    expect(button("Resume")?.getAttribute("aria-disabled")).not.toBe("true");

    await entered({ state: "paused" });
    expect(status()).toBe(PAUSED);
    expect(button("Resume")?.getAttribute("aria-disabled")).not.toBe("true");
    expect(button("Join")).toBeUndefined();

    await entered({ state: "paused", absent: true });
    expect(status()).toBe(ABSENT);
  });

  // Plan, "Web", tournament-page.ts: "Join sends the team chosen in `#tournament-team` (the
  // device's saved teams and the default, as the arenas offer them, by `offeredTeams`); changing
  // the select while joined sends `team`." The arenas now offer the prepared teams after the
  // player's own, and so does the tournament.
  it("tournament page: Join sends the chosen team, and a change while joined sends the new one", async () => {
    const page = await early(infoOf(), false, { teams: [WALL] });
    const select = document.querySelector<HTMLSelectElement>("#tournament-team");
    expect(select?.labels[0]?.textContent).toBe("Your team");
    expect([...(select?.options ?? [])].map((option) => option.text)).toEqual([
      "Default team (rule 2.7)",
      "Wall",
      ...PREPARED_TEAMS.map(({ name }) => name),
    ]);

    // A choice made before joining is sent with the join, and not before it.
    choose(WALL.id);
    expect(page.link.wire.sent.some(({ type }) => type === "team" || type === "join")).toBe(false);
    button("Join")?.click();
    expect(teamSent(page)).toEqual(["join", sorted(TEAM)]);

    page.link.wire.deliver({ type: "you", entry: entryOf() });
    choose("default");
    expect(teamSent(page)).toEqual(["team", sorted(DEFAULT_TEAM)]);

    button("Pause")?.click();
    expect(page.link.wire.sent.at(-1)).toEqual({ type: "pause" });
  });

  // Plan, "What the player sees", when it fails: "The last 2 minutes: "No more games are paired;
  // the tournament ends in 1 minute.""
  it("tournament page: a player waiting in the last 2 minutes reads that no more games are paired", async () => {
    await entered({ state: "waiting" }, { at: SATURDAY + 240 * MINUTE - 90 * SECOND });
    expect(status()).toBe(LAST_MINUTES);
  });

  // Review: the page said a player was waiting while its socket was down, when the tournament
  // doesn't count them as waiting, and said nothing when the server was updated past it. Plan,
  // "What the player sees", when it fails: the no-network words are the existing ones.
  it("tournament page: a lost connection says so, and an update asks for a reload", async () => {
    const { link } = await entered({ state: "waiting" });
    const line = document.querySelector(".tournament-connection");
    expect(line?.getAttribute("role")).toBe("status");
    expect(shown(".tournament-connection")).toBe(true);
    expect(text(".tournament-connection")).toBe("Connected");
    link.wire.drop(2);
    expect(text(".tournament-connection")).toBe("Reconnecting, try 2");
    link.wire.status("offline");
    expect(text(".tournament-connection")).toBe("Offline: waiting for the network");
    link.wire.open();
    expect(text(".tournament-connection")).toBe("Connected");
    expect(status()).toBe(WAITING);

    link.wire.status("outdated");
    expect(text(".tournament-connection")).toBe("Disconnected");
    expect(status()).toBe("Spirecrown has been updated. Reload the page to play online.");

    // A finished tournament opens no socket, so it has no connection to show.
    await open(OVER, { standings: standingsOf(ROWS), at: SATURDAY + 300 * MINUTE });
    expect(shown(".tournament-connection")).toBe(false);
  });

  // Plan, "Web", tournament-page.ts: "Cancel (creator, before the start) asks first in a
  // `<dialog>`", and "What the player sees": "Cancelled: "This tournament was cancelled." on its
  // page".
  it("tournament page: its creator is asked before it is cancelled, and a cancelled one says so", async () => {
    const page = await early(MINE, false);
    expect(text(".tournament-name")).toBe("Arena by keltz");
    expect(text(".tournament-facts")).toBe("2 hours, Standard turns, casual.");
    expect(document.querySelector("dialog[open]")).toBeNull();
    button("Cancel the tournament")?.click();
    const dialog = document.querySelector("dialog[open]");
    expect(dialog && shownText(dialog)).toContain(ASKED);
    const answers = [...(dialog?.querySelectorAll("button") ?? [])];
    expect(answers.map((each) => each.textContent)).toEqual(
      expect.arrayContaining(["Cancel the tournament", "Keep it"]),
    );
    // The focus starts on the answer that changes nothing.
    const keep = answers.find((each) => each.textContent === "Keep it");
    expect(document.activeElement === keep || keep?.autofocus).toBe(true);
    // Asked, and not yet answered: nothing has gone to the server.
    expect(sent.map(({ key }) => key).filter((key) => key.startsWith("DELETE"))).toEqual([]);

    page.link.wire.deliver({ type: "cancelled" });
    expect(status()).toBe(CANCELLED);

    // Only its creator may cancel it, and only before it starts.
    await early({ ...MINE, creator: "mira", name: "Arena by mira" }, false);
    expect(shown(".cancel-tournament")).toBe(false);
    await hearing({ ...MINE, status: "started" }, [{ type: "you", entry: null }], { rows: OTHERS });
    expect(shown(".cancel-tournament")).toBe(false);
  });

  // Plan, test 47.
  it("standings: rows keep focus across a refresh, and the streak reads as words", async () => {
    const page = await entered({ state: "waiting" });
    expect(standings()).toEqual([
      ["1", expect.stringContaining("mira"), "1612", "2 2 4", "8"],
      ["2", "keltz", "1500", "2 0 1", "3"],
      ["3", expect.stringContaining("tova"), "1540?", "2 0", "2"],
    ]);
    expect(players().map((each) => each.getAttribute("href"))).toEqual([
      "/@/mira",
      "/@/keltz",
      "/@/tova",
    ]);

    // The streak is the mark ×2, named in words, on mira's row and no other.
    const marks = document.querySelectorAll("table.standings .fire");
    expect(marks).toHaveLength(1);
    const [mark] = marks;
    expect(rows()[0]?.contains(mark ?? null)).toBe(true);
    expect(mark?.textContent).toBe("×2");
    expect(mark?.getAttribute("aria-label")).toBe("on a streak");
    expect(standings()[2]?.[1]).toBe("tova (paused)");

    // The player's own row is marked as theirs, and no other is.
    expect(rows().map((each) => each.getAttribute("aria-current"))).toEqual([null, "true", null]);

    // New standings change the row above in place, and are not read out: the focus stays on the
    // link it was on, and the status line is left as it was.
    const second = players()[1];
    second?.focus();
    expect(document.activeElement).toBe(second);
    const said = document.querySelector(".tournament-status")?.textContent;
    const ahead = { ...MIRA, points: 12, results: [2, 2, 4, 4] };
    page.link.wire.deliver(heard(STARTED, [ahead, KELTZ, TOVA]));
    expect(standings()[0]?.slice(3)).toEqual(["2 2 4 4", "12"]);
    expect(document.activeElement).toBe(second);
    expect(second?.isConnected).toBe(true);
    expect(document.querySelector(".tournament-status")?.textContent).toBe(said);

    // Review: the rows are kept by rank, so a focused row's own change keeps its focus too, and
    // a player who takes the rank takes the same link.
    const first = players()[0];
    first?.focus();
    page.link.wire.deliver(heard(STARTED, [{ ...ahead, points: 14, fire: false }, KELTZ, TOVA]));
    expect(standings()[0]).toEqual(["1", "mira", "1612", "2 2 4 4", "14"]);
    expect(document.activeElement).toBe(first);
    second?.focus();
    page.link.wire.deliver(heard(STARTED, OTHERS));
    expect(document.activeElement).toBe(second);
    expect(second?.getAttribute("href")).toBe("/@/wren");
    expect(rows()[1]?.getAttribute("aria-current")).toBeNull();
    page.link.wire.deliver(heard(STARTED, ROWS));

    // The pages are asked for on the socket; "Your page" is the one the player's rank is on.
    page.link.wire.deliver({ type: "you", entry: entryOf({ state: "waiting", rank: 14 }) });
    page.link.wire.deliver(heard(STARTED, OTHERS, { pages: 2 }));
    expect(rows().map((each) => each.getAttribute("aria-current"))).toEqual([null, null, null]);
    button("Next")?.click();
    expect(page.link.wire.sent.at(-1)).toEqual({ type: "page", page: 2 });
    page.link.wire.deliver(heard(STARTED, [row(11, "sable")], { page: 2, pages: 2 }));
    button("Previous")?.click();
    expect(page.link.wire.sent.at(-1)).toEqual({ type: "page", page: 1 });
    page.link.wire.deliver(heard(STARTED, OTHERS, { pages: 2 }));
    button("Your page")?.click();
    expect(page.link.wire.sent.at(-1)).toEqual({ type: "page", page: 2 });
  });

  // Review: a control that goes as it is pressed, or a link whose row or game goes, gives the
  // focus on rather than lose it (WCAG 2.4.3).
  it("tournament page: the focus moves on as Join, Pause, a game, and Cancel go", async () => {
    const page = await early(infoOf(), false);
    const join = document.querySelector<HTMLButtonElement>(".join");
    const pause = document.querySelector<HTMLButtonElement>(".pause");
    join?.focus();
    join?.click();
    page.link.wire.deliver({ type: "you", entry: entryOf() });
    expect(document.activeElement).toBe(pause);

    vi.setSystemTime(RUNNING);
    const games = [{ room: ROOM, north: "mira", south: null }];
    page.link.wire.deliver({ ...heard(STARTED, ROWS), games });
    page.link.wire.deliver({ type: "you", entry: entryOf({ state: "waiting", rank: 2 }) });
    pause?.click();
    page.link.wire.deliver({ type: "you", entry: entryOf({ state: "paused", rank: 2 }) });
    expect(document.activeElement).toBe(join);
    expect(join?.textContent).toBe("Resume");

    // A watched game that ends gives the focus to the list's heading.
    const watch = anchor("Watch mira against Deleted player");
    watch?.focus();
    page.link.wire.deliver(heard(STARTED, ROWS));
    expect(document.activeElement).toBe(document.querySelector("#games-heading"));

    // A confirmed cancel leaves nothing to press: the focus goes to the tournament's name.
    await early(MINE, false);
    answer(`DELETE /api/tournaments/${TOURNAMENT}`, { status: 204 });
    button("Cancel the tournament")?.click();
    const confirm = [...document.querySelectorAll("dialog button")].find(
      (each) => each.textContent === "Cancel the tournament",
    );
    (confirm as HTMLButtonElement | undefined)?.click();
    // The dialog gives the focus back to the button that opened it, as a browser's does.
    document.querySelector<HTMLButtonElement>(".cancel-tournament")?.focus();
    await answered();
    expect(status()).toBe(CANCELLED);
    expect(document.activeElement).toBe(document.querySelector("h1.tournament-name"));
  });

  // Plan, test 48, the half that is a tournament's own page; the list's half is in
  // tournaments-page.test.ts, beside what opens that page.
  it("tournament pages pass axe-core: a tournament before, during, and after", async () => {
    await early(infoOf(), true);
    expect(await violations()).toEqual([]);

    const games = [{ room: ROOM, north: "mira", south: "tova" }];
    const during = await entered({ state: "paused", resumeAt: RUNNING + 2 * MINUTE });
    during.link.wire.deliver({ ...heard(STARTED, [...ROWS, row(4, null)]), games });
    expect(await violations()).toEqual([]);

    await open(STARTED, { guest: true, at: RUNNING });
    expect(await violations()).toEqual([]);

    await open(OVER, { standings: standingsOf(ROWS), at: SATURDAY + 300 * MINUTE });
    expect(await violations()).toEqual([]);

    // The heading can take the focus, and the standings are a table with a caption and headers.
    expect(document.querySelector("h1.tournament-name")?.getAttribute("tabindex")).toBe("-1");
    expect(text("table.standings caption")).toBe(
      "Players by points. Results are each game's points, oldest first.",
    );
    expect(each('table.standings thead th[scope="col"]')).toEqual([
      "Rank",
      "Player",
      "Rating",
      "Results",
      "Points",
    ]);
    expect(anchor("How tournaments work")?.getAttribute("href")).toBe("/tournaments#how");
  });
});
