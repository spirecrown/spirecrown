// @vitest-environment jsdom
//
// The result dialog after an online game, which the plan describes and the build decided: the
// dice line, Rematch, and New game ("At the end, the result dialog adds "Dice checked: every
// roll came from the seed the server fixed before the game.", Rematch, and New game. Rematch
// shows "Waiting for North to accept" until both have asked.").
import { COMPUTER_TEAMS } from "@spirecrown/engine";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SITE } from "@spirecrown/protocol/downloads";
import { setAddress } from "../src/address";
import { PREPARED_TEAMS } from "../src/computer-teams";
import type { Match } from "../src/match";
import type { OnlineGame } from "../src/online";
import { keepGame } from "../src/keep-game";
import { createPanel } from "../src/panel";
import { decodeTeam, readLink, teamLink } from "../src/team-code";
import { TournamentClient } from "../src/tournament-client";
import { anchor, button, isShown, polyfillDialogs, shownText, text } from "./dom-helpers";
import {
  arena,
  CHANGES,
  HITS,
  KNIGHT,
  matchAt,
  memoryShelf,
  newMatch,
  ROOM,
  sorted,
  TOURNAMENT,
} from "./helpers";
import {
  dailyStarted,
  home,
  loneLink,
  matchOf,
  MIDDLE,
  openTable,
  OUTCOME,
  playerOn,
  ratedGame,
  started,
  stepUp,
  strike,
  tournamentGame,
} from "./online-helpers";
import type { TableOptions } from "./online-helpers";
import { entryOf, heard, infoOf, tournamentLink } from "./tournament-helpers";

const CHECKED = "Dice checked: every roll came from the seed the server fixed before the game.";

/**
 * The panel's result dialog in the page, shown for this game; Rematch asks as play.ts has it. After
 * a tournament game, `tournament` is the client play.ts opens when the game ends.
 */
function dialogFor(
  match: Match,
  online: OnlineGame | null,
  tournament: TournamentClient | null = null,
) {
  const playAgain = vi.fn();
  const newOpponent = vi.fn();
  // As play.ts has it: the arenas take the place of the watched game in the address.
  const watchOthers = vi.fn(() => setAddress({ room: null, watch: null, arenas: "" }));
  const panel = createPanel(
    document,
    () => undefined,
    playAgain,
    () => online?.rematch(),
    newOpponent,
    watchOthers,
  );
  document.body.replaceChildren(panel.element, panel.dialog);
  panel.update(match, online, match.seat, null, "figures", true, tournament);
  return { panel, playAgain, newOpponent, watchOthers };
}

const PAGE_LINK = "This game's page (opens in a new tab)";

/** The game's page on the site, where the result dialog links it. */
const pageOf = (id: string | undefined) => `${location.origin}/g/${id}`;

/** The dialog's line about the game's page, if it says anything: its words and its link. */
function archiveLine() {
  const line = document.querySelector(".result-archive");
  if (!isShown(line) || !line.textContent) return null;
  const link = line.querySelector("a");
  return {
    words: (line.textContent ?? "").replace(/\s+/g, " ").trim(),
    link: [link?.textContent, link?.getAttribute("href")],
  };
}

/** The words on the result dialog's buttons that are shown, first to last. */
function actions(): (string | null)[] {
  return [...document.querySelectorAll(".result-actions button")]
    .filter((each) => !each.closest("[hidden]"))
    .map((each) => each.textContent);
}

/** A game at a table that South has surrendered. */
function ended() {
  const seats = started();
  matchOf(seats.guest).surrender();
  seats.table.settle();
  return seats;
}

beforeEach(() => {
  polyfillDialogs();
});

