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
import { COMPUTER_TEAMS } from "@spirecrown/engine";
import { SITE } from "@spirecrown/protocol/downloads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBoard } from "../src/board-view";
import { createLobby } from "../src/lobby-view";
import { loadToken } from "../src/seats";
import { NOT_SENT } from "../src/online";
import type { OnlineGame } from "../src/online";
import type { NotificationState, Phone } from "../src/phone";
import { offeredTeams } from "../src/setup";
import { encodeTeam } from "../src/team-code";
import type { SavedTeam } from "../src/team-store";
import { TEAM } from "../../protocol/tests/helpers";
import {
  anchor,
  browserHas,
  button,
  frame,
  isShown,
  polyfillDialogs,
  showPage,
  shownText,
} from "./dom-helpers";
import { fakeStorage, ROOM, sorted, TOURNAMENT, unitOf } from "./helpers";
import {
  arrive,
  dailyHosted,
  dailyStarted,
  hosted,
  KELTZ,
  loneLink,
  matchOf,
  MIDDLE,
  MIRA,
  openTable,
  playerOn,
  ratedGame,
  started,
  WEEKLY_ARENA,
} from "./online-helpers";

/**
 * play.html with its board in place and the lobby wired to the game, as play.ts would have them;
 * a notice's button reloads through `reloadLatest` when one is given.
 */
