// @vitest-environment jsdom
//
// The arenas view, whose markup is in play.html, from the arenas plan's interface
// (web/src/arenas-view.ts): createArenas(doc, arenas, options) and countsText(counts). The view
// is over a real Arenas at the table of arenas-helpers.ts, and is drawn again on every change, as
// play.ts draws it. The tests find things as a reader would: a field by its label, a button by its
// words, a status or alert by its role.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEAM } from "../../protocol/tests/helpers";
import { createArenas, countsText } from "../src/arenas-view";
import { flagTitle } from "../src/dom";
import { encodeTeam } from "../src/team-code";
import type { SavedTeam } from "../src/team-store";
import { lobbyTable, opens, seekOf } from "./arenas-helpers";
import type { LobbyTable } from "./arenas-helpers";
import { button, frame, isShown, polyfillDialogs, showPage, shownText } from "./dom-helpers";

const MINE: SavedTeam = { id: "t1", name: "Wall", code: encodeTeam(TEAM) };
const NEWS_MS = 5000;

/** An Arenas at the table with the view over it, drawn on every change, its socket not yet open. */
function viewOf(table: LobbyTable) {
  const player = table.arenas();
  const onChoice = vi.fn();
  const waitWithComputer = vi.fn();
  const view = createArenas(document, player.arenas, {
    teams: { offered: [MINE], chosen: "default" },
    turnTime: "standard",
    onChoice,
    waitWithComputer,
  });
  player.arenas.onChange(view.update);
  view.update();
  return { ...player, view, onChoice, waitWithComputer };
}

/** The same, with its socket open. */
function viewAt(table: LobbyTable) {
  const player = viewOf(table);
  player.wire.open();
  table.settle();
  return player;
}

function section(): HTMLElement {
  const found = document.querySelector<HTMLElement>("#arenas");
  if (!found) throw new Error("play.html has no #arenas");
  return found;
}

/** What the shown regions with this role say. */
function said(role: "status" | "alert"): string[] {
  return [...document.querySelectorAll(`[role="${role}"]`)]
    .filter(isShown)
    .map((each) => each.textContent ?? "");
}

function news(): string {
  return document.querySelector(".arenas-news")?.textContent ?? "";
}

/** The arena buttons, first to last. */
function sits(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>(".arenas-list button")];
}