describe("result dialog: an online game", () => {
  // Found in the browser walk-through: a tab whose seat was taken still offered Surrender.
  it("panel: once the seat is taken elsewhere, the panel offers no surrender", () => {
    const { host } = started();
    const { panel } = dialogFor(matchOf(host), host.game);
    expect(button("Hold to surrender")?.disabled).toBe(false);
    host.wire.status("replaced");
    panel.update(matchOf(host), host.game);
    expect(button("Hold to surrender")?.disabled).toBe(true);
  });

  it("result: after an online game the dialog checks the dice and offers Rematch and New game", () => {
    const { host } = ended();
    const { playAgain } = dialogFor(matchOf(host), host.game);
    expect(shownText()).toContain("North wins");
    expect(shownText()).toContain(CHECKED);
    expect(button("Rematch")).toBeDefined();
    expect(button("Play again")).toBeUndefined();
    button("New game")?.click();
    expect(playAgain).toHaveBeenCalledOnce();
  });

  it('result: Rematch asks once, then says "Waiting for South to accept"; the other side sees the ask', () => {
    const { table, host, guest } = ended();
    const { panel } = dialogFor(matchOf(host), host.game);
    button("Rematch")?.click();
    table.settle();
    panel.update(matchOf(host), host.game);
    expect(host.wire.sent.at(-1)).toEqual({ type: "rematch" });
    expect(shownText()).toContain("Waiting for South to accept.");
    expect(button("Rematch")?.getAttribute("aria-disabled")).toBe("true");
    // Asked once: a second press sends nothing more.
    button("Rematch")?.click();
    expect(host.wire.sent.filter((message) => message.type === "rematch")).toHaveLength(1);

    dialogFor(matchOf(guest), guest.game);
    expect(shownText()).toContain("North wants a rematch.");
    expect(button("Rematch")?.getAttribute("aria-disabled")).toBe("false");
  });

  // Arenas plan: "After an arena game the result dialog offers "New opponent" beside Rematch and
  // New game."
  it("result: after an arena game the dialog offers New opponent, and pressing it calls newOpponent", () => {
    const table = openTable();
    const north = table.player({ role: "paired" });
    const south = table.player({ role: "paired" });
    for (const { wire } of [north, south]) wire.open();
    table.settle();
    matchOf(south).surrender();
    table.settle();
    const { newOpponent } = dialogFor(matchOf(north), north.game);
    expect(actions()).toEqual(["Rematch", "New opponent", "New game"]);
    button("New opponent")?.click();
    expect(newOpponent).toHaveBeenCalledOnce();
  });

  // Daily games plan, test 43. A daily room keeps no rematch; the player Quick game seated at an
  // arena is offered a new opponent, as after a live arena game.
  it("result: a daily game offers no rematch", () => {
    /** What the dialog offers this player after a daily game that mira, South, surrendered. */
    const offered = (options: TableOptions, who: "host" | "guest") => {
      const seats = dailyStarted(options);
      matchOf(seats.guest).surrender();
      seats.table.settle();
      const { newOpponent } = dialogFor(matchOf(seats[who]), seats[who].game);
      expect(shownText()).toContain("North wins");
      return { actions: actions(), newOpponent };
    };

    const sitter = offered({ listed: true }, "guest");
    expect(sitter.actions).toEqual(["New opponent", "New game"]);
    button("New opponent")?.click();
    expect(sitter.newOpponent).toHaveBeenCalledOnce();
    expect(offered({ listed: true }, "host").actions).not.toContain("Rematch");

    for (const who of ["host", "guest"] as const) {
      expect(offered({}, who).actions, who).toEqual(["New game"]);
    }

    // Review: the opponent is away at the end, as a daily player usually is, and the dialog said a
    // rematch waited for them.
    const away = dailyStarted();
    away.guest.wire.drop();
    away.host.wire.drop();
    away.host.wire.open();
    away.table.settle();
    expect(away.host.game.status.opponentConnected).toBe(false);
    matchOf(away.host).surrender();
    away.table.settle();
    dialogFor(matchOf(away.host), away.host.game);
    expect(shownText()).toContain("South wins");
    expect(shownText()).not.toMatch(/rematch/i);
  });

  // Game archive plan, test 57: the link shows once the server says the game is written, under
  // the dice line, with how long the game is kept.
  it("the result dialog links the game's page once it is archived, and not before", () => {
    const { table, host, guest } = ended();
    const { panel } = dialogFor(matchOf(host), host.game);
    expect(archiveLine()).toBeNull();
    expect(shownText()).not.toContain("This game's page");

    const { id } = table.game;
    table.archive();
    panel.update(matchOf(host), host.game);
    expect(archiveLine()).toEqual({
      words:
        "This game's page (opens in a new tab), to watch it again or share it. It's kept for 30 days.",
      link: [PAGE_LINK, pageOf(id)],
    });
    // A new tab, as the replay's link, so that the room and its rematch stay open.
    expect(document.querySelector(".result-archive a")?.getAttribute("target")).toBe("_blank");
    const dice = document.querySelector(".dice");
    const line = document.querySelector(".result-archive");
    expect(line?.tagName).toBe("P");
    expect(dice && line && dice.compareDocumentPosition(line)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    dialogFor(matchOf(guest), guest.game);
    expect(archiveLine()?.link).toEqual([PAGE_LINK, pageOf(id)]);
  });

  // The apps have one window and serve no game's page, so there the link goes to the site, which
  // the app opens in the browser, and the room stays open in the app.
  it("in the apps, the result dialog links the game's page on the site, in place", () => {
    const { table, host } = ended();
    table.archive();
    vi.stubGlobal("location", new URL("tauri://localhost/play"));
    try {
      dialogFor(matchOf(host), host.game);
      expect(archiveLine()?.link).toEqual(["This game's page", `${SITE}/g/${table.game.id}`]);
      expect(document.querySelector(".result-archive a")?.hasAttribute("target")).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // The line comes while the dialog is open, so it is a status region that is there, empty, before
  // it is filled, and a screen reader reads it as it comes (WCAG 4.1.3).
  it("the result dialog's line about the game's page is read out as it comes", () => {
    const { table, host } = ended();
    const { panel } = dialogFor(matchOf(host), host.game);
    const line = document.querySelector(".result-archive");
    expect(line?.getAttribute("role")).toBe("status");
    expect(isShown(line)).toBe(true);
    expect(line?.textContent).toBe("");

    table.archive();
    panel.update(matchOf(host), host.game);
    expect(document.querySelector(".result-archive")).toBe(line);
    expect(archiveLine()?.link).toEqual([PAGE_LINK, pageOf(table.game.id)]);
  });

  // Game archive plan, test 57, with a named seat: both players read the account's line.
  it("the result dialog says a game with a signed-in player is kept while an account exists", () => {
    const table = openTable();
    const host = table.player({ role: "host" });
    host.wire.account = { id: "a", name: "keltz" };
    host.wire.open();
    table.settle();
    const guest = table.player({ role: "guest" });
    guest.wire.open();
    table.settle();
    guest.game.join();
    table.settle();
    matchOf(guest).surrender();
    table.settle();
    table.archive();

    for (const player of [host, guest]) {
      dialogFor(matchOf(player), player.game);
      expect(archiveLine()).toEqual({
        words:
          "This game's page (opens in a new tab), to watch it again or share it. It's kept while a player's account exists.",
        link: [PAGE_LINK, pageOf(table.game.id)],
      });
    }
  });

  it("result: after an invite game there is no New opponent", () => {
    const { host, guest } = ended();
    for (const player of [host, guest]) {
      dialogFor(matchOf(player), player.game);
      expect(button("Rematch")).toBeDefined();
      expect(button("New opponent")).toBeUndefined();
    }
  });

  it("result: a seed that doesn't match the commitment fails the dice check, in words", () => {
    const { table } = ended();
    const { setup, commitment, record, state } = table.game;
    const link = loneLink();
    const { game } = playerOn(link, { role: "guest" });
    const taken = { taken: true, connected: true, rematch: false, name: null, rating: null };
    link.wire.open();
    link.wire.deliver({
      type: "room",
      phase: "over",
      options: { turnTime: "standard" },
      you: "south",
      seats: { north: taken, south: taken },
      push: [],
      watchers: 0,
      delayed: false,
      rated: false,
      listed: false,
      tournament: null,
    });
    link.wire.deliver({ type: "sync", setup, commitment, record, state, timeLeftMs: 0 });
    link.wire.deliver({ type: "reveal", seed: "00".repeat(32) });

    dialogFor(matchOf({ game }), game);
    expect(shownText()).toContain("Dice check failed");
    expect(shownText()).not.toContain(CHECKED);
  });

  it("result: after a game at one screen the dialog offers Play again, and nothing online", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    match.surrender();
    expect(match.state.result).not.toBeNull();
    dialogFor(match, null);
    expect(button("Play again")).toBeDefined();
    expect(button("Rematch")).toBeUndefined();
    expect(shownText()).not.toContain("Dice");
  });

  // Quick-phrases plan: the dialog's phrases are filled and shown by createPhrases over an online
  // game only.
  it("result: after a local game the dialog offers no phrases", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    match.surrender();
    const { panel } = dialogFor(match, null);
    const phrases = panel.dialog.querySelector(".result-phrases");
    expect(phrases?.hasAttribute("hidden")).toBe(true);
    expect(phrases?.getAttribute("role")).toBe("group");
    expect(phrases?.getAttribute("aria-label")).toBe("Phrases");
    expect(button("Good game")).toBeUndefined();
    expect(panel.dialog.querySelector(".result-said")?.getAttribute("role")).toBe("status");
  });

  // Moderation plan: createReport fills the slot after an online game against a named opponent.
  it("play.html: the result dialog has a report slot before its actions", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    match.surrender();
    const { panel } = dialogFor(match, null);
    const slot = panel.dialog.querySelector(".result-report");
    expect(slot?.hasAttribute("hidden")).toBe(true);
    expect(slot?.previousElementSibling?.matches(".result-said")).toBe(true);
    expect(slot?.nextElementSibling?.matches(".result-actions")).toBe(true);
  });
});

// The reviews of the build, and the accessibility check (WCAG 2.2 AA).
describe("panel: what the reviews found", () => {
  /** A panel over a local game whose buttons act on it, as play.ts wires one. */
  function panelOver(match: Match) {
    const panel = createPanel(document, (command) => command(match), vi.fn());
    document.body.replaceChildren(panel.element, panel.dialog);
    panel.update(match);
    return panel;
  }

  it("result: Rematch can't be pressed while the opponent is away, and the line says why", () => {
    const { table, host, guest } = ended();
    guest.wire.drop();
    table.settle();
    dialogFor(matchOf(host), host.game);
    expect(shownText()).toContain("South lost connection, so a rematch waits until they are back.");
    expect(button("Rematch")?.getAttribute("aria-disabled")).toBe("true");
    button("Rematch")?.click();
    expect(host.wire.sent.filter((message) => message.type === "rematch")).toEqual([]);
  });

  it("result: Rematch pressed while offline is marked asked and says it will go once connected", () => {
    const { host } = ended();
    const { panel } = dialogFor(matchOf(host), host.game);
    host.wire.drop();
    button("Rematch")?.click();
    panel.update(matchOf(host), host.game);
    expect(shownText()).toContain(
      "Not connected. Your rematch will be asked for once the connection is back.",
    );
    expect(button("Rematch")?.getAttribute("aria-disabled")).toBe("true");
  });

  // WCAG 2.1.1, 2.4.3: the modal result stayed over the alert, and Reload couldn't be reached.
  it("result: when another tab takes the seat after the end, the result dialog closes", () => {
    const { host } = ended();
    const { panel } = dialogFor(matchOf(host), host.game);
    expect(panel.dialog.open).toBe(true);
    host.wire.status("replaced");
    panel.update(matchOf(host), host.game);
    expect(panel.dialog.open).toBe(false);
  });

  // WCAG 4.1.3: the dialog's name said who won; how was read only by moving to it.
  it("result: the dialog is described by the line that says how the game ended", () => {
    const { host } = ended();
    const { panel } = dialogFor(matchOf(host), host.game);
    const described = document.getElementById(panel.dialog.getAttribute("aria-describedby") ?? "");
    expect(described?.textContent).toBe("North wins: South surrendered.");
  });

  // WCAG 4.1.3: the status lines were written again with the same words on every render.
  it("result: the dice line and the rematch line keep their text when the words are the same", () => {
    const { host } = ended();
    const { panel } = dialogFor(matchOf(host), host.game);
    const lines = [".dice", ".rematch-line", ".message"].map((name) =>
      panel.dialog.ownerDocument.querySelector(name),
    );
    const before = lines.map((line) => line?.firstChild ?? null);
    panel.update(matchOf(host), host.game);
    expect(lines.map((line) => line?.firstChild ?? null)).toEqual(before);
  });

  // WCAG 2.5.3: the facing buttons show W, N, S, and E, and were named "Face west" and so on.
  it("panel: each facing button's name starts with the letter it shows", () => {
    panelOver(newMatch(KNIGHT, KNIGHT).match);
    for (const way of ["W", "N", "S", "E"]) {
      const face = button(way);
      expect(face?.getAttribute("aria-label")?.startsWith(`${way}:`)).toBe(true);
    }
  });

  // WCAG 2.1.1: a screen reader's Enter is a click, which Hold to surrender ignored.
  it("panel: a click on Hold to surrender asks first; Surrender ends the game, Keep playing doesn't", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    const panel = panelOver(match);
    button("Hold to surrender")?.click();
    expect(shownText()).toContain("Surrender the game?");
    expect(document.activeElement).toBe(button("Keep playing"));
    button("Keep playing")?.click();
    expect(match.state.result).toBeNull();
    expect(document.activeElement).toBe(button("Hold to surrender"));

    button("Hold to surrender")?.click();
    button("Surrender")?.click();
    panel.update(match);
    expect(match.state.result).toMatchObject({ kind: "win", winner: "south" });
  });

  it("panel: the click that ends a full hold surrenders once and asks nothing", () => {
    vi.useFakeTimers();
    const { match } = newMatch(KNIGHT, KNIGHT);
    panelOver(match);
    const hold = button("Hold to surrender");
    hold?.dispatchEvent(new Event("pointerdown"));
    vi.advanceTimersByTime(1000);
    hold?.dispatchEvent(new Event("pointerup"));
    hold?.click();
    vi.useRealTimers();
    expect(match.state.result).toMatchObject({ kind: "win" });
    expect(shownText()).not.toContain("Surrender the game?");
  });
});

