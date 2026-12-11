// @vitest-environment jsdom
//
// The lobby view: the waiting, joining, and notice panels and the connection line, whose markup
// is in play.html. The plan gives it no interface, so the tests fix a small one:
//   createLobby(doc: Document, game: OnlineGame, board: { focus(): void }): { update(): void }
// `update()` shows the game as it is now; the tests call it after every change, so a lobby that
// also listens to the game by itself passes too. `board` is what createBoard returns. The games
// are real, over the stand-in connections of online-helpers.ts, and the document is play.html.
// The tests find things as a reader would: a field by its value and its label, a button by its
// words, a status or alert by its role. Copy uses `navigator.clipboard.writeText`, and Share
// `navigator.share`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBoard } from "../src/board-view";
import { createLobby } from "../src/lobby-view";
import { loadToken } from "../src/seats";
import type { OnlineGame } from "../src/online";
import { encodeTeam } from "../src/team-code";
import type { SavedTeam } from "../src/team-store";
import { TEAM } from "../../protocol/tests/helpers";
import { button, isShown, polyfillDialogs, showPage, shownText } from "./dom-helpers";
import { ROOM, unitOf } from "./helpers";
import { hosted, loneLink, MIDDLE, playerOn, started } from "./online-helpers";

/** play.html with its board in place and the lobby wired to the game, as play.ts would have them. */
function page(game: OnlineGame) {
  const board = createBoard(document, () => undefined);
  document.querySelector("#board .board-scroll")?.append(board.element);
  const lobby = createLobby(document, game, board);
  lobby.update();
  return lobby;
}

function words(element: Element): string {
  return shownText(element);
}

/** What the shown regions with this selector say, one string a region. */
function said(selector: string): string[] {
  return [...document.querySelectorAll(selector)].filter(isShown).map(words);
}

/** What screen readers are told without moving focus (WCAG 4.1.3), politely. */
function politely(): string {
  return said('[role="status"], [aria-live="polite"]').join(" | ");
}

/**
 * Waits for the next frame. Corrected in review: a notice's alert goes in a frame after the notice
 * is shown, so that screen readers read it whole (WCAG 4.1.3), and the tests that read it wait.
 */
function frame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function alerts(): string {
  return said('[role="alert"]').join(" | ");
}

/** The waiting screen's link, or an error if the game is on another screen. */
function linkOf(game: OnlineGame): string {
  const { screen } = game;
  if (screen.kind !== "waiting") throw new Error(`the screen is ${screen.kind}`);
  return screen.link;
}

function linkField(link: string): HTMLInputElement {
  const field = [...document.querySelectorAll("input")].find((input) => input.value === link);
  if (!field) throw new Error("no field holds the invite link");
  return field;
}