beforeEach(() => {
  showPage("play");
  polyfillDialogs();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("arenas-view: the arenas", () => {
  it("arenas-view: the view opens on its heading, with the counts, the connection, the team, the turn time, and Quick game", () => {
    viewAt(lobbyTable());
    expect(isShown(section())).toBe(true);
    expect(document.activeElement?.textContent).toBe("Arenas");
    expect(shownText(section())).toContain("1 player online, 0 games in play");
    expect(said("status")).toContain("Connected");
    const team = document.querySelector<HTMLSelectElement>("#arenas-team");
    expect([...(team?.labels ?? [])].map((label) => label.textContent)).toEqual(["Your team"]);
    expect(team?.options[0]?.textContent).toBe("Default team (rule 2.7)");
    expect(team?.options[1]?.textContent).toBe("Wall");
    const group = document.querySelector(".arenas-start fieldset");
    expect(group?.querySelector("legend")?.textContent).toBe("Turn time");
    const checked = group?.querySelector<HTMLInputElement>("input:checked");
    expect(checked?.closest("label")?.textContent?.trim()).toBe("Standard turns");
    expect(button("Quick game")).toBeDefined();
  });

  it("arenas-view: countsText counts in words, singular and plural", () => {
    expect(countsText({ players: 1, games: 1 })).toBe("1 player online, 1 game in play");
    expect(countsText({ players: 12, games: 3 })).toBe("12 players online, 3 games in play");
    expect(countsText({ players: 2, games: 0 })).toBe("2 players online, 0 games in play");
  });

  it("arenas-view: an empty lobby says nobody is waiting and offers the computer", () => {
    const { waitWithComputer } = viewAt(lobbyTable());
    expect(shownText()).toContain(
      "No one is waiting. Press Quick game to open an arena; you can play the computer while you wait.",
    );
    button("Quick game")?.click();
    button("Play the computer while you wait")?.click();
    expect(waitWithComputer).toHaveBeenCalledOnce();
  });

  it("arenas-view: each open arena is one button that says its turn time and Casual, oldest first", () => {
    const table = lobbyTable();
    viewAt(table);
    opens(table, { turnTime: "standard" });
    opens(table, { turnTime: "long" });
    expect(sits().map((sit) => sit.textContent)).toEqual([
      "Sit: Standard turns. Casual.",
      "Sit: Long turns, three times as long. Casual.",
    ]);
    for (const sit of sits()) expect(sit.parentElement?.closest("ol")).not.toBeNull();
    for (const sit of sits()) expect(sit.parentElement?.tagName).toBe("LI");
    expect(shownText()).not.toContain("No one is waiting.");
  });

  it("arenas-view: Quick game shows the waiting panel, focused, and hides the start form", () => {
    const table = lobbyTable();
    const { wire } = viewAt(table);
    button("Quick game")?.click();
    expect(wire.sent.at(-1)).toEqual({ type: "seek", options: { turnTime: "standard" } });
    table.settle();
    expect(document.activeElement?.textContent).toBe("Your arena is open");
    expect(shownText(section())).toContain(
      "Standard turns. The game starts as soon as someone sits.",
    );
    expect(button("Quick game")).toBeUndefined();
  });

  it("arenas-view: a change of team or turn time is handed to onChoice", () => {
    const table = lobbyTable();
    const { onChoice, view, wire } = viewAt(table);
    const team = document.querySelector<HTMLSelectElement>("#arenas-team");
    if (!team) throw new Error("no team choice");
    team.value = MINE.id;
    team.dispatchEvent(new Event("change", { bubbles: true }));
    const long = document.querySelector<HTMLInputElement>(
      'input[name="arenas-turn-time"][value="long"]',
    );
    long?.click();
    expect(onChoice).toHaveBeenLastCalledWith(MINE.id, "long");
    expect(view.team()).toBe(MINE.id);
    button("Quick game")?.click();
    expect(wire.sent.at(-1)).toEqual({ type: "seek", options: { turnTime: "long" } });
  });
});

describe("arenas-view: telling the player", () => {
  it("arenas-view: a new arena is told in one polite line, and several in five seconds are told as a count", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const table = lobbyTable();
    viewAt(table);
    opens(table, { turnTime: "standard" });
    vi.advanceTimersByTime(NEWS_MS - 1);
    expect(news()).toBe("");
    vi.advanceTimersByTime(1);
    expect(news()).toBe("An arena opened: Standard turns.");
    expect(document.querySelector(".arenas-news")?.getAttribute("role")).toBe("status");

    // With two turn times, every second seek pairs, so five Long seeks open three arenas.
    for (let count = 0; count < 5; count++) opens(table, { turnTime: "long" });
    expect(news()).toBe("An arena opened: Standard turns.");
    vi.advanceTimersByTime(NEWS_MS);
    expect(news()).toBe("3 arenas opened.");
  });

  it("arenas-view: nothing is told while the board is beside it", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const table = lobbyTable();
    const { view } = viewAt(table);
    button("Quick game")?.click();
    table.settle();
    view.beside(true);
    opens(table, { turnTime: "long" });
    vi.advanceTimersByTime(NEWS_MS);
    expect(news()).toBe("");
  });

  it("arenas-view: Close your arena returns focus to Quick game and says the arena is closed", () => {
    const table = lobbyTable();
    const { arenas, wire } = viewAt(table);
    button("Quick game")?.click();
    table.settle();
    button("Close your arena")?.click();
    expect(wire.sent.at(-1)).toEqual({ type: "cancel" });
    expect(arenas.state).toEqual({ kind: "idle" });
    expect(document.activeElement).toBe(button("Quick game"));
    expect(news()).toBe("Your arena is closed.");
  });

  it("arenas-view: a refusal is an alert, read after it is shown", async () => {
    const table = lobbyTable();
    const owner = opens(table, { turnTime: "standard" });
    viewAt(table);
    const thief = opens(table, { turnTime: "long" });
    thief.arenas.sit(seekOf(owner));
    sits()[0]?.click();
    table.settle();
    expect(said("alert")).toEqual([]);
    await frame();
    expect(said("alert")).toEqual([
      "Someone else took that arena. Choose another, or press Quick game.",
    ]);
  });

  it("arenas-view: when the focused arena's button goes, focus moves to Quick game", () => {
    const table = lobbyTable();
    const owner = opens(table, { turnTime: "standard" });
    viewAt(table);
    sits()[0]?.focus();
    owner.arenas.close();
    table.settle();
    expect(sits()).toEqual([]);
    expect(document.activeElement).toBe(button("Quick game"));
  });

  it("arenas-view: Quick game while not connected is said politely, not as an alert, until the arena opens", async () => {
    const table = lobbyTable();
    const { wire } = viewAt(table);
    wire.drop();
    button("Quick game")?.click();
    await frame();
    const waiting = "Not connected. Your arena will open once the connection is back.";
    const notice = () => document.querySelector(".arenas-notice")?.textContent;
    expect(news()).toBe(waiting);
    expect(notice()).toBe(waiting);
    expect(said("alert")).toEqual([]);
    expect(said("status")).toContain("Reconnecting, try 1");
    wire.open();
    table.settle();
    expect(notice()).toBe("");
  });

  it("arenas-view: an unreadable message's alert has a Reload button", async () => {
    const table = lobbyTable();
    const { wire } = viewAt(table);
    wire.deliver({ type: "refused", reason: "malformed" });
    await frame();
    expect(said("alert")).toEqual(["The server couldn't read that. Reload to carry on."]);
    expect(button("Reload")).toBeDefined();
  });

  it("arenas-view: a server that no longer serves this page's version says so, with Reload", async () => {
    const { wire } = viewAt(lobbyTable());
    expect(button("Reload")).toBeUndefined();
    wire.status("outdated");
    await frame();
    expect(said("alert")).toEqual(["Spirecrown has been updated. Reload the page to play online."]);
    expect(button("Reload")).toBeDefined();
  });

  it("arenas-view: while the room is being made, Sit and Quick game can't be pressed", () => {
    const table = lobbyTable();
    opens(table, { turnTime: "long" });
    opens(table, { turnTime: "standard" });
    const { arenas, wire } = viewAt(table);
    sits()[0]?.click();
    expect(arenas.state).toEqual({ kind: "pairing" });
    const sent = wire.sent.length;
    const all = [...sits(), button("Quick game")];
    for (const each of all) expect(each?.getAttribute("aria-disabled")).toBe("true");
    for (const each of all) each?.click();
    expect(wire.sent).toHaveLength(sent);
  });
});