describe("result dialog: the computer's team", () => {
  const DRAKE_RUSH = PREPARED_TEAMS.find((team) => team.id === "prepared:drake-rush") ?? null;

  /** A game at this screen that North has surrendered. */
  function surrendered(): Match {
    const { match } = newMatch(KNIGHT, KNIGHT);
    match.surrender();
    return match;
  }

  // Plan, test 32: the link says where it goes and names the team (WCAG 2.4.4, 2.5.3).
  it("result: after a game against a prepared team it names the team and links to it in the team builder", () => {
    const panel = createPanel(document, () => undefined, vi.fn());
    document.body.replaceChildren(panel.element, panel.dialog);
    panel.update(surrendered(), null, "north", DRAKE_RUSH);
    const line = document.querySelector(".result-team");
    expect(line?.hasAttribute("hidden")).toBe(false);
    expect(line?.textContent).toBe(
      "The computer played Drake Rush. Open Drake Rush in the team builder",
    );
    const link = line?.querySelector("a");
    expect(link?.textContent).toBe("Open Drake Rush in the team builder");
    const href = link?.getAttribute("href") ?? "";
    expect(href).toBe(teamLink(DRAKE_RUSH?.code ?? "", "Drake Rush"));
    const code = readLink(new URL(href, "http://localhost").hash)?.code ?? "";
    const formation = COMPUTER_TEAMS.find((team) => team.id === "drake-rush")?.formation ?? [];
    expect(sorted(decodeTeam(code) ?? [])).toEqual(sorted(formation));
  });

  // Review: the team line's link came first in the dialog, so a browser's showModal put the focus
  // on it, and Enter left the page (WCAG 2.4.3).
  it("result: the dialog opens with the focus on its first action, not on the team link", () => {
    const panel = createPanel(document, () => undefined, vi.fn());
    document.body.replaceChildren(panel.element, panel.dialog);
    panel.update(surrendered(), null, "north", DRAKE_RUSH);
    expect(document.activeElement).toBe(button("Play again"));

    const { host } = ended();
    dialogFor(matchOf(host), host.game);
    expect(document.activeElement).toBe(button("Rematch"));
  });

  // Review: each draw put the line's link in again, which dropped the focus on it to the page.
  it("result: the team link keeps the focus when the panel is drawn again", () => {
    const panel = createPanel(document, () => undefined, vi.fn());
    document.body.replaceChildren(panel.element, panel.dialog);
    const match = surrendered();
    panel.update(match, null, match.seat, DRAKE_RUSH);
    const link = document.querySelector<HTMLAnchorElement>(".result-team a");
    link?.focus();
    panel.update(match, null, match.seat, DRAKE_RUSH);
    expect(document.activeElement).toBe(link);
    expect(document.querySelector(".result-team")?.textContent).toBe(
      "The computer played Drake Rush. Open Drake Rush in the team builder",
    );
  });

  // Plan, test 33.
  it("result: with no prepared team the team line is hidden", () => {
    const panel = createPanel(document, () => undefined, vi.fn());
    document.body.replaceChildren(panel.element, panel.dialog);
    panel.update(surrendered(), null, "north", DRAKE_RUSH);
    panel.update(surrendered());
    expect(document.querySelector(".result-team")?.hasAttribute("hidden")).toBe(true);

    const { host } = ended();
    dialogFor(matchOf(host), host.game);
    expect(document.querySelector(".result-team")?.hasAttribute("hidden")).toBe(true);
  });
});