function page(game: OnlineGame, reloadLatest?: () => Promise<void>) {
  const board = createBoard(document, () => undefined);
  document.querySelector("#board .board-scroll")?.append(board.element);
  const lobby = createLobby(document, game, board, undefined, undefined, undefined, reloadLatest);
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

    const guest = table.player({ role: "guest" });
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
    const guest = table.player({ role: "guest" });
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
      const guest = table.player({ role: "guest" });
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

// Arenas plan: "When the player is paired, focus moves to the room's heading, "Opponent found:
// Standard turns"", and the game begins as an invite game does.
describe("lobby-view: a room the lobby made", () => {
  it("lobby-view: a paired player's arriving screen is headed Opponent found, focused, with the line about a minute", () => {
    const table = openTable();
    const paired = table.player({ role: "paired" });
    const lobby = page(paired.game);
    paired.wire.open();
    table.settle();
    lobby.update();
    const heading = document.querySelector("#lobby-heading");
    expect(heading?.textContent).toBe("Opponent found: Standard turns");
    expect(document.activeElement).toBe(heading);
    expect(shownText()).toContain(
      "Waiting for them to arrive. The game starts when you are both in; if they aren't within a minute, you go back to the arenas.",
    );
    expect(shownText()).not.toContain("Send this link");
  });

  it("lobby-view: a paired game says the opponent joined as it begins, from arriving or straight from connecting", () => {
    const table = openTable();
    const north = table.player({ role: "paired" });
    const first = page(north.game);
    north.wire.open();
    table.settle();
    first.update();
    expect(north.game.screen.kind).toBe("arriving");
    const south = table.player({ role: "paired" });
    south.wire.open();
    table.settle();
    first.update();
    expect(politely()).toContain("Your opponent joined. You are North. North moves first.");
    first.leave();

    const later = openTable({ first: "south" });
    const early = later.player({ role: "paired" });
    early.wire.open();
    later.settle();
    const arriving = later.player({ role: "paired" });
    const second = page(arriving.game);
    arriving.wire.open();
    later.settle();
    second.update();
    expect(arriving.game.screen.kind).toBe("playing");
    expect(politely()).toContain("Your opponent joined. You are South. South moves first.");
    expect(politely()).not.toContain("Back in the game");
  });
});

describe("lobby-view: the notices", () => {
  // When it fails: "A link for a room that expired or never existed: "This game link has
  // expired. Start a new game."" Decision, Accessibility: "expiry and out-of-date notices are
  // `role="alert"`".
  it("lobby-view: an expired room's notice is an alert", async () => {
    const link = loneLink();
    const visitor = playerOn(link, { role: "guest" });
    const lobby = page(visitor.game);
    link.wire.open();
    expect(alerts()).toBe("");

    link.wire.deliver({ type: "refused", reason: "no-room" });
    lobby.update();
    await frame();
    expect(alerts()).toContain("This game link has expired. Start a new game.");
  });

  // When it fails: "A page left open across a deploy: "Spirecrown was updated during your game.
  // Reload to carry on." with a Reload button." Corrected by the offline plan, decision 13: the
  // notice says Update, and its button is Update, which reloads onto the new version.
  it("lobby-view: the out-of-date notice is an alert with an Update button that reloads onto the new version", async () => {
    const { table, guest } = started();
    const reloadLatest = vi.fn(async () => undefined);
    const lobby = page(guest.game, reloadLatest);
    expect(button("Update")).toBeUndefined();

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
    expect(alerts()).toContain("Spirecrown was updated during your game. Update to carry on.");
    expect(button("Reload")).toBeUndefined();
    button("Update")?.click();
    expect(reloadLatest).toHaveBeenCalledOnce();
  });

  // When it fails: "A full room: "This game already has two players.""
  it("lobby-view: a third visitor is told the game already has two players", async () => {
    const { table } = started();
    const third = table.player({ role: "guest" });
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
    const guest = table.player({ role: "guest" });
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

  // Plan (computer-teams), test 34: every team select lists the prepared teams, the join's too.
  it("lobby-view: the join select offers the prepared teams, and joining with one joins with its formation", () => {
    const { table } = hosted();
    const guest = table.player({ role: "guest" });
    const board = createBoard(document, () => undefined);
    document.querySelector("#board .board-scroll")?.append(board.element);
    const offered = offeredTeams([], null);
    const lobby = createLobby(document, guest.game, board, { offered, chosen: "default" });
    guest.wire.open();
    table.settle();
    lobby.update();

    const group = document.querySelector('#join-team optgroup[label="Prepared teams"]');
    expect(group?.querySelectorAll("option")).toHaveLength(12);
    const select = document.querySelector<HTMLSelectElement>("#join-team");
    if (!select) throw new Error("the join panel has no team choice");
    select.value = "prepared:granite-shell";
    const join = vi.spyOn(guest.game, "join");
    button("Join")?.click();
    const formation = COMPUTER_TEAMS.find((team) => team.id === "granite-shell")?.formation ?? [];
    expect(sorted(join.mock.calls[0]?.[0] ?? [])).toEqual(sorted(formation));
  });

  // Close code 4000: the seat was taken by a newer connection, as in another tab, or, since a
  // daily seat is its account's, on another device (daily games plan, online.ts).
  it("lobby-view: when another tab takes the seat, an alert says so, with Reload to take it back here", async () => {
    const { host } = started();
    const reloadLatest = vi.fn(async () => undefined);
    const lobby = page(host.game, reloadLatest);
    expect(alerts()).toBe("");
    host.wire.status("replaced");
    lobby.update();
    await frame();
    expect(alerts()).toContain("This game is open in another tab, window, or device");
    expect(alerts()).toContain("Reload to play here instead.");
    // Offline plan, decision 13: Reload, too, reloads onto a new version if one waits.
    button("Reload")?.click();
    expect(reloadLatest).toHaveBeenCalledOnce();
  });

  // A reload mid-game is no new game: the player is told they are back, with their side.
  it("lobby-view: a reload mid-game says the player is back, not that the opponent joined", () => {
    const { table, guest } = started();
    const again = table.player({ role: "guest", storage: guest.storage });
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
    expect(alerts()).toContain("This game is open in another tab, window, or device");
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
    const guest = table.player({ role: "guest" });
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
    const guest = table.player({ role: "guest" });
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

  it("lobby-view: the outdated notice offers Update on the site", async () => {
    vi.stubGlobal("location", new URL("https://spirecrown.com/play.html"));
    const { host } = started();
    const lobby = page(host.game);
    host.wire.status("outdated");
    lobby.update();
    await frame();
    expect(alerts()).toBe("Spirecrown was updated during your game. Update to carry on.");
    expect(isShown(button("Update"))).toBe(true);
    expect(document.activeElement).toBe(button("Update"));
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

describe("lobby-view: in the phone apps", () => {
  const TARGET = { service: "fcm", token: "abc:DEF_1-2" } as const;
  const ON = "On. Spirecrown will notify you on your turn while it's in the background.";
  const OFF = "Off. You won't get notifications on your turn.";
  const DENIED = "Notifications for Spirecrown are off in your phone's settings.";
  const FAILED = "Notifications couldn't be turned on. Check your connection and try again.";

  /** An Android phone whose system is in `state`, answers a request with `answer`. */
  function fakePhone(state: NotificationState, answer: NotificationState = "granted") {
    return {
      sender: "fcm" as const,
      notificationState: vi.fn(async () => state),
      requestNotifications: vi.fn(async () => answer),
      notificationTarget: vi.fn(async () => TARGET),
      openSettings: vi.fn(async () => undefined),
      keepAwake: vi.fn(async () => undefined),
      share: vi.fn(async () => undefined),
    } satisfies Phone;
  }

  /** A started game in a phone app whose server sends to `push`, with its switch. */
  async function phoneGame(device: Phone | null, push: ("apns" | "fcm")[] = ["fcm"]) {
    const { table, host } = started({ push });
    const storage = fakeStorage();
    const board = createBoard(document, () => undefined);
    document.querySelector("#board .board-scroll")?.append(board.element);
    const lobby = createLobby(document, host.game, board, undefined, device, storage);
    lobby.update();
    // The phone's state comes back after the lobby is made.
    await Promise.resolve();
    lobby.update();
    const block = document.querySelector<HTMLElement>(".notify");
    const toggle = block?.querySelector<HTMLButtonElement>(".notify-toggle");
    if (!block || !toggle) throw new Error("play.html has no turn switch");
    const status = () => words(block.querySelector('[role="status"]') ?? block);
    const pushed = () => host.wire.sent.filter((message) => message.type === "push");
    return { table, host, lobby, storage, block, toggle, status, pushed };
  }

  it("lobby-view: the turn switch shows only in a phone app whose server sends to it", async () => {
    expect((await phoneGame(null)).block.hidden).toBe(true);
    showPage("play");
    expect((await phoneGame(fakePhone("granted"), ["apns"])).block.hidden).toBe(true);
    showPage("play");
    expect((await phoneGame(fakePhone("unavailable"))).block.hidden).toBe(true);
    showPage("play");
    const { block, toggle, lobby } = await phoneGame(fakePhone("prompt"));
    expect(block.hidden).toBe(false);
    expect(isShown(toggle)).toBe(true);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    lobby.leave();
    expect(block.hidden).toBe(true);
  });

  it("lobby-view: turning it on asks, then gives the room the target", async () => {
    const device = fakePhone("prompt", "granted");
    const { toggle, status, storage, pushed, table } = await phoneGame(device);
    toggle.click();
    await vi.waitFor(() => expect(toggle.getAttribute("aria-pressed")).toBe("true"));
    expect(device.requestNotifications).toHaveBeenCalledOnce();
    expect(device.notificationTarget).toHaveBeenCalledOnce();
    expect(device.requestNotifications.mock.invocationCallOrder[0]).toBeLessThan(
      device.notificationTarget.mock.invocationCallOrder[0] ?? 0,
    );
    expect(pushed()).toEqual([{ type: "push", target: TARGET }]);
    table.settle();
    expect(table.room.record.seats.north?.push).toEqual(TARGET);
    expect(status()).toBe(ON);
    expect(storage.getItem("spirecrown.turn-notifications")).toBe("on");
  });

  it("lobby-view: a refusal offers the phone's settings", async () => {
    for (const device of [fakePhone("prompt", "denied"), fakePhone("denied")]) {
      showPage("play");
      const { toggle, status, pushed, storage } = await phoneGame(device);
      toggle.click();
      await vi.waitFor(() => expect(status()).toBe(DENIED));
      expect(toggle.getAttribute("aria-pressed")).toBe("false");
      expect(pushed()).toEqual([]);
      expect(storage.getItem("spirecrown.turn-notifications")).toBeNull();
      const settings = button("Open Settings");
      expect(isShown(settings)).toBe(true);
      settings?.click();
      expect(device.openSettings).toHaveBeenCalledOnce();
    }
    // Asked before and refused, the system is not asked again.
    expect(fakePhone("denied").requestNotifications).not.toHaveBeenCalled();
  });

  it("lobby-view: a failed token says to try again", async () => {
    const device = fakePhone("granted");
    device.notificationTarget.mockRejectedValueOnce(new Error("SERVICE_NOT_AVAILABLE"));
    const { toggle, status, pushed } = await phoneGame(device);
    toggle.click();
    await vi.waitFor(() => expect(status()).toBe(FAILED));
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(isShown(button("Open Settings"))).toBe(false);
    expect(pushed()).toEqual([]);

    // A second press tries again; a press while one is under way does nothing more.
    toggle.click();
    toggle.click();
    await vi.waitFor(() => expect(status()).toBe(ON));
    expect(device.notificationTarget).toHaveBeenCalledTimes(2);
  });

  it("lobby-view: turning it off sends null and forgets", async () => {
    const { toggle, status, storage, pushed } = await phoneGame(fakePhone("granted"));
    toggle.click();
    await vi.waitFor(() => expect(status()).toBe(ON));
    toggle.click();
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(status()).toBe(OFF);
    expect(pushed().at(-1)).toEqual({ type: "push", target: null });
    expect(storage.getItem("spirecrown.turn-notifications")).toBeNull();
  });

  it("lobby-view: a stored yes applies in the next game without asking", async () => {
    const device = fakePhone("granted");
    const { table, host } = started({ push: ["fcm"] });
    const storage = fakeStorage();
    storage.setItem("spirecrown.turn-notifications", "on");
    const board = createBoard(document, () => undefined);
    const lobby = createLobby(document, host.game, board, undefined, device, storage);
    await vi.waitFor(() => {
      lobby.update();
      expect(button("Notify me on my turn")?.getAttribute("aria-pressed")).toBe("true");
    });
    expect(device.requestNotifications).not.toHaveBeenCalled();
    expect(host.wire.sent.at(-1)).toEqual({ type: "push", target: TARGET });
    expect(document.querySelector(".notify-status")?.textContent).toBe("");
    table.settle();
    expect(table.room.record.seats.north?.push).toEqual(TARGET);
  });

  it("lobby-view: a phone that can't say its state offers no switch", async () => {
    const device = fakePhone("granted");
    device.notificationState.mockRejectedValueOnce(new Error("no plugin"));
    expect((await phoneGame(device)).block.hidden).toBe(true);
  });

  it("lobby-view: Share uses the phone's share sheet in the phone apps", () => {
    const device = { ...fakePhone("granted"), sender: "apns" as const };
    const { host } = hosted();
    createLobby(
      document,
      host.game,
      createBoard(document, () => undefined),
      undefined,
      device,
    ).update();
    const share = button("Share");
    expect(isShown(share)).toBe(true);
    share?.click();
    expect(device.share).toHaveBeenCalledWith({
      title: "Spirecrown",
      text: "Play Spirecrown with me.",
      url: linkOf(host.game),
    });
  });

  it("lobby-view: coming back from the background reads Reconnecting", () => {
    const { host } = started();
    const lobby = page(host.game);
    host.wire.status("reconnecting", 0);
    lobby.update();
    expect(document.querySelector("#connection")?.textContent).toBe("Reconnecting…");
  });

  it.each([
    ["ios", "Update Spirecrown in the App Store, then open it again."],
    ["android", "Update Spirecrown in Google Play, then open it again."],
  ] as const)(
    "lobby-view: the outdated notice in the %s app names its store",
    async (_os, advice) => {
      vi.stubGlobal(
        "location",
        new URL(_os === "ios" ? "tauri://localhost/" : "http://tauri.localhost/"),
      );
      vi.stubGlobal("navigator", {
        userAgent: _os === "ios" ? "iPhone" : "Linux; Android 16; wv",
        maxTouchPoints: 5,
      });
      try {
        const { host } = started();
        const lobby = page(host.game);
        host.wire.status("outdated");
        lobby.update();
        await frame();
        expect(alerts()).toBe(
          `This copy of Spirecrown is too old to play this game online. ${advice}`,
        );
        expect(isShown(document.querySelector(".reload"))).toBe(false);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
});

// Spectate plan, web/src/lobby-view.ts: the bar, the lobby, and the notices for a spectator, and
// what players see of them.
describe("lobby-view: spectators", () => {
  /** A spectator's page, its lobby drawn once the room has answered. */
  function watching(table: ReturnType<typeof openTable>) {
    const watcher = table.player({ role: "watcher", team: [] });
    const lobby = page(watcher.game);
    watcher.wire.open();
    table.settle();
    lobby.update();
    return { watcher, lobby };
  }

  function text(selector: string): string {
    return document.querySelector(selector)?.textContent ?? "";
  }

  /** A link in the notice's actions, by its words, if it shows. */
  function shownLink(words: string): HTMLAnchorElement | undefined {
    return [...document.querySelectorAll<HTMLAnchorElement>("#lobby a")].find(
      (each) => isShown(each) && each.textContent === words,
    );
  }

  it("lobby: a spectator's bar says You are watching, and the number of spectators", () => {
    const { table } = started();
    const { lobby } = watching(table);
    expect(text("#seat")).toBe("You are watching");
    expect(text("#watchers")).toBe("1 spectator");
    expect(isShown(document.querySelector(".delay") ?? document.body)).toBe(false);
    table.watcher();
    lobby.update();
    expect(text("#watchers")).toBe("2 spectators");
  });

  // Spectate plan: the flip is an APG toggle button, shown to spectators only.
  it("lobby: a spectator's bar has Flip board, pressed once the board is flipped; a player's has none", () => {
    const { table, host } = started();
    const { watcher, lobby } = watching(table);
    const flip = document.querySelector<HTMLButtonElement>("#online .flip");
    expect(flip && isShown(flip)).toBe(true);
    expect(flip?.getAttribute("aria-pressed")).toBe("false");
    matchOf(watcher).flip();
    lobby.update();
    expect(flip?.getAttribute("aria-pressed")).toBe("true");
    page(host.game);
    expect(flip && isShown(flip)).toBe(false);
  });

  it("lobby: a player's bar shows the number of spectators, and nothing at none", () => {
    const { table, host } = started();
    const lobby = page(host.game);
    expect(text("#watchers")).toBe("");
    table.watcher();
    lobby.update();
    expect(text("#watchers")).toBe("1 spectator");
    expect(document.querySelector("#watchers")?.getAttribute("role")).toBeNull();
  });

  it("lobby: a spectator before the game reads This game hasn't begun, and its panel", () => {
    const { table } = hosted();
    watching(table);
    const heading = document.querySelector("#lobby-heading");
    expect(heading?.textContent).toBe("This game hasn't begun");
    expect(document.activeElement).toBe(heading);
    const waiting = document.querySelector(".lobby-watch-waiting");
    expect(waiting && isShown(waiting)).toBe(true);
    expect(shownText()).toContain("It shows here as soon as both players are in.");
    expect(shownText()).not.toContain("Join");
  });

  it("lobby: when the game begins a spectator hears You are watching. North moves first. and focus goes to the board", () => {
    const { table } = hosted();
    const { lobby } = watching(table);
    const guest = table.player({ role: "guest" });
    guest.wire.open();
    table.settle();
    guest.game.join();
    table.settle();
    lobby.update();
    expect(politely()).toContain("You are watching. North moves first.");
    expect(document.activeElement).toBe(tabbableCell());
  });

  it("lobby: a spectator arriving mid-game hears You are watching and whose move it is", () => {
    const { table, host } = started();
    matchOf(host).endTurn();
    table.settle();
    watching(table);
    expect(politely()).toContain("You are watching. South to move.");
    expect(politely()).not.toContain("moves first");
    expect(document.activeElement).toBe(tabbableCell());
  });

  it("lobby: a spectator hears Rematch as the next game begins", () => {
    const { table, host, guest } = started();
    const { lobby } = watching(table);
    matchOf(guest).surrender();
    table.settle();
    lobby.update();
    host.game.rematch();
    guest.game.rematch();
    table.settle();
    lobby.update();
    expect(politely()).toContain("Rematch. North moves first.");
  });

  it("lobby: a spectator is told each side that lost connection", () => {
    const { table, host, guest } = started();
    const { lobby } = watching(table);
    expect(text("#opponent")).toBe("");
    guest.wire.drop();
    lobby.update();
    expect(text("#opponent")).toBe("South lost connection. The turn timer keeps running.");
    host.wire.drop();
    lobby.update();
    expect(text("#opponent")).toBe(
      "North lost connection. South lost connection. The turn timer keeps running.",
    );
  });

  it("lobby: a delayed game's spectator reads the delay, and its players read that spectators see it behind", () => {
    const { table, host } = started({ delayed: true });
    const { lobby } = watching(table);
    const delay = document.querySelector(".delay");
    expect(delay && isShown(delay)).toBe(true);
    expect(delay?.textContent).toBe(
      "You see this game one round behind the players, so that no one can coach them.",
    );
    expect(text("#watchers")).toBe("1 spectator");
    lobby.leave();

    page(host.game);
    expect(text("#watchers")).toBe("1 spectator. Spectators see this game one round behind.");
    expect(delay && isShown(delay)).toBe(false);
  });

  it("lobby: a third person at a full game's invite link is offered Watch this game, with the focus", async () => {
    const { table } = started();
    const third = table.player({ role: "guest" });
    const lobby = page(third.game);
    third.wire.open();
    table.settle();
    lobby.update();
    await frame();
    expect(alerts()).toContain("This game already has two players.");
    const watch = shownLink("Watch this game");
    expect(watch?.href).toBe(`${location.origin}/play?watch=${ROOM}`);
    expect(document.activeElement).toBe(watch);
    expect(shownLink("Start a new game")).toBeDefined();
    expect(shownLink("Watch other games")).toBeUndefined();
  });

  it("lobby: a crowded room's spectator reads the notice, with Reload", async () => {
    const link = loneLink();
    const watcher = playerOn(link, { role: "watcher", team: [] });
    const lobby = page(watcher.game);
    link.wire.open();
    link.wire.deliver({ type: "refused", reason: "crowded" });
    lobby.update();
    await frame();
    expect(alerts()).toContain(
      "This game has as many spectators as it can take. Try again in a few minutes.",
    );
    expect(document.activeElement).toBe(button("Reload"));
    expect(shownLink("Watch other games")).toBeDefined();
    expect(shownLink("Start a new game")).toBeUndefined();
    expect(shownLink("Watch this game")).toBeUndefined();
  });

  it("lobby: an expired room's spectator reads This game is over and no longer kept. with Watch other games", async () => {
    const link = loneLink();
    const watcher = playerOn(link, { role: "watcher", team: [] });
    const lobby = page(watcher.game);
    link.wire.open();
    link.wire.deliver({ type: "refused", reason: "no-room" });
    lobby.update();
    await frame();
    expect(alerts()).toContain("This game is over and no longer kept.");
    const others = shownLink("Watch other games");
    expect(others?.getAttribute("href")).toBe("/play?arenas");
    expect(document.activeElement).toBe(others);
    expect(button("Reload")).toBeUndefined();
  });

  it("lobby: an outdated spectator reads Update to carry on watching", async () => {
    const { table } = started();
    const { watcher, lobby } = watching(table);
    const theirs = structuredClone(table.game.state);
    unitOf(theirs, "s1").hp -= 1;
    watcher.wire.deliver({
      type: "played",
      entry: { by: "north", command: { type: "move", unit: "n1", to: MIDDLE }, rolls: [] },
      state: theirs,
      timeLeftMs: 290_000,
    });
    lobby.update();
    await frame();
    expect(alerts()).toContain(
      "Spirecrown was updated during this game. Update to carry on watching.",
    );
    expect(document.activeElement).toBe(button("Update"));
  });
});

describe("lobby-view: who plays", () => {
  const KELTZ = { id: "a", name: "keltz" };

  /** A game in play whose host, North, is signed in as `host`, or a guest. */
  function named(host: { id: string; name: string } | null) {
    const table = openTable();
    const north = table.player({ role: "host" });
    north.wire.account = host;
    north.wire.open();
    table.settle();
    const south = table.player({ role: "guest" });
    south.wire.open();
    table.settle();
    return { table, north, south };
  }

  function players(): string {
    return document.querySelector("#players")?.textContent ?? "";
  }

  it("lobby: a player reads who they play, by name or as a guest", () => {
    const { table, north, south } = named(KELTZ);
    const lobby = page(north.game);
    expect(players()).toBe("");
    south.game.join();
    table.settle();
    lobby.update();
    expect(players()).toBe("Playing against a guest");
    page(south.game);
    expect(players()).toBe("Playing against keltz");
    // Plain text: a name changes only when a seat is taken or claimed.
    expect(document.querySelector("#players")?.getAttribute("role")).toBeNull();
  });

  it("lobby: a spectator reads both players", () => {
    const { table, south } = named(KELTZ);
    south.game.join();
    table.settle();
    const watcher = table.watcher();
    page(watcher.game);
    expect(players()).toBe("North: keltz. South: a guest.");
  });

  // Ratings plan, test 50. keltz's rating is settled and mira's provisional; each seat's rating
  // is as it was when the seat was taken.
  it("lobby-view: a rated game's players line has the ratings and says Rated", () => {
    const { table, north, south } = ratedGame();
    page(south.game);
    expect(players()).toBe("Playing against keltz, 1612. Rated.");
    page(north.game);
    expect(players()).toBe("Playing against mira, 1540?. Rated.");
    page(table.watcher().game);
    expect(players()).toBe("North: keltz, 1612. South: mira, 1540?. Rated.");

    // A casual game's line is as before, whatever its players' ratings.
    const casual = named(MIRA);
    casual.south.game.join();
    casual.table.settle();
    page(casual.south.game);
    expect(players()).toBe("Playing against mira");
    page(casual.table.watcher().game);
    expect(players()).toBe("North: mira. South: a guest.");
  });
});

// The daily games plan's tests 41 and 42, each named by its number. keltz hosts and mira is the
// friend, each signed in, as a daily room asks.
describe("lobby-view: a daily room", () => {
  const LEAVE =
    "You don't need to keep this page open: the game is in My games, and if notifications are on, you'll be told when it begins.";
  const INVITE = `The game starts when they open the link, sign in, and join. You will be North. ${LEAVE}`;
  const ARENA = `The game starts when someone sits through Quick game, or opens this link. ${LEAVE}`;
  const LIVE = "The game starts when they open the link and join. You will be North.";

  function heading(): HTMLElement {
    const found = document.querySelector<HTMLElement>("#lobby-heading");
    if (!found) throw new Error("play.html's lobby has no heading");
    return found;
  }

  // Plan, test 41.
  it("room: a daily host's waiting screen says it can be left, and calls off", async () => {
    const { table, host } = dailyHosted();
    const lobby = page(host.game);
    expect(words(heading())).toBe("Waiting for your opponent");
    expect(said(".turn-time")).toEqual(["One day a turn"]);
    expect(said(".daily-waiting")).toEqual([INVITE]);
    expect(shownText()).not.toContain(LIVE);
    const callOff = button("Call off this game");
    expect(callOff?.closest(".lobby-waiting")).not.toBeNull();

    callOff?.click();
    expect(host.wire.sent.at(-1)).toEqual({ type: "cancel" });
    table.settle();
    lobby.update();
    expect(host.game.screen).toEqual({ kind: "cancelled" });
    await frame();
    expect(alerts()).toContain("This game was called off before it began.");
    expect(isShown(heading())).toBe(true);
    expect(document.activeElement).toBe(heading());
    expect(button("Call off this game")).toBeUndefined();
  });

  // Plan, test 41, its listed room and its live one.
  it("room: a daily arena's waiting screen has its own heading and words, and a live room neither", () => {
    const arena = dailyHosted({ turnTime: "three-days", listed: true });
    page(arena.host.game);
    expect(words(heading())).toBe("Your daily arena is open");
    expect(said(".turn-time")).toEqual(["Three days a turn"]);
    expect(said(".daily-waiting")).toEqual([ARENA]);
    expect(button("Call off this game")).toBeDefined();

    showPage("play");
    page(hosted().host.game);
    expect(words(heading())).toBe("Waiting for your opponent");
    expect(said(".daily-waiting")).toEqual([]);
    expect(shownText()).toContain(LIVE);
    expect(button("Call off this game")).toBeUndefined();
  });

  // Plan, "Web", online.ts: `cancel()` gives NOT_SENT while not connected, and the waiting screen
  // says so until the connection is back.
  it("room: a call-off that can't be sent says so", async () => {
    const { table, host } = dailyHosted();
    const lobby = page(host.game);
    host.wire.drop();
    lobby.update();
    expect(host.game.cancel()).toBe(false);
    lobby.update();
    await frame();
    expect(alerts()).toBe(NOT_SENT);
    expect(host.wire.sent).not.toContainEqual({ type: "cancel" });

    host.wire.open();
    table.settle();
    lobby.update();
    await frame();
    expect(alerts()).toBe("");
    expect(host.game.screen.kind).toBe("waiting");
  });

  // Plan, test 42. The device remembers no account, and its socket carries none.
  it("room: a daily invite asks a guest to sign in, and a daily game shows no away line", () => {
    const { table } = dailyHosted();
    const visitor = table.player({ role: "guest" });
    const asked = page(visitor.game);
    visitor.wire.open();
    table.settle();
    asked.update();
    expect(words(heading())).toBe("Join this game: One day a turn");
    // Corrected in the build: read by its text, since `said` sets the link apart from the comma
    // that follows it, as "Sign in , then".
    const signIn = document.querySelector(".join-sign-in");
    expect(isShown(signIn)).toBe(true);
    expect(signIn?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "Daily games are for signed-in players. Sign in, then open this link again.",
    );
    const link = document.querySelector(".join-sign-in a");
    expect([link?.textContent, link?.getAttribute("href")]).toEqual(["Sign in", "/account"]);
    expect(button("Join")).toBeUndefined();
    expect(isShown(document.querySelector("#join-team"))).toBe(false);

    /** What South's bar says of the opponent once North, the host, has lost the connection. */
    const awayLine = ({ host, guest }: ReturnType<typeof started>) => {
      showPage("play");
      const lobby = page(guest.game);
      host.wire.drop();
      lobby.update();
      expect(guest.game.screen).toEqual({ kind: "playing" });
      return document.querySelector("#opponent")?.textContent;
    };
    expect(awayLine(dailyStarted())).toBe("");
    expect(awayLine(started())).toBe("North lost connection. Their turn timer keeps running.");
  });
});

// The tournaments plan's test 51, named by its number. A tournament's page sends the player to
// the room by its link, so the page opens it as an invited guest's does, and the room knows the
// player by their account.
describe("lobby-view: a tournament room", () => {
  const WAITING =
    "Waiting for mira to arrive. The game starts when you are both in. If they aren't here within a minute, there's no game and they're paused.";
  const ABSENT =
    "Your opponent didn't arrive, so there was no game. You're still in the tournament.";

  // Plan, test 51.
  it("room: a tournament room waits for the opponent, and says when they didn't come", async () => {
    const table = openTable({ tournament: true });
    const keltz = arrive(table, KELTZ, "guest");
    const lobby = page(keltz.game);
    expect(keltz.game.tournament).toEqual(WEEKLY_ARENA);
    expect(shownText()).toContain(WAITING);
    // Nothing of an invite or of the arenas: no link to send, no seat to take, no way back there.
    expect(shownText()).not.toContain("Send this link");
    expect(shownText()).not.toContain("you go back to the arenas");
    expect(button("Join")).toBeUndefined();

    const named = anchor("Weekly Arena");
    expect(isShown(named)).toBe(true);
    expect(named?.getAttribute("href")).toBe(`${location.origin}/t/${TOURNAMENT}`);
    // Read as text: shownText puts a space at each element's edge, before the colon too.
    expect(named?.parentElement?.textContent).toBe("Weekly Arena: your game against mira");
    expect(alerts()).toBe("");

    // The room is gone a minute later, as its socket's next opening finds.
    keltz.wire.deliver({ type: "refused", reason: "no-room" });
    lobby.update();
    await frame();
    expect(keltz.game.screen).toEqual({ kind: "absent" });
    expect(alerts()).toContain(ABSENT);
    expect(alerts()).not.toContain("This game link has expired");
    const back = anchor("Back to the tournament");
    expect(isShown(back)).toBe(true);
    expect(back?.getAttribute("href")).toBe(`${location.origin}/t/${TOURNAMENT}`);
    expect(button("Reload")).toBeUndefined();
    // The apps serve no tournament's page, so there the way back is the site's.
    vi.stubGlobal("location", new URL("tauri://localhost/play"));
    try {
      lobby.update();
      expect(back?.getAttribute("href")).toBe(`${SITE}/t/${TOURNAMENT}`);
    } finally {
      vi.unstubAllGlobals();
    }

    // The tournament pairs the player again from here, and the page says so, with the link that
    // opens the game at once.
    expect(isShown(anchor("Open it now"))).toBe(false);
    lobby.update({ room: ROOM, opponent: "tova" });
    await frame();
    expect(alerts()).toBe(`${ABSENT} Paired against tova. Your game opens in 3 seconds.`);
    const now = anchor("Open it now");
    expect(isShown(now)).toBe(true);
    expect(now?.getAttribute("href")).toBe(`/play?room=${ROOM}`);
    expect(document.activeElement).toBe(back);
  });

  // Plan, "What the player sees": "The game then runs as any other."
  it("room: a tournament game begins when the opponent opens the room, and a played one that expires is not an absence", () => {
    const table = openTable({ tournament: true });
    const keltz = arrive(table, KELTZ, "guest");
    const lobby = page(keltz.game);
    const mira = arrive(table, MIRA, "guest");
    lobby.update();
    expect(keltz.game.screen.kind).toBe("playing");
    expect(mira.game.tournament).toEqual(WEEKLY_ARENA);
    expect(shownText()).not.toContain(WAITING);

    matchOf(mira).surrender();
    table.settle();
    keltz.wire.deliver({ type: "refused", reason: "no-room" });
    expect(keltz.game.screen.kind).not.toBe("absent");
  });
});