describe("arenas-view: beside a computer game", () => {
  it("arenas-view: beside the board, only the bar shows, and it warns what happens when someone sits", () => {
    const table = lobbyTable();
    const { view, wire } = viewAt(table);
    opens(table, { turnTime: "long" });
    button("Quick game")?.click();
    table.settle();
    view.beside(true);
    expect(shownText(section())).toBe(
      "Your arena is open: Standard turns. If someone sits, this game ends and yours begins. Close your arena",
    );
    // The line comes back while the arena waits for the connection.
    wire.drop();
    expect(shownText(section())).toContain("Reconnecting, try 1");
  });

  it("arenas-view: leave hides the arenas, and the next view starts afresh", () => {
    const table = lobbyTable();
    const { view } = viewAt(table);
    opens(table, { turnTime: "long" });
    view.leave();
    expect(isShown(section())).toBe(false);
    viewAt(lobbyTable());
    expect(sits()).toEqual([]);
  });
});

// The review of the build.
describe("arenas-view: what the review found", () => {
  // WCAG 2.4.3: the waiting panel, which held the focus, went as the taken arena became a room,
  // and beside the board the bar went with it.
  it("arenas-view: once the player's arena is taken, its panel stays, focused, while the room is made", () => {
    const table = lobbyTable();
    const { arenas, wire } = viewAt(table);
    button("Quick game")?.click();
    table.settle();
    wire.deliver({ type: "closed", seek: seekOf({ arenas }), why: "taken" });
    expect(arenas.state).toEqual({ kind: "pairing" });
    expect(document.activeElement?.textContent).toBe("Your arena is open");
    expect(button("Quick game")).toBeUndefined();
    for (const words of ["Play the computer while you wait", "Close your arena"]) {
      expect(button(words)?.getAttribute("aria-disabled"), words).toBe("true");
    }
    const sent = wire.sent.length;
    button("Close your arena")?.click();
    expect(wire.sent).toHaveLength(sent);
  });

  it("arenas-view: beside the board, the bar stays while the taken arena becomes a room", () => {
    const table = lobbyTable();
    const { arenas, view, wire } = viewAt(table);
    button("Quick game")?.click();
    table.settle();
    view.beside(true);
    wire.deliver({ type: "closed", seek: seekOf({ arenas }), why: "taken" });
    expect(shownText(section())).toBe(
      "Your arena is open: Standard turns. If someone sits, this game ends and yours begins. Close your arena",
    );
  });
});