// Spectate plan: a spectator's result dialog has nothing to rematch.
describe("result dialog: a watched game", () => {
  /** A game watched to its end: South surrenders. */
  function watchedToTheEnd() {
    const seats = started();
    const watcher = seats.table.watcher();
    matchOf(seats.guest).surrender();
    seats.table.settle();
    return { ...seats, watcher };
  }

  /** The dialog's buttons a reader sees, in order. */
  function shownButtons(): string[] {
    return [...document.querySelectorAll(".result-actions button")]
      .filter((each) => !each.closest("[hidden]"))
      .map((each) => each.textContent ?? "");
  }

  it("result: after a watched game the dialog offers Watch other games and New game, and no Rematch, New opponent, or phrases", () => {
    const { watcher } = watchedToTheEnd();
    const { panel } = dialogFor(matchOf(watcher), watcher.game);
    expect(panel.dialog.open).toBe(true);
    expect(shownText()).toContain("North wins");
    expect(shownText()).toContain(CHECKED);
    expect(shownButtons()).toEqual(["Watch other games", "New game"]);
    // Review: the focus went to New game, after the primary action.
    expect(document.activeElement).toBe(button("Watch other games"));
    expect(button("Watch other games")?.classList.contains("primary")).toBe(true);
    expect(button("New game")?.classList.contains("primary")).toBe(false);
    expect(panel.dialog.querySelector(".result-phrases")?.hasAttribute("hidden")).toBe(true);
  });

  // Game archive plan, test 57, for a spectator: the same line, whenever they came to watch.
  it("a spectator's result dialog links the game's page once it is archived", () => {
    const { table, watcher } = watchedToTheEnd();
    const { panel } = dialogFor(matchOf(watcher), watcher.game);
    expect(archiveLine()).toBeNull();

    table.archive();
    panel.update(matchOf(watcher), watcher.game);
    const late = table.watcher();
    for (const each of [watcher, late]) {
      dialogFor(matchOf(each), each.game);
      expect(archiveLine()).toEqual({
        words:
          "This game's page (opens in a new tab), to watch it again or share it. It's kept for 30 days.",
        link: [PAGE_LINK, pageOf(table.game.id)],
      });
    }
  });

  it("result: a spectator reads which player wants a rematch", () => {
    const { table, host, watcher } = watchedToTheEnd();
    const { panel } = dialogFor(matchOf(watcher), watcher.game);
    expect(panel.dialog.querySelector(".rematch-line")?.textContent).toBe("");
    host.game.rematch();
    table.settle();
    panel.update(matchOf(watcher), watcher.game);
    expect(panel.dialog.querySelector(".rematch-line")?.textContent).toBe("North wants a rematch.");
  });

  it("result: a spectator's dialog closes as the rematch begins", () => {
    const { table, host, guest, watcher } = watchedToTheEnd();
    const { panel } = dialogFor(matchOf(watcher), watcher.game);
    host.game.rematch();
    guest.game.rematch();
    table.settle();
    panel.update(matchOf(watcher), watcher.game);
    expect(panel.dialog.open).toBe(false);
  });

  it("result: Watch other games opens the arenas and takes watch out of the address", () => {
    history.replaceState(null, "", "/play?watch=k7m2q9xr4t");
    const { watcher } = watchedToTheEnd();
    const { watchOthers } = dialogFor(matchOf(watcher), watcher.game);
    button("Watch other games")?.click();
    expect(watchOthers).toHaveBeenCalledOnce();
    expect(`${location.pathname}${location.search}`).toBe("/play?arenas");
    history.replaceState(null, "", "/");
  });

  it("result: a player's dialog never offers Watch other games", () => {
    const { host } = ended();
    dialogFor(matchOf(host), host.game);
    expect(shownButtons()).toEqual(["Rematch", "New game"]);
  });
});

