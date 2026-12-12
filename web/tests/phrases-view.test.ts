// @vitest-environment jsdom
//
// The quick phrases' view, whose markup is in play.html and in the result dialog, from the
// quick-phrases plan's interface (web/src/phrases-view.ts): createPhrases(doc, game, dialog,
// timers?) and saidText and toldText. Two real games sit at one table, as in online.test.ts; the
// view is over the first, North's, and is drawn on every change after the panel, as play.ts draws
// it. The tests find things as a reader would: a button by its words, a line by its role.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PHRASES } from "@spirecrown/protocol";
import { createLobby } from "../src/lobby-view";
import type { OnlineGame } from "../src/online";
import { createPanel } from "../src/panel";
import { createPhrases, PHRASE_WORDS, saidText, toldText } from "../src/phrases-view";
import { button, isShown, polyfillDialogs, showPage, shownText } from "./dom-helpers";
import { hosted, matchOf, rematch, started, surrender } from "./online-helpers";
import type { Player, Table } from "./online-helpers";

const SECOND = 1000;
const SIX = ["Good luck", "Well played", "Good game", "Thanks", "Oops", "One moment"];
const MUTE = "Mute your opponent's phrases";
const MUTED = "Your opponent's phrases are muted.";
const RATE = "Too many phrases at once. Wait a few seconds and try again.";
const NOT_SENT = "Not connected, so that wasn't sent. Try again once connected.";