/** The control's accessible name: its labels, its aria-label, and what aria-labelledby names. */
function nameOf(control: HTMLInputElement): string {
  const ids = (control.getAttribute("aria-labelledby") ?? "").split(/\s+/);
  const named = ids.map((id) => document.getElementById(id)?.textContent ?? "");
  const labels = [...(control.labels ?? [])].map((label) => label.textContent ?? "");
  return [control.getAttribute("aria-label") ?? "", ...named, ...labels]
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function tabbableCell(): Element {
  const cells = document.querySelectorAll('[role="gridcell"][tabindex="0"]');
  const [cell] = cells;
  if (!cell || cells.length > 1) throw new Error("the board has not one tabbable cell");
  return cell;
}

/** Sets or removes a method of the browser's that jsdom lacks. */
function browserHas(name: "clipboard" | "share", value: unknown): void {
  if (value === undefined) Reflect.deleteProperty(navigator, name);
  else Object.defineProperty(navigator, name, { configurable: true, value });
}

beforeEach(() => {
  showPage("play");
  polyfillDialogs();
});

afterEach(() => {
  browserHas("clipboard", undefined);
  browserHas("share", undefined);
});

describe("lobby-view: waiting for the opponent", () => {
  // Tests (row 2), lobby-view: "The waiting panel's link field is labelled and read-only."
  // What the user sees: "Start shows "Waiting for your opponent", the link in a field, Copy and
  // Share buttons, and "Standard turns"."
  it("lobby-view: the waiting panel's link field is labelled and read-only, beside the turn time", () => {
    const { host } = hosted();
    page(host.game);
    const field = linkField(linkOf(host.game));
    expect(isShown(field)).toBe(true);
    expect(field.readOnly).toBe(true);
    expect(nameOf(field)).not.toBe("");
    expect(shownText()).toContain("Waiting for your opponent");
    expect(shownText()).toContain("Standard turns");
    expect(button("Copy")).toBeDefined();
  });

  // Decision, Long turns: "The invite shows which."
  it("lobby-view: the waiting panel of a Long turns room says Long turns", () => {
    const { host } = hosted({ turnTime: "long" });
    page(host.game);
    expect(shownText()).toContain("Long turns");
    expect(shownText()).not.toContain("Standard turns");
  });

  // Tests (row 2), lobby-view: "Copy announces "Link copied" in a status region."
  it('lobby-view: Copy copies the link and announces "Link copied" in a status region', async () => {
    const writeText = vi.fn(async (text: string) => void text);
    browserHas("clipboard", { writeText });
    const { host } = hosted();
    page(host.game);
    expect(politely()).not.toContain("Link copied");

    button("Copy")?.click();
    await vi.waitFor(() => expect(politely()).toContain("Link copied"));
    expect(writeText).toHaveBeenCalledWith(linkOf(host.game));
    expect(alerts()).not.toContain("Link copied");
  });

  // Decision, Accessibility: "with Copy (announcing "Link copied") and, where the browser has
  // it, Share."
  it("lobby-view: Share is offered where the browser can share, and shares the link", () => {
    const share = vi.fn(async (data: ShareData) => void data);
    browserHas("share", share);
    const { host } = hosted();
    page(host.game);
    button("Share")?.click();
    expect(share).toHaveBeenCalledOnce();
    expect(share.mock.calls[0]?.[0]).toMatchObject({ url: linkOf(host.game) });
  });

  it("lobby-view: Share is not offered where the browser cannot share", () => {
    const { host } = hosted();
    page(host.game);
    expect(button("Copy")).toBeDefined();
    expect(button("Share")).toBeUndefined();
  });
});

describe("lobby-view: the connection line", () => {
  // Tests (row 2), lobby-view: "The connection line is a `role="status"` with words." Decision,
  // Accessibility: "one connection line, `role="status"` (polite), in words ("Connected",
  // "Reconnecting, try 3", "Offline: waiting for the network")".
  it("lobby-view: the connection line is one role=status that says the connection in words", () => {
    const { host } = hosted();
    const lobby = page(host.game);
    const lines = () =>
      [...document.querySelectorAll('[role="status"]')]
        .filter(isShown)
        .filter((each) => /^(Connected|Reconnecting|Offline)/.test(words(each)));
    const [line] = lines();
    if (!line) throw new Error("no status says Connected");
    expect(lines()).toEqual([line]);
    expect(words(line)).toBe("Connected");
    expect(line.getAttribute("aria-live") ?? "polite").toBe("polite");

    // The same element changes its words, so a screen reader reads the change.
    host.wire.status("reconnecting", 3);
    lobby.update();
    expect(words(line)).toBe("Reconnecting, try 3");
    host.wire.status("offline", 3);
    lobby.update();
    expect(words(line)).toBe("Offline: waiting for the network");
    host.wire.status("open");
    lobby.update();
    expect(words(line)).toBe("Connected");
    expect(lines()).toEqual([line]);
  });

  // Decision, dropped connection: "the opponent sees "South lost connection. Their turn timer
  // keeps running."" When it fails: "North lost connection. Their turn timer keeps running."
  it.each(["north", "south"] as const)(
    "lobby-view: when %s drops, the other player is told, and that the turn timer keeps running",
    (side) => {
      const { table, host, guest } = started();
      const [away, here] = side === "north" ? [host, guest] : [guest, host];
      const lobby = page(here.game);
      const told = `${side === "north" ? "North" : "South"} lost connection. Their turn timer keeps running.`;
      expect(shownText()).not.toContain("lost connection");

      away.wire.drop();
      lobby.update();
      expect(shownText()).toContain(told);

      away.wire.open();
      table.settle();
      lobby.update();
      expect(shownText()).not.toContain("lost connection");
    },
  );
});

describe("lobby-view: the game starts", () => {
  // Tests (row 2), lobby-view: "When the game starts, focus is on the board's tabbable cell."
  // Decision, Accessibility: WCAG 2.4.3, "focus is not lost when the waiting panel is removed".
  it("lobby-view: when the opponent joins, the host's focus moves from the waiting panel to the board's tabbable cell", () => {
    const { table, host } = hosted();
    const lobby = page(host.game);
    const copy = button("Copy");
    copy?.focus();
    expect(document.activeElement).toBe(copy);

    const guest = table.player({ host: false });
    guest.wire.open();
    table.settle();
    guest.game.join();
    table.settle();
    lobby.update();
    expect(document.activeElement).toBe(tabbableCell());
  });

  // What the user sees: the friend "sees "Join this game: Standard turns", their team choice, and
  // Join. On Join both screens show the board".
  it("lobby-view: a guest sees the turn time and Join, and on Join their focus is on the board's tabbable cell", () => {
    const { table } = hosted({ turnTime: "long" });
    const guest = table.player({ host: false });
    const lobby = page(guest.game);
    guest.wire.open();
    table.settle();
    lobby.update();
    expect(shownText()).toContain("Join this game: Long turns");

    const join = button("Join");
    join?.focus();
    expect(document.activeElement).toBe(join);
    join?.click();
    expect(guest.wire.sent.at(-1)).toMatchObject({ type: "join" });
    table.settle();
    lobby.update();
    expect(guest.game.screen).toEqual({ kind: "playing" });
    expect(document.activeElement).toBe(tabbableCell());
  });

  // Decision, Accessibility: "the announcer says "Your opponent joined. You are North. South
  // moves first."" What the user sees: "On Join both screens show the board; the announcer says
  // "Your opponent joined. You are South. North moves first.""
  it.each([
    ["the host", "south", "Your opponent joined. You are North. South moves first."],
    ["the guest", "north", "Your opponent joined. You are South. North moves first."],
  ] as const)(
    "lobby-view: when the game starts, %s is told who they are and who moves first",
    (who, first, told) => {
      const { table, host } = hosted({ first });
      const guest = table.player({ host: false });
      guest.wire.open();
      table.settle();
      const lobby = page(who === "the host" ? host.game : guest.game);
      expect(politely()).not.toContain("Your opponent joined");

      guest.game.join();
      table.settle();
      lobby.update();
      expect(politely()).toContain(told);
    },
  );
});

describe("lobby-view: the notices", () => {
  // When it fails: "A link for a room that expired or never existed: "This game link has
  // expired. Start a new game."" Decision, Accessibility: "expiry and out-of-date notices are
  // `role="alert"`".
  it("lobby-view: an expired room's notice is an alert", async () => {
    const link = loneLink();
    const visitor = playerOn(link, { host: false });
    const lobby = page(visitor.game);
    link.wire.open();
    expect(alerts()).toBe("");

    link.wire.deliver({ type: "refused", reason: "no-room" });
    lobby.update();
    await frame();
    expect(alerts()).toContain("This game link has expired. Start a new game.");
  });

  // When it fails: "A page left open across a deploy: "Spirecrown was updated during your game.
  // Reload to carry on." with a Reload button."
  it("lobby-view: the out-of-date notice is an alert with a Reload button", async () => {
    const { table, guest } = started();
    const lobby = page(guest.game);
    expect(button("Reload")).toBeUndefined();

    // A state no replay of this page's reaches: the page's rules are not the server's.
    const theirs = structuredClone(table.game.state);
    unitOf(theirs, "s1").hp -= 1;
    const command = { type: "move", unit: "n1", to: MIDDLE } as const;
    guest.wire.deliver({
      type: "played",
      entry: { by: "north", command, rolls: [] },
      state: theirs,
      timeLeftMs: 290_000,
    });
    lobby.update();
    expect(guest.game.screen).toEqual({ kind: "outdated" });
    await frame();
    expect(alerts()).toContain("Spirecrown was updated during your game. Reload to carry on.");
    expect(button("Reload")).toBeDefined();
  });

  // When it fails: "A full room: "This game already has two players.""
  it("lobby-view: a third visitor is told the game already has two players", async () => {
    const { table } = started();
    const third = table.player({ host: false });
    const lobby = page(third.game);
    third.wire.open();
    table.settle();
    lobby.update();
    await frame();
    expect(shownText()).toContain("This game already has two players.");
  });
});

describe("lobby-view: what the build decided where the plan left a gap", () => {
  // The plan has the friend see "their team choice" on the join screen.
  it("lobby-view: the join panel offers the saved teams under Your team, and Join sends the one chosen", () => {
    const mine: SavedTeam = { id: "t1", name: "Wall", code: encodeTeam(TEAM) };
    const { table } = hosted();
    const guest = table.player({ host: false });
    const board = createBoard(document, () => undefined);
    document.querySelector("#board .board-scroll")?.append(board.element);
    const lobby = createLobby(document, guest.game, board, { offered: [mine], chosen: "t1" });
    guest.wire.open();
    table.settle();
    lobby.update();

    const select = document.querySelector<HTMLSelectElement>("#lobby select");
    if (!select) throw new Error("the join panel has no team choice");
    expect(isShown(select)).toBe(true);
    expect([...(select.labels ?? [])].map(words)).toEqual(["Your team"]);
    expect([...select.options].map(words)).toEqual(["Default team (rule 2.7)", "Wall"]);
    expect(select.value).toBe("t1");

    button("Join")?.click();
    // Corrected in review: the join carries the seat token the player drew and kept.
    expect(guest.wire.sent.at(-1)).toEqual({
      type: "join",
      team: TEAM,
      token: loadToken(guest.storage, ROOM),
    });
  });

  // Close code 4000: the seat was taken by a newer connection, as in another tab.
  it("lobby-view: when another tab takes the seat, an alert says so, with Reload to take it back here", async () => {
    const { host } = started();
    const lobby = page(host.game);
    expect(alerts()).toBe("");
    host.wire.status("replaced");
    lobby.update();
    await frame();
    expect(alerts()).toContain("This game is open in another tab or window");
    expect(alerts()).toContain("Reload to play here instead.");
    expect(button("Reload")).toBeDefined();
  });

  // A reload mid-game is no new game: the player is told they are back, with their side.
  it("lobby-view: a reload mid-game says the player is back, not that the opponent joined", () => {
    const { table, guest } = started();
    const again = table.player({ host: false, storage: guest.storage });
    const lobby = page(again.game);
    again.wire.open();
    table.settle();
    lobby.update();
    expect(politely()).toContain("Back in the game. You are South. North to move (your opponent).");
    expect(politely()).not.toContain("Your opponent joined");
    expect(document.activeElement).toBe(tabbableCell());
  });

  it("lobby-view: once seated, the player is shown their side", () => {
    const { host, guest } = started();
    page(guest.game);
    expect(shownText()).toContain("You are South");
    expect(shownText()).not.toContain("You are North");
    expect(host.game.side).toBe("north");
  });
});

// The reviews of the build, and the accessibility check (WCAG 2.2 AA).
describe("lobby-view: what the reviews found", () => {
  // WCAG 4.1.3 and 2.4.3: the alert went in as its notice was shown, and focus moved in the same
  // task, so the alert could be cut short.
  it("lobby-view: a notice's alert goes in a frame after the notice is shown, and focus moves to Reload after it", async () => {
    const { host } = started();
    const lobby = page(host.game);
    host.wire.status("replaced");
    lobby.update();
    expect(isShown(document.querySelector("#lobby") ?? document.body)).toBe(true);
    expect(alerts()).toBe("");
    expect(document.activeElement).not.toBe(button("Reload"));
    await frame();
    expect(alerts()).toContain("This game is open in another tab or window");
    expect(document.activeElement).toBe(button("Reload"));
  });

  // WCAG 4.1.3: the status lines were written again with the same words on every render.
  it("lobby-view: a status line keeps its text when the words are the same", () => {
    const { host } = started();
    const lobby = page(host.game);
    const lines = ["#seat", "#connection", "#opponent"].map((id) => document.querySelector(id));
    const before = lines.map((line) => line?.firstChild);
    lobby.update();
    lobby.update();
    expect(lines.map((line) => line?.firstChild)).toEqual(before);
  });

  it("lobby-view: the last room's \"Link copied\" is gone from the next room's lobby", () => {
    const { host } = hosted();
    const first = page(host.game);
    const copied = document.querySelector(".copied");
    if (copied) copied.textContent = "Link copied";
    first.leave();
    const { host: next } = hosted();
    page(next.game);
    expect(politely()).not.toContain("Link copied");
  });

  it("lobby-view: Join pressed while offline says it will go once connected, and Join can't send it twice", () => {
    const { table } = hosted();
    const guest = table.player({ host: false });
    const lobby = page(guest.game);
    guest.wire.open();
    table.settle();
    lobby.update();
    guest.wire.drop();
    button("Join")?.click();
    button("Join")?.click();
    lobby.update();
    expect(politely()).toContain("Not connected. You will join once the connection is back.");
    expect(button("Join")?.getAttribute("aria-disabled")).toBe("true");
    guest.wire.open();
    table.settle();
    lobby.update();
    expect(guest.game.screen.kind).toBe("playing");
    expect(guest.wire.sent.filter((message) => message.type === "join")).toHaveLength(1);
  });

  it("lobby-view: a join refused for its team says why in an alert, and Join can be pressed again", async () => {
    const { table } = hosted();
    const guest = table.player({ host: false });
    const lobby = page(guest.game);
    guest.wire.open();
    table.settle();
    guest.game.join([]);
    table.settle();
    lobby.update();
    await frame();
    expect(alerts()).toMatch(
      /^Your team breaks rules? .*, so the server refused it\. Choose another\.$/,
    );
    expect(button("Join")?.getAttribute("aria-disabled")).toBe("false");
  });
});

// The app-release plan: in the desktop app a reload shows the same old pages, so the out-of-date
// notice says to quit and reopen the app, and offers no Reload.
describe("lobby-view: out of date, on the site and in the app", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lobby-view: the outdated notice offers Reload on the site", async () => {
    vi.stubGlobal("location", new URL("https://spirecrown.com/play.html"));
    const { host } = started();
    const lobby = page(host.game);
    host.wire.status("outdated");
    lobby.update();
    await frame();
    expect(alerts()).toBe("Spirecrown was updated during your game. Reload to carry on.");
    expect(isShown(button("Reload"))).toBe(true);
    expect(document.activeElement).toBe(button("Reload"));
    // The connection line, hidden under the notice, says so too.
    expect(document.querySelector("#connection")?.textContent).toBe("Disconnected");
  });

  it("lobby-view: the outdated notice in the app says to reopen, with no Reload", async () => {
    vi.stubGlobal("location", new URL("tauri://localhost/play.html"));
    const { host } = started();
    const lobby = page(host.game);
    host.wire.status("outdated");
    lobby.update();
    await frame();
    expect(alerts()).toBe(
      "This copy of Spirecrown is too old to play this game online. Quit Spirecrown and open it again to install the update.",
    );
    expect(isShown(document.querySelector(".reload"))).toBe(false);
    // As for a full room: the focus goes to the notice's way on, Start a new game.
    const onward = document.activeElement;
    expect(onward?.closest(".notice-actions")).not.toBeNull();
    expect(onward?.textContent).toBe("Start a new game");
  });
});