describe("result dialog: the summary", () => {
  const NO_ATTACK = "Neither side attacked, so there is nothing to sum up.";

  /** The words of the summary table's row with this label: North's cell, then South's. */
  function row(dialog: Element, label: string): string[] {
    const found = [...dialog.querySelectorAll("section.game-summary tr")].find(
      (each) => each.querySelector("th")?.textContent === label,
    );
    if (!found) throw new Error(`no row reads ${label}`);
    return [...found.querySelectorAll("td")].map((cell) => cell.textContent ?? "");
  }

  // Game-summary plan, test 33: "a local `matchAt` game played to a surrender after one Knight
  // attack: the dialog's children end with `.result-actions` and then `section.game-summary`,
  // whose table's "Damage dealt" row reads "17" and "0"; the focus after `showModal` is unchanged
  // (on "Play again" in a browser; in jsdom, nothing in the summary is focusable)." Replays plan:
  // the line about the kept game comes between the two, and is checked with the kept game below.
  it("result: after a game the summary follows the buttons", () => {
    const { match } = matchAt(arena([["knight", 5, 4]], [["knight", 5, 5]]), HITS);
    match.activate({ x: 5, y: 4 });
    match.setMode("attack");
    match.activate({ x: 5, y: 5 });
    match.commit();
    match.surrender();
    expect(match.state.result).toEqual({ kind: "win", winner: "south", by: "surrender" });

    const { panel } = dialogFor(match, null);
    expect(panel.dialog.open).toBe(true);
    const [actions, , summary] = [...panel.dialog.children].slice(-3);
    expect(actions?.matches("p.result-actions")).toBe(true);
    expect(actions?.contains(button("Play again") ?? null)).toBe(true);
    expect(summary?.matches("section.game-summary")).toBe(true);
    expect(isShown(summary)).toBe(true);
    expect(row(panel.dialog, "Damage dealt")).toEqual(["17", "0"]);
    expect(row(panel.dialog, "Units lost")).toEqual(["0", "0"]);

    // The summary takes no focus and no place in the tab order (WCAG 2.4.3).
    const focusable = "a[href], button, input, select, textarea, summary, [tabindex]";
    expect(summary?.querySelectorAll(focusable)).toHaveLength(0);
    expect(summary?.contains(document.activeElement)).toBe(false);
  });

  // Game-summary plan, test 34: "an online game ended with one attack, then a rematch ended by a
  // surrender with none: the second dialog reads "Neither side attacked, so there is nothing to
  // sum up.""
  it("result: a rematch's dialog shows the new game's summary", () => {
    const { table, host, guest } = started();
    stepUp(matchOf(host), "north");
    table.settle();
    strike(matchOf(host), MIDDLE, home("south"));
    table.settle();
    matchOf(guest).surrender();
    table.settle();
    const { panel } = dialogFor(matchOf(host), host.game);
    expect(panel.dialog.open).toBe(true);
    expect(row(panel.dialog, "Attacks made")).toEqual(["1", "0"]);
    expect(shownText(panel.dialog)).not.toContain(NO_ATTACK);

    host.game.rematch();
    table.settle();
    guest.game.rematch();
    table.settle();
    panel.update(matchOf(host), host.game);
    expect(panel.dialog.open).toBe(false);

    matchOf(guest).surrender();
    table.settle();
    panel.update(matchOf(host), host.game);
    expect(panel.dialog.open).toBe(true);
    expect(shownText(panel.dialog)).toContain(NO_ATTACK);
    expect(panel.dialog.querySelector("section.game-summary table")).toBeNull();
  });
});