function find<E extends Element = HTMLElement>(selector: string, root: ParentNode = document): E {
  const found = root.querySelector<E>(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
}

/**
 * The phrases' view over this game, beside the lobby's bar and the panel's result dialog, drawn
 * on every change in play.ts's order.
 */
function viewOf(game: OnlineGame) {
  const panel = createPanel(
    document,
    () => undefined,
    () => undefined,
  );
  find("#panel").append(panel.element);
  document.body.append(panel.dialog);
  const lobby = createLobby(document, game, { focus: () => undefined });
  const phrases = createPhrases(document, game, panel.dialog);
  const render = () => {
    if (game.match) panel.update(game.match, game);
    lobby.update();
    phrases.update();
  };
  game.onChange(render);
  render();
  return { phrases, dialog: panel.dialog, render };
}

/** A game in play at a table, with the view over North's page. */
function inPlay() {
  const seats = started();
  return { ...seats, ...viewOf(seats.host.game) };
}

/** The player says the phrase, and the room answers. */
function say(table: Table, player: Player, phrase: (typeof PHRASES)[number]): void {
  player.game.say(phrase);
  table.settle();
}

function words(element: Element): string {
  return shownText(element);
}

/** The buttons in a group, by their words, and their pressed state where they have one. */
function groupButtons(group: Element): string[] {
  return [...group.querySelectorAll("button")].map((each) => words(each));
}

function openList(): HTMLElement {
  button("Phrases")?.click();
  return find("#phrase-list");
}

beforeEach(() => {
  showPage("play");
  polyfillDialogs();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("phrases: the words", () => {
  it("phrases: each phrase has its words, in the page's order", () => {
    expect(PHRASES.map((phrase) => PHRASE_WORDS[phrase])).toEqual(SIX);
  });

  it("phrases: a bubble names the side, or You, and a screen reader hears who says it", () => {
    expect(saidText("south", false, "good-luck")).toBe("South: Good luck");
    expect(saidText("north", true, "good-luck")).toBe("You: Good luck");
    expect(toldText("south", false, "good-luck")).toBe("South says: Good luck.");
    expect(toldText("north", true, "good-luck")).toBe("You said: Good luck.");
  });
});

describe("phrases: the Phrases button and its list", () => {
  it("phrases: Phrases shows in the online bar once the game begins, collapsed, and controls the list", () => {
    const { table, host } = hosted();
    viewOf(host.game);
    expect(isShown(find(".phrases"))).toBe(false);

    const guest = table.player({ role: "guest" });
    guest.wire.open();
    table.settle();
    guest.game.join();
    table.settle();
    expect(host.game.screen.kind).toBe("playing");
    const toggle = button("Phrases");
    expect(toggle?.closest("#online")).not.toBeNull();
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(toggle?.getAttribute("aria-controls")).toBe("phrase-list");
    expect(isShown(find("#phrase-list"))).toBe(false);
  });

  it("phrases: opening lists the six phrases in order and the mute toggle, unpressed", () => {
    inPlay();
    const list = openList();
    expect(button("Phrases")?.getAttribute("aria-expanded")).toBe("true");
    expect(isShown(list)).toBe(true);
    expect(list.getAttribute("role")).toBe("group");
    expect(list.getAttribute("aria-label")).toBe("Phrases");
    expect(groupButtons(list)).toEqual([...SIX, MUTE]);
    expect(button(MUTE)?.getAttribute("aria-pressed")).toBe("false");
    // Pressed again, it closes.
    button("Phrases")?.click();
    expect(isShown(list)).toBe(false);
    expect(button("Phrases")?.getAttribute("aria-expanded")).toBe("false");
  });

  it("phrases: pressing a phrase says it, closes the list, and puts focus on Phrases", () => {
    const { host } = inPlay();
    openList();
    button("Thanks")?.click();
    expect(host.wire.sent.at(-1)).toEqual({ type: "phrase", phrase: "thanks" });
    expect(isShown(find("#phrase-list"))).toBe(false);
    expect(document.activeElement).toBe(button("Phrases"));
  });

  it("phrases: Escape in the list closes it, puts focus on Phrases, and keeps the key from the board", () => {
    inPlay();
    openList();
    const oops = button("Oops");
    oops?.focus();
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    oops?.dispatchEvent(event);
    expect(isShown(find("#phrase-list"))).toBe(false);
    expect(document.activeElement).toBe(button("Phrases"));
    // play.ts leaves a key the list took to the list (wireKeys, in panel.test.ts).
    expect(event.defaultPrevented).toBe(true);
  });

  it("phrases: Escape on Phrases with the list open closes it, and with it closed is left to the page", () => {
    inPlay();
    const toggle = button("Phrases");
    toggle?.focus();
    openList();
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    toggle?.dispatchEvent(event);
    expect(isShown(find("#phrase-list"))).toBe(false);
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(toggle);
    expect(event.defaultPrevented).toBe(true);

    const again = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    toggle?.dispatchEvent(again);
    expect(again.defaultPrevented).toBe(false);
  });

  it("phrases: a key other than Escape in the list is left to the page", () => {
    inPlay();
    openList();
    const event = new KeyboardEvent("keydown", { key: "m", bubbles: true, cancelable: true });
    button("Oops")?.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(isShown(find("#phrase-list"))).toBe(true);
  });

  it("phrases: the list closes when the game leaves the board", () => {
    const { host } = inPlay();
    openList();
    host.wire.status("replaced");
    expect(isShown(find(".phrases"))).toBe(false);
    expect(find("#phrase-list").hidden).toBe(true);
    expect(find(".phrases-toggle").getAttribute("aria-expanded")).toBe("false");
  });
});

describe("phrases: what each side said", () => {
  it("phrases: the opponent's phrase shows above the board and the player's own below, each after its side's mark", () => {
    const { table, host, guest } = inPlay();
    say(table, host, "good-luck");
    say(table, guest, "thanks");
    const near = find(".said-near");
    const far = find(".said-far");
    expect(words(near)).toBe("You: Good luck");
    expect(near.firstElementChild?.matches(".swatch.side-north")).toBe(true);
    expect(words(far)).toBe("South: Thanks");
    expect(far.firstElementChild?.matches(".swatch.side-south")).toBe(true);
    const board = find(".board-scroll");
    expect(far.compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(near.compareDocumentPosition(board) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it("phrases: a phrase is told once in the polite news line, and the same phrase again is told again", () => {
    const { table, guest, render } = inPlay();
    const news = find("#phrase-news");
    expect(news.getAttribute("role")).toBe("status");
    say(table, guest, "thanks");
    expect(news.textContent).toBe("South says: Thanks.");
    table.clock.now += SECOND;
    say(table, guest, "thanks");
    const again = news.textContent;
    expect(again).not.toBe("South says: Thanks.");
    expect(again?.trim()).toBe("South says: Thanks.");
    render();
    expect(news.textContent).toBe(again);
  });

  it("phrases: the player's own phrase is told as said by them", () => {
    const { table, host } = inPlay();
    say(table, host, "good-luck");
    expect(find("#phrase-news").textContent).toBe("You said: Good luck.");
  });

  it("phrases: a fresh phrase is marked for 4 seconds, then settles, and its words stay", () => {
    const { table, guest } = inPlay();
    say(table, guest, "oops");
    const far = find(".said-far");
    expect(far.classList.contains("is-fresh")).toBe(true);
    vi.advanceTimersByTime(3900);
    expect(far.classList.contains("is-fresh")).toBe(true);
    vi.advanceTimersByTime(100);
    expect(far.classList.contains("is-fresh")).toBe(false);
    expect(words(far)).toBe("South: Oops");
  });

  it("phrases: a new phrase is fresh for its own 4 seconds", () => {
    const { table, guest } = inPlay();
    say(table, guest, "oops");
    vi.advanceTimersByTime(3000);
    table.clock.now += 3 * SECOND;
    say(table, guest, "thanks");
    vi.advanceTimersByTime(3000);
    expect(find(".said-far").classList.contains("is-fresh")).toBe(true);
  });

  it("phrases: a rematch empties both bubbles", () => {
    const { table, host, guest } = inPlay();
    say(table, host, "good-luck");
    say(table, guest, "thanks");
    surrender(table, guest);
    rematch(table, host, guest);
    expect(host.game.screen.kind).toBe("playing");
    expect(find(".said-far").textContent).toBe("");
    expect(find(".said-near").textContent).toBe("");
    expect(isShown(find(".said-far"))).toBe(true);
  });
});

describe("phrases: muting", () => {
  it("phrases: muting clears the opponent's bubble, says so, and later phrases are neither shown nor told", () => {
    const { table, host, guest } = inPlay();
    say(table, guest, "good-luck");
    openList();
    button(MUTE)?.click();
    expect(button(MUTE)?.getAttribute("aria-pressed")).toBe("true");
    expect(words(find(".said-far"))).toBe(MUTED);
    expect(find(".said-far").classList.contains("is-fresh")).toBe(false);
    const news = find("#phrase-news");
    expect(news.textContent).toBe(MUTED);
    say(table, guest, "oops");
    expect(words(find(".said-far"))).toBe(MUTED);
    expect(news.textContent).toBe(MUTED);
    expect(host.game.muted).toBe(true);
  });

  it("phrases: unmuting says so, and the next phrase shows", () => {
    const { table, guest } = inPlay();
    openList();
    button(MUTE)?.click();
    button(MUTE)?.click();
    expect(button(MUTE)?.getAttribute("aria-pressed")).toBe("false");
    expect(find("#phrase-news").textContent).toBe("Your opponent's phrases are shown again.");
    expect(words(find(".said-far"))).toBe("");
    say(table, guest, "thanks");
    expect(words(find(".said-far"))).toBe("South: Thanks");
    expect(find("#phrase-news").textContent).toBe("South says: Thanks.");
  });
});

describe("phrases: after the game", () => {
  it("phrases: after the game the result dialog offers the six and the mute toggle, and a phrase is told in the dialog's line, not the page's", () => {
    const { table, guest, dialog } = inPlay();
    const news = find("#phrase-news");
    surrender(table, guest);
    expect(dialog.open).toBe(true);
    const group = find('[role="group"][aria-label="Phrases"]', dialog);
    expect(isShown(group)).toBe(true);
    expect(groupButtons(group)).toEqual([...SIX, MUTE]);
    const toggles = [...document.querySelectorAll("button")].filter((each) => words(each) === MUTE);
    expect(toggles).toHaveLength(2);
    for (const toggle of toggles) expect(toggle.getAttribute("aria-pressed")).toBe("false");

    say(table, guest, "good-game");
    const line = find(".result-said", dialog);
    expect(line.getAttribute("role")).toBe("status");
    expect(line.textContent).toBe("South says: Good game.");
    expect(news.textContent).toBe("");
    expect(words(find(".said-far"))).toBe("South: Good game");
  });

  it("phrases: the next game's result dialog doesn't show the last game's phrase", () => {
    const { table, host, guest, dialog } = inPlay();
    surrender(table, guest);
    say(table, guest, "good-game");
    expect(find(".result-said", dialog).textContent).toBe("South says: Good game.");
    rematch(table, host, guest);
    expect(dialog.open).toBe(false);
    surrender(table, guest);
    expect(dialog.open).toBe(true);
    expect(find(".result-said", dialog).textContent).toBe("");
  });

  it("phrases: in the dialog a phrase is said without closing anything, and the mute toggles match", () => {
    const { table, host, guest, dialog } = inPlay();
    surrender(table, guest);
    const group = find('[role="group"][aria-label="Phrases"]', dialog);
    const inDialog = (label: string) =>
      [...group.querySelectorAll("button")].find((each) => words(each) === label);
    inDialog("Well played")?.click();
    table.settle();
    expect(host.wire.sent.at(-1)).toEqual({ type: "phrase", phrase: "well-played" });
    expect(dialog.open).toBe(true);
    expect(find(".result-said", dialog).textContent).toBe("You said: Well played.");

    inDialog(MUTE)?.click();
    expect(find(".result-said", dialog).textContent).toBe(MUTED);
    expect(find(".phrase-list .mute").getAttribute("aria-pressed")).toBe("true");
  });

  it("phrases: a refusal in the dialog is told in the dialog's line", () => {
    const { table, host, guest, dialog } = inPlay();
    surrender(table, guest);
    for (let said = 0; said < 4; said++) host.game.say("good-game");
    table.settle();
    expect(find(".result-said", dialog).textContent).toBe(RATE);
  });

  it("phrases: a refusal for too many phrases is told in the status line", () => {
    const { table, host } = inPlay();
    const status = find(".phrase-status");
    expect(status.getAttribute("role")).toBe("status");
    for (let said = 0; said < 4; said++) host.game.say("oops");
    table.settle();
    expect(status.textContent).toBe(RATE);
    table.clock.now += 10 * SECOND;
    say(table, host, "thanks");
    expect(status.textContent).toBe("");
  });

  it("phrases: a phrase pressed while not connected says so in the status line", () => {
    const { host } = inPlay();
    host.wire.drop();
    openList();
    button("Thanks")?.click();
    expect(find(".phrase-status").textContent).toBe(NOT_SENT);
  });

  it("phrases: the not-connected line goes once connected again", () => {
    const { table, host } = inPlay();
    host.wire.drop();
    host.game.say("thanks");
    host.wire.open();
    table.settle();
    expect(find(".phrase-status").textContent).toBe("");
  });

  // Review: the dialog's line kept "Not connected" after the connection came back.
  it("phrases: in the dialog, the not-connected line goes once connected again", () => {
    const { table, host, guest, dialog } = inPlay();
    surrender(table, guest);
    host.wire.drop();
    host.game.say("good-game");
    const line = find(".result-said", dialog);
    expect(line.textContent).toBe(NOT_SENT);
    host.wire.open();
    table.settle();
    expect(line.textContent).toBe("");
  });

  it("phrases: in the dialog, news told after the not-connected line stays once connected again", () => {
    const { table, host, guest, dialog } = inPlay();
    surrender(table, guest);
    host.wire.drop();
    host.game.say("good-game");
    find<HTMLButtonElement>(".result-phrases .mute", dialog).click();
    host.wire.open();
    table.settle();
    expect(find(".result-said", dialog).textContent).toBe(MUTED);
  });

  // Review: a refusal with the last one's words changed nothing, so it wasn't read.
  it("phrases: a second refusal in a row is read again in the status line", () => {
    const { table, host } = inPlay();
    const status = find(".phrase-status");
    for (let said = 0; said < 4; said++) host.game.say("oops");
    table.settle();
    const first = status.textContent;
    host.game.say("oops");
    table.settle();
    expect(status.textContent).not.toBe(first);
    expect(status.textContent?.trim()).toBe(RATE);
  });

  it("phrases: a second phrase pressed while not connected is read again in the status line", () => {
    const { host } = inPlay();
    const status = find(".phrase-status");
    host.wire.drop();
    host.game.say("thanks");
    const first = status.textContent;
    host.game.say("thanks");
    expect(status.textContent).not.toBe(first);
    expect(status.textContent?.trim()).toBe(NOT_SENT);
  });

  it("phrases: in the dialog, a refusal after the opponent's phrase is told again", () => {
    const { table, host, guest, dialog } = inPlay();
    surrender(table, guest);
    for (let said = 0; said < 4; said++) host.game.say("good-game");
    table.settle();
    say(table, guest, "good-game");
    const line = find(".result-said", dialog);
    expect(line.textContent).toBe("South says: Good game.");
    host.game.say("good-game");
    table.settle();
    expect(line.textContent).toBe(RATE);
  });

  // Review: a refusal stayed in the bar for the rest of the room, through every rematch.
  it("phrases: a refusal is gone from the status line once the next game begins", () => {
    const { table, host, guest } = inPlay();
    surrender(table, guest);
    for (let said = 0; said < 4; said++) host.game.say("good-game");
    table.settle();
    expect(find(".phrase-status").textContent).toBe(RATE);
    rematch(table, host, guest);
    expect(find(".phrase-status").textContent).toBe("");
  });
});

describe("phrases: pages and games", () => {
  it("phrases: a reload doesn't read out old phrases", () => {
    const { table, host, guest } = started();
    say(table, guest, "thanks");
    expect(host.game.said.south).not.toBeNull();
    viewOf(host.game);
    expect(find("#phrase-news").textContent).toBe("");
    // The words stay in the bubble, but nothing new is marked.
    expect(words(find(".said-far"))).toBe("South: Thanks");
    expect(find(".said-far").classList.contains("is-fresh")).toBe(false);
  });

  it("phrases: a reload while muted shows the mute and tells nothing", () => {
    const { table, host } = started();
    host.game.mute(true);
    const again = table.player({ role: "host", storage: host.storage });
    again.wire.open();
    table.settle();
    viewOf(again.game);
    expect(words(find(".said-far"))).toBe(MUTED);
    expect(find("#phrase-news").textContent).toBe("");
    expect(find(".phrase-list .mute").getAttribute("aria-pressed")).toBe("true");
  });

  it("phrases: a game at this screen shows no phrases", () => {
    for (const selector of [".phrases", ".said-far", ".said-near"]) {
      expect(isShown(find(selector)), selector).toBe(false);
    }
  });

  it("phrases: leaving the game hides and empties everything, for the page's next game", () => {
    const { table, guest, phrases, dialog } = inPlay();
    say(table, guest, "thanks");
    phrases.leave();
    for (const selector of [".phrases", ".said-far", ".said-near"]) {
      expect(isShown(find(selector)), selector).toBe(false);
    }
    expect(find(".said-far").textContent).toBe("");
    expect(find("#phrase-news").textContent).toBe("");
    expect(find("#phrase-list").children).toHaveLength(0);
    expect(find(".result-phrases", dialog).hidden).toBe(true);
    expect(find(".result-phrases", dialog).children).toHaveLength(0);
    // Unwired: Phrases no longer opens a list.
    find<HTMLButtonElement>(".phrases-toggle").click();
    expect(find(".phrases-toggle").getAttribute("aria-expanded")).toBe("false");
  });
});

// Spectate plan, web/src/phrases-view.ts: a spectator hears both sides and says nothing.
describe("phrases: a spectator", () => {
  it("phrases: a spectator sees North's phrase above the board and South's below, named by side, and has no Phrases button or mute", () => {
    const { table, host, guest } = started();
    const watcher = table.watcher();
    const { dialog } = viewOf(watcher.game);
    expect(isShown(find("#online .phrases"))).toBe(false);
    expect(button("Phrases")).toBeUndefined();
    expect(button(MUTE)).toBeUndefined();

    say(table, host, "good-luck");
    const far = find(".said-far");
    expect(words(far)).toBe("North: Good luck");
    expect(far.firstElementChild?.matches(".swatch.side-north")).toBe(true);
    expect(find("#phrase-news").textContent).toBe("North says: Good luck.");
    say(table, guest, "thanks");
    const near = find(".said-near");
    expect(words(near)).toBe("South: Thanks");
    expect(near.firstElementChild?.matches(".swatch.side-south")).toBe(true);
    expect(find("#phrase-news").textContent).toBe("South says: Thanks.");

    matchOf(guest).surrender();
    table.settle();
    expect(dialog.open).toBe(true);
    expect(isShown(find(".result-phrases", dialog))).toBe(false);
    table.clock.now += 20 * SECOND;
    say(table, host, "good-game");
    expect(find(".result-said", dialog).textContent).toBe("North says: Good game.");
  });

  it("phrases: a spectator who flips the board sees North's phrase below it", () => {
    const { table, host } = started();
    const watcher = table.watcher();
    const { phrases } = viewOf(watcher.game);
    matchOf(watcher).flip();
    phrases.update();
    say(table, host, "good-luck");
    expect(words(find(".said-near"))).toBe("North: Good luck");
  });

  it("phrases: a spectator before the game sees no bubbles", () => {
    const { table } = hosted();
    const watcher = table.watcher();
    viewOf(watcher.game);
    expect(isShown(find(".said-far"))).toBe(false);
    expect(isShown(find(".said-near"))).toBe(false);
  });
});