// The second review of the build.
describe("arenas-view: what the second review found", () => {
  const BAR =
    "Your arena is open: Standard turns. If someone sits, this game ends and yours begins. Close your arena";
  const EMPTY = "No one is waiting.";

  // Beside the board, an arena that closed for any reason but Close took the bar with it, and
  // its words went only to screen readers.
  it("arenas-view: beside the board, an arena that closes by itself leaves the bar, saying why, with Quick game", async () => {
    const table = lobbyTable();
    const { arenas, view, wire } = viewAt(table);
    button("Quick game")?.click();
    table.settle();
    view.beside(true);
    button("Close your arena")?.focus();
    table.clock.now += 30 * 60 * 1000;
    table.sweep();
    expect(arenas.state).toEqual({ kind: "idle" });
    await frame();
    const expired =
      "Your arena closed after 30 minutes with nobody sitting. Press Quick game to open it again.";
    expect(said("alert")).toEqual([expired]);
    expect(shownText(section())).toContain(expired);
    expect(document.activeElement).toBe(button("Quick game"));
    expect(shownText(section())).not.toContain(EMPTY);

    button("Quick game")?.click();
    expect(wire.sent.at(-1)).toEqual({ type: "seek", options: { turnTime: "standard" } });
    table.settle();
    expect(shownText(section())).toBe(BAR);
    expect(document.activeElement?.textContent).toBe("Your arena is open: Standard turns.");
  });

  // What the notice said before the computer game stayed in the bar for the whole game.
  it("arenas-view: beside the board, the bar drops what the arenas said before", async () => {
    const table = lobbyTable();
    const { arenas, view } = viewAt(table);
    // As play.ts sends a player back after a no-show: Quick game, then why.
    button("Quick game")?.click();
    arenas.tell(
      "Your opponent didn't arrive. You're back in the arenas, and your arena is open again.",
    );
    table.settle();
    view.beside(true);
    await frame();
    expect(shownText(section())).toBe(BAR);
    expect(said("alert")).toEqual([]);
  });

  // WCAG 2.4.3: Quick game was hidden while the player's arena was open, so focus fell to the page.
  it("arenas-view: when the focused arena's button goes while the player's arena is open, focus moves to that arena", () => {
    const table = lobbyTable();
    const owner = opens(table, { turnTime: "long" });
    viewAt(table);
    button("Quick game")?.click();
    table.settle();
    sits()[0]?.focus();
    owner.arenas.close();
    table.settle();
    expect(sits()).toEqual([]);
    expect(document.activeElement?.textContent).toBe("Your arena is open");
  });

  // WCAG 2.4.3: the lobby closes the sat-at arena before it pairs, which took the pressed Sit away.
  it("arenas-view: a pressed Sit keeps the focus while the lobby pairs", () => {
    const table = lobbyTable();
    opens(table, { turnTime: "standard" });
    const { arenas, paired } = viewAt(table);
    const [sit] = sits();
    sit?.focus();
    sit?.click();
    table.settle();
    expect(paired).toHaveLength(1);
    expect(arenas.state).toEqual({ kind: "pairing" });
    expect(document.activeElement).toBe(sit);
    expect(sit?.getAttribute("aria-disabled")).toBe("true");
  });

  // The empty line offered Quick game where it was hidden, and said no one was waiting before
  // the page knew.
  it("arenas-view: the empty line shows only to an idle player who has heard the lobby", () => {
    const table = lobbyTable();
    const { wire } = viewOf(table);
    expect(shownText(section())).not.toContain(EMPTY);
    wire.open();
    table.settle();
    expect(shownText(section())).toContain(EMPTY);
    button("Quick game")?.click();
    table.settle();
    expect(shownText(section())).not.toContain(EMPTY);
    button("Close your arena")?.click();
    expect(shownText(section())).toContain(EMPTY);
    wire.drop();
    expect(shownText(section())).not.toContain(EMPTY);
  });
});

describe("flagTitle", () => {
  afterEach(() => {
    delete (document as { visibilityState?: string }).visibilityState;
  });

  function visibility(state: "hidden" | "visible"): void {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  }

  it("flagTitle: the title says the words while the tab is hidden, and goes back when it is shown", () => {
    expect(document.title).toBe("Play Spirecrown");
    visibility("hidden");
    flagTitle(document, "Opponent found");
    expect(document.title).toBe("Opponent found · Play Spirecrown");
    visibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(document.title).toBe("Play Spirecrown");

    flagTitle(document, "Opponent found");
    expect(document.title).toBe("Play Spirecrown");
  });

  // Found in review: a second flag kept the flagged title to go back to, so it stayed for good.
  it("flagTitle: flagged twice while hidden, the title still goes back when it is shown", () => {
    visibility("hidden");
    flagTitle(document, "Opponent found");
    flagTitle(document, "Opponent found");
    expect(document.title).toBe("Opponent found · Play Spirecrown");
    visibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(document.title).toBe("Play Spirecrown");
  });
});