describe("result dialog: the kept game", () => {
  const SAVED = "Saved in My games.";
  const WATCH = "Watch the replay (opens in a new tab)";
  const NOT_SAVED = "This game couldn't be saved in this browser, so it has no replay.";

  /** A game at one screen that North has surrendered, and its result dialog. */
  function over() {
    const { match } = newMatch(KNIGHT, KNIGHT);
    match.surrender();
    return { match, ...dialogFor(match, null) };
  }

  /** The dialog's line about the kept game. */
  function keptLine(dialog: Element): Element {
    const line = dialog.querySelector("p.result-kept");
    if (!line) throw new Error("the dialog has no p.result-kept");
    return line;
  }

  // Replays plan, test 48: "`panel.kept("abc")`: "Saved in My games." and the link "Watch the
  // replay (opens in a new tab)" to `/games.html#g=abc` with `target="_blank"`, in a
  // `role="status"` paragraph after the actions and before the summary." The address is the clean
  // /games.
  it("result: once the game is kept, the dialog says so and links to its replay in a new tab", () => {
    const { panel } = over();
    expect(panel.dialog.open).toBe(true);
    const line = keptLine(panel.dialog);
    expect(line.getAttribute("role")).toBe("status");
    expect(line.previousElementSibling?.matches("p.result-actions")).toBe(true);
    expect(line.nextElementSibling?.matches("section.game-summary")).toBe(true);
    // Until the game is kept, the line says nothing.
    expect(shownText(line)).toBe("");

    panel.kept("abc");
    expect(shownText(line)).toBe(`${SAVED} ${WATCH}`);
    const links = [...line.querySelectorAll("a")];
    expect(links.map((link) => shownText(link))).toEqual([WATCH]);
    expect(links[0]?.getAttribute("href")).toBe("/games#g=abc");
    expect(links[0]?.getAttribute("target")).toBe("_blank");
    // The dialog's buttons stay as they were: the link takes nobody out of the room.
    expect(button("Play again")).toBeDefined();
  });

  // Review: the apps deny every new window, so a link to a new tab did nothing there.
  it("result: in the apps, the replay link opens in place and says nothing of a new tab", () => {
    const { panel } = over();
    panel.kept("abc", true);
    const line = keptLine(panel.dialog);
    expect(shownText(line)).toBe(`${SAVED} Watch the replay`);
    const link = line.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/games#g=abc");
    expect(link?.hasAttribute("target")).toBe(false);
  });

  // Replays plan, test 49: "`panel.kept(null)`: the exact words."
  it("result: a game that couldn't be kept says so", () => {
    const { panel } = over();
    panel.kept(null);
    const line = keptLine(panel.dialog);
    expect(shownText(line)).toBe(NOT_SAVED);
    expect(line.querySelector("a")).toBeNull();
  });

  // Replays plan, test 50. The panel: "`update` empties it when a new game's dialog opens."
  it("result: the next game's dialog starts with no kept line", () => {
    const { panel } = over();
    panel.kept("abc");
    expect(shownText(panel.dialog)).toContain(SAVED);

    const { match: next } = newMatch(KNIGHT, KNIGHT);
    panel.update(next, null);
    expect(panel.dialog.open).toBe(false);
    next.surrender();
    panel.update(next, null);
    expect(panel.dialog.open).toBe(true);
    expect(shownText(keptLine(panel.dialog))).toBe("");
    expect(keptLine(panel.dialog).querySelector("a")).toBeNull();

    // Drawing the same game's dialog again leaves what it was told alone.
    panel.kept("def");
    panel.update(next, null);
    expect(shownText(keptLine(panel.dialog))).toBe(`${SAVED} ${WATCH}`);
  });

  // Replays plan, `play.ts`'s `keep`: "keeps `keptGame(…, Date.now())` through `keepOnce`, and
  // calls `panel.kept(id)`, or `panel.kept(null)` if anything throws." keep-game does the keeping.
  it("result: a finished game is kept once and gives its id, and a shelf that fails gives null", async () => {
    const { match } = over();
    const how = { mode: "table", level: null, side: null, seed: null, commitment: null } as const;
    const shelf = memoryShelf();
    const id = await keepGame(match, how, Promise.resolve(shelf));
    expect(id).toEqual(expect.any(String));
    expect((await shelf.all()).map((game) => [game.id, game.mode])).toEqual([[id, "table"]]);
    expect(await keepGame(match, how, Promise.reject(new Error("no storage")))).toBeNull();
  });
});

// The ratings plan's tests 53 to 55, each named by its number: the dialog's line about the
// ratings, which comes with the line about the game's page.
describe("result dialog: a rated game", () => {
  const KELTZ_UP = "1500? to 1742?, up 242";
  const MIRA_DOWN = "1540? to 1300?, down 240";

  function ratingElement(): Element | null {
    return document.querySelector(".result-rating");
  }

  /** What the dialog's line about the ratings says, if it is shown. */
  function ratingLine(): string | null {
    const line = ratingElement();
    return isShown(line) ? (line.textContent ?? "").replace(/\s+/g, " ").trim() : null;
  }

  /** A rated game that South, mira, surrendered to keltz, with a spectator who saw it end. */
  function ratedToTheEnd() {
    const seats = ratedGame();
    const watcher = seats.table.watcher();
    matchOf(seats.south).surrender();
    seats.table.settle();
    return { ...seats, watcher };
  }

  // Plan, test 53. The line comes while the dialog is open, so it is a status region that is
  // there, empty, before it is filled (WCAG 4.1.3).
  it("the result dialog shows each player's rating change once the game is archived", () => {
    const { table, north, south, watcher } = ratedToTheEnd();
    const { panel } = dialogFor(matchOf(north), north.game);
    const line = ratingElement();
    expect(line?.tagName).toBe("P");
    expect(line?.getAttribute("role")).toBe("status");
    expect(ratingLine()).toBe("");
    const page = document.querySelector(".result-archive");
    expect(page && line && page.compareDocumentPosition(line)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    table.archive(OUTCOME);
    panel.update(matchOf(north), north.game);
    expect(ratingElement()).toBe(line);
    expect(ratingLine()).toBe(`Your rating: ${KELTZ_UP}. mira: ${MIRA_DOWN}.`);
    // The same words are not written again, so they are not read out again.
    const words = line?.firstChild;
    panel.update(matchOf(north), north.game);
    expect(line?.firstChild).toBe(words);

    dialogFor(matchOf(south), south.game);
    expect(ratingLine()).toBe(`Your rating: ${MIRA_DOWN}. keltz: ${KELTZ_UP}.`);
    dialogFor(matchOf(watcher), watcher.game);
    expect(ratingLine()).toBe(`keltz: ${KELTZ_UP}. mira: ${MIRA_DOWN}.`);
  });

  // Plan, test 54.
  it("the result dialog says why a rated game changed no rating", () => {
    for (const [why, words] of [
      ["unmoved", "Not rated: the game ended before both players had moved."],
      ["deleted", "Not rated: a player's account was deleted during the game."],
    ] as const) {
      const { table, north, watcher } = ratedToTheEnd();
      table.archive({ kind: "unrated", why });
      for (const page of [north, watcher]) {
        dialogFor(matchOf(page), page.game);
        expect(ratingLine(), why).toBe(words);
      }
    }
  });

  // The review: a game written again after a player's account was deleted is read back with that
  // side's change gone, and the line leaves it out.
  it("the result dialog leaves out the change of an account deleted since", () => {
    const { table, north, south } = ratedToTheEnd();
    table.archive({ kind: "rated", changes: { ...CHANGES, south: null } });
    dialogFor(matchOf(north), north.game);
    expect(ratingLine()).toBe(`Your rating: ${KELTZ_UP}.`);
    dialogFor(matchOf(south), south.game);
    expect(ratingLine()).toBe(`keltz: ${KELTZ_UP}.`);
  });

  // Plan, test 55.
  it("a casual game's dialog says nothing of ratings", () => {
    const { table, host, guest } = ended();
    const watcher = table.watcher();
    const { panel } = dialogFor(matchOf(host), host.game);
    table.archive();
    panel.update(matchOf(host), host.game);
    for (const page of [host, guest, watcher]) {
      dialogFor(matchOf(page), page.game);
      expect(archiveLine()).not.toBeNull();
      expect(ratingElement()?.textContent ?? "").toBe("");
      expect(shownText(panel.dialog)).not.toMatch(/rating|rated/i);
    }
  });
});

// The tournaments plan's test 50, named by its number. The plan has play.ts open a
// TournamentClient when a tournament game ends and the dialog take its words from it; the tests
// fix that the panel is given it as `update`'s third argument, beside the game, and that Pause
// asks through it.
describe("result dialog: a tournament game", () => {
  const NEXT =
    "You're 3rd of 14 with 8 points, on a streak. You'll be paired again as soon as an opponent is free.";
  const PAUSED = "Paused. Go back to the tournament to resume.";
  const RUNNING = infoOf({ status: "started", players: 14 });
  const OVER = infoOf({ status: "finished", players: 14, winner: { name: "mira", points: 24 } });

  /**
   * The dialog keltz, North, reads after mira surrendered their tournament game, and the socket of
   * the client opened for it, which has heard nothing yet.
   */
  function finished() {
    const { table, north, south } = tournamentGame();
    matchOf(south).surrender();
    table.settle();
    const link = tournamentLink();
    const client = new TournamentClient({
      id: TOURNAMENT,
      connect: link.connect,
      onPaired: () => undefined,
    });
    link.wire.open();
    const match = matchOf(north);
    const { panel } = dialogFor(match, north.game, client);
    return {
      wire: link.wire,
      room: north.game.room,
      update: () => panel.update(match, north.game, match.seat, null, "figures", true, client),
    };
  }

  // Plan, test 50.
  it("result: a tournament game keeps the player in the tournament", () => {
    const { wire, update } = finished();
    expect(shownText()).toContain("North wins");
    expect(button("Rematch")).toBeUndefined();
    expect(button("New opponent")).toBeUndefined();
    // The line is a status region that is there before it is filled, so that it is read as it
    // comes (WCAG 4.1.3).
    const line = document.querySelector(".result-tournament");
    expect([line?.tagName, line?.getAttribute("role")]).toEqual(["P", "status"]);
    expect(isShown(line)).toBe(true);
    const back = anchor("Back to the tournament");
    expect(isShown(back)).toBe(true);
    expect(back?.getAttribute("href")).toBe(`${location.origin}/t/${TOURNAMENT}`);

    wire.deliver(heard(RUNNING));
    wire.deliver({
      type: "you",
      entry: entryOf({ state: "waiting", rank: 3, points: 8, fire: true }),
    });
    update();
    expect(text(".result-tournament")).toBe(NEXT);

    // Review: Pause goes once pressed, and gives the focus to the way back rather than lose it.
    button("Pause")?.focus();
    button("Pause")?.click();
    expect(wire.sent.at(-1)).toEqual({ type: "pause" });
    wire.deliver({ type: "you", entry: entryOf({ state: "paused", rank: 3, points: 8 }) });
    update();
    expect(text(".result-tournament")).toBe(PAUSED);
    expect(document.activeElement).toBe(back);

    // Review: a pairing comes with a link to open the game at once, as the tournament page has.
    const next = finished();
    next.wire.deliver(heard(RUNNING));
    next.wire.deliver({ type: "paired", room: ROOM, opponent: "tova" });
    next.update();
    expect(text(".result-tournament")).toBe(
      "Paired against tova. Your game opens in 3 seconds. Open it now",
    );
    expect(anchor("Open it now")?.getAttribute("href")).toBe(`/play?room=${ROOM}`);

    // The tournament ended while this game was played, so the game is still the player's room.
    // The plan writes the winner's name once with a capital and once as the player wrote it, so
    // the test takes either.
    const late = finished();
    late.wire.deliver(heard(OVER));
    const unfinished = entryOf({ state: "joined", rank: 3, points: 8, room: late.room });
    late.wire.deliver({ type: "you", entry: unfinished });
    late.update();
    expect(text(".result-tournament")).toMatch(
      /^The tournament ended while you played, so this game doesn't count\. [Mm]ira won with 24 points\.$/,
    );
    expect(button("Pause")).toBeUndefined();

    // Review: a game that counted, its dialog still open as the tournament ends, says only that
    // it is over.
    const counted = finished();
    counted.wire.deliver(heard(OVER));
    counted.wire.deliver({ type: "you", entry: entryOf({ state: "joined", rank: 3, points: 8 }) });
    counted.update();
    expect(text(".result-tournament")).toBe("The tournament is over. mira won with 24 points.");
  });

  // Plan, "Web", panel.ts: the dialog of a game no tournament made shows none of this.
  it("result: a game outside a tournament says nothing of one", () => {
    const { host, table } = started();
    matchOf(host).surrender();
    table.settle();
    dialogFor(matchOf(host), host.game);
    expect(isShown(document.querySelector(".result-tournament"))).toBe(false);
    expect(isShown(anchor("Back to the tournament"))).toBe(false);
    expect(button("Pause")).toBeUndefined();
    expect(button("Rematch")).toBeDefined();
  });
});