// Spectate plan, web/src/arenas-view.ts: the arena games in play, to watch.
describe("arenas-view: Live games", () => {
  const GAME = { room: "k7m2q9xr4t", options: { turnTime: "standard" } } as const;
  const LONG_GAME = { room: "q9xr4tk7m2", options: { turnTime: "long" } } as const;

  /** The watch links, first to last. */
  function watches(): HTMLAnchorElement[] {
    return [...document.querySelectorAll<HTMLAnchorElement>(".live-list a")];
  }

  function liveParts(): Element[] {
    return ["#live-heading", ".live-list", ".live-empty"].flatMap((selector) => {
      const found = document.querySelector(selector);
      return found ? [found] : [];
    });
  }

  it("arenas: Live games lists each arena game in play as a link to watch it", () => {
    const table = lobbyTable();
    table.playing([LONG_GAME, GAME]);
    viewAt(table);
    expect(isShown(document.querySelector("#live-heading") ?? document.body)).toBe(true);
    expect(watches().map((each) => each.textContent)).toEqual([
      "Watch: Long turns, three times as long. Casual.",
      "Watch: Standard turns. Casual.",
    ]);
    expect(watches().map((each) => each.href)).toEqual([
      `${location.origin}/play.html?watch=${LONG_GAME.room}`,
      `${location.origin}/play.html?watch=${GAME.room}`,
    ]);
    expect(isShown(document.querySelector(".live-empty") ?? document.body)).toBe(false);
  });

  // Review: the line said no games were in play before the lobby was heard, and while its
  // connection was down.
  it("arenas: with no game in play, Live games says so, once the lobby is heard", () => {
    const table = lobbyTable();
    const { wire } = viewOf(table);
    const empty = document.querySelector(".live-empty") ?? document.body;
    expect(isShown(empty)).toBe(false);
    wire.open();
    table.settle();
    expect(isShown(empty)).toBe(true);
    expect(empty.textContent).toBe("No arena games are being played right now.");
    expect(watches()).toEqual([]);
    wire.drop();
    expect(isShown(empty)).toBe(false);
  });

  it("arenas: Live games hides while the player's own arena is open, and beside the board", () => {
    const table = lobbyTable();
    table.playing([GAME]);
    const { view } = viewAt(table);
    button("Quick game")?.click();
    table.settle();
    for (const part of liveParts()) expect(isShown(part)).toBe(false);
    button("Close your arena")?.click();
    table.settle();
    for (const part of liveParts().slice(0, 2)) expect(isShown(part)).toBe(true);
    view.beside(true);
    for (const part of liveParts()) expect(isShown(part)).toBe(false);
  });

  it("arenas: a game that ends leaves the list, and a focused link's focus goes to the Live games heading", () => {
    const table = lobbyTable();
    table.playing([LONG_GAME, GAME]);
    viewAt(table);
    const [kept, ending] = watches();
    kept?.focus();
    table.playing([GAME, LONG_GAME]);
    // A row that stays is the same link, so the focus stays on it.
    expect(watches()).toEqual([ending, kept]);
    expect(document.activeElement).toBe(kept);
    ending?.focus();
    table.playing([LONG_GAME]);
    expect(watches()).toEqual([kept]);
    expect(document.activeElement).toBe(document.querySelector("#live-heading"));
  });

  it("arenas: a change to the live games is not announced", () => {
    const table = lobbyTable();
    viewAt(table);
    const before = news();
    table.playing([GAME]);
    expect(watches()).toHaveLength(1);
    expect(news()).toBe(before);
    expect(said("alert")).toEqual([]);
    expect(
      document.querySelector(".live-list")?.closest("[aria-live], [role='status']"),
    ).toBeNull();
  });

  it("arenas: leave empties Live games for the next view", () => {
    const table = lobbyTable();
    table.playing([GAME]);
    const { view } = viewAt(table);
    view.leave();
    viewAt(lobbyTable());
    expect(watches()).toEqual([]);
  });
});
