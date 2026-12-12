// @vitest-environment jsdom
import { JSDOM } from "jsdom";
import { createGame } from "@spirecrown/engine";
import { describe, expect, it, vi } from "vitest";
import { Match } from "../src/match";
import { STATS } from "../src/names";
import { choose, createPanel, resultHeading, seatText, turnText, wireKeys } from "../src/panel";
import { confirming, DEFAULT_TEAM, KNIGHT, newMatch, unitOf } from "./helpers";
import { matchOf, started } from "./online-helpers";

/**
 * A panel in a fresh document, with its window, a part by selector, a button by its first words,
 * its rose of facing buttons, and the letters on them in order.
 */
function drawnPanel() {
  const { window } = new JSDOM("<!doctype html><body></body>");
  const panel = createPanel(
    window.document,
    () => {},
    () => {},
  );
  const part = (selector: string) => panel.element.querySelector<HTMLElement>(selector);
  const named = (words: string) =>
    [...panel.element.querySelectorAll("button")].find((each) =>
      each.textContent?.startsWith(words),
    );
  const rose = part(".rose");
  if (!rose) throw new Error("the panel has no rose");
  const letters = () => [...rose.querySelectorAll("button")].map((each) => each.textContent);
  return { window, panel, part, named, rose, letters };
}

describe("panel: the turn line", () => {
  // Plan: when the computer is to move, the turn line reads "South (computer) is thinking".
  it("panel: the turn line names the side to move, and says when the computer is thinking", () => {
    const { match } = newMatch(KNIGHT, KNIGHT, "south", undefined, ["north"]);
    expect(turnText(match)).toBe("South (computer) is thinking");
    match.play({ type: "pass" });
    expect(turnText(match)).toBe("North to move");
    expect(turnText(newMatch(KNIGHT, KNIGHT, "south").match)).toBe("South to move");
  });
});

describe("panel: the computer's turn", () => {
  // Review: End turn stays focusable on the computer's turn, so the keyboard focus is not dropped.
  it("panel: End turn is marked unavailable, not disabled, while the computer plays", () => {
    const { panel, named } = drawnPanel();
    const endTurn = () => named("End turn");
    const { match } = newMatch(KNIGHT, KNIGHT, "south", undefined, ["north"]);
    panel.update(match);
    expect(endTurn()?.disabled).toBe(false);
    expect(endTurn()?.getAttribute("aria-disabled")).toBe("true");
    match.play({ type: "pass" });
    panel.update(match);
    expect(endTurn()?.getAttribute("aria-disabled")).toBe("false");
  });
});

describe("panel: an online game", () => {
  // Online plan, what the user sees: "On the opponent's turn the turn line reads "North to move
  // (your opponent)" with the server's countdown".
  it("panel: on the opponent's turn the turn line says the side to move is the opponent", () => {
    const match = new Match({
      north: KNIGHT,
      south: KNIGHT,
      first: "north",
      humans: ["south"],
      send: () => undefined,
    });
    expect(turnText(match)).toBe("North to move (your opponent)");
    match.receive({ by: "north", command: { type: "pass" }, rolls: [] }, 300_000);
    expect(turnText(match)).toBe("South to move");
  });
});

describe("panel: own side down", () => {
  // Own-side-down plan, test 13. Decision: "The facing buttons in the panel follow the rose. From
  // South's seat they run W, N, S, E (top left, top right, bottom left, bottom right), as today.
  // From North's seat they run E, S, N, W. The buttons are reordered in the DOM".
  it("panel: the facing buttons sit in the rose's order from the seat", () => {
    const { panel, letters } = drawnPanel();
    const { match } = newMatch(KNIGHT, KNIGHT, "south");
    panel.update(match);
    expect(letters()).toEqual(["W", "N", "S", "E"]);
    match.endTurn();
    panel.update(match);
    expect(letters()).toEqual(["E", "S", "N", "W"]);
  });

  // Own-side-down plan, test 14. Decision: the buttons are reordered "only when the seat changes.
  // [...] Reordering only on a change of seat keeps the focus on a facing button across ordinary
  // redraws."
  it("panel: an update that keeps the seat leaves the facing buttons in place", () => {
    const { window, panel, rose } = drawnPanel();
    // North's seat, so that the first update is one that reorders.
    const { match } = newMatch(KNIGHT, KNIGHT, "north");
    panel.update(match);
    const observer = new window.MutationObserver(() => undefined);
    observer.observe(rose, { childList: true });
    match.activate({ x: 5, y: 4 });
    panel.update(match);
    expect(observer.takeRecords()).toEqual([]);
  });

  // Own-side-down plan, test 15. Decision: "At one screen, the live region says the board turned,
  // after the turn line: "South to move. The board turns so South's side is nearest you.""
  it("panel: seatText names the side the board now shows nearest", () => {
    expect(seatText("south")).toBe("The board turns so South's side is nearest you.");
  });
});

describe("panel: settings", () => {
  const F6 = { x: 5, y: 5 };

  it("panel: a move being confirmed is named on Move and read out", () => {
    const { panel, part, named } = drawnPanel();
    const { match } = confirming();
    panel.update(match);
    expect(named("Move")?.textContent).toBe("Move to f6");
    expect(named("Attack")?.textContent).toBe("Attack");
    expect(part(".message")?.textContent).toBe("Move to f6? Choose f6 again, or press Move.");
    expect(part(".message")?.getAttribute("role")).toBe("status");
    expect(part(".details")?.textContent).not.toContain("Aimed at");
  });

  it("panel: Move commits a confirmed move, and Attack only an aimed attack", () => {
    const moved = confirming();
    choose(moved.match, "move");
    expect(moved.match.state.units.find((unit) => unit.id === "n1")).toMatchObject(F6);

    const switched = confirming();
    const before = switched.match.state;
    choose(switched.match, "attack");
    expect(switched.match.state).toBe(before);
    expect(switched.match.view()).toMatchObject({ mode: "attack", aimed: null });
  });

  it("panel: an untimed game shows no clock", () => {
    const { panel, part } = drawnPanel();
    const untimed = new Match({ north: KNIGHT, south: KNIGHT, first: "north", turnTime: "off" });
    panel.update(untimed);
    expect(part(".clock")?.hidden).toBe(true);
    panel.clock(untimed);
    expect(part(".clock time")?.textContent).toBe("5:00");
    panel.update(newMatch(KNIGHT, KNIGHT).match);
    expect(part(".clock")?.hidden).toBe(false);
  });

  it("panel: the rose follows the seat given", () => {
    const { panel, letters } = drawnPanel();
    const { match } = newMatch(KNIGHT, KNIGHT, "south");
    panel.update(match, null, "south");
    expect(letters()).toEqual(["W", "N", "S", "E"]);
    match.endTurn();
    panel.update(match, null, "south");
    expect(letters()).toEqual(["W", "N", "S", "E"]);
  });
});

describe("panel: the unit details", () => {
  // Plan, what the player sees: "Block 80%" while the modifier is 0; after a hit from the front by a
  // Knight, "Block 80%, modifier +80"; after the turn ends, "+72"; after a block from the side,
  // "−120".
  it("panel: a chosen unit's Block line shows its blocking modifier", () => {
    const { panel } = drawnPanel();
    const { match } = newMatch(KNIGHT, KNIGHT);
    match.activate({ x: 5, y: 6 });
    const block = () => {
      panel.update(match);
      const term = [...panel.element.querySelectorAll("dt")].find(
        (each) => each.textContent === "Block",
      );
      return term?.nextElementSibling?.textContent;
    };
    expect(block()).toBe("80%");
    match.play({ type: "move", unit: "n1", to: { x: 5, y: 5 } });
    match.play({ type: "attack", unit: "n1", target: { x: 5, y: 6 } });
    expect(block()).toBe("80%, modifier +80");
    match.play({ type: "pass" });
    match.activate({ x: 5, y: 6 });
    expect(block()).toBe("80%, modifier +72");
    unitOf(match.state, "s1").blockModifier = -120;
    expect(block()).toBe("80%, modifier −120");
  });
});

describe("panel: the selected unit", () => {
  // The unit guide: the panel's numbers are named and written by STATS, as the roster and the guide's.
  it("panel: the selected unit's numbers come from STATS, with Hit points as current of starting", () => {
    const { panel } = drawnPanel();
    const { match } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM);
    // The North Longbow, on j3.
    match.activate({ x: 9, y: 2 });
    panel.update(match);
    const terms = [...panel.element.querySelectorAll(".details dt")].map((dt) => dt.textContent);
    const values = [...panel.element.querySelectorAll(".details dd")].map((dd) => dd.textContent);
    const shown = Object.fromEntries(terms.map((term, index) => [term, values[index]]));
    const names = STATS.map(({ name }) => name);
    expect(terms.filter((term) => names.includes(term ?? ""))).toEqual(names);
    expect(names.map((name) => shown[name])).toEqual(["40 of 40", "18", "8", "60%", "4", "2"]);

    // A Thornbush has no Hit points, so the row is left out.
    const grove = newMatch([{ type: "furgon", x: 5, y: 4 }], KNIGHT).match;
    grove.play({ type: "attack", unit: "n1", target: { x: 5, y: 4 } });
    grove.play({ type: "pass" });
    grove.activate({ x: 5, y: 5 });
    panel.update(grove);
    const grown = [...panel.element.querySelectorAll(".details dt")].map((dt) => dt.textContent);
    expect(grown).toContain("Power");
    expect(grown).not.toContain("Hit points");
    expect(panel.element.querySelector(".about-unit a")?.textContent).toBe("About the Thornbush");
  });
});

describe("panel: figures", () => {
  // Unit-figures plan, test 25.
  it("panel: the selected unit's heading shows its figure", () => {
    const { panel, part } = drawnPanel();
    const { match } = newMatch(KNIGHT, KNIGHT);
    match.activate({ x: 5, y: 4 });
    panel.update(match);
    const heading = part(".details h2");
    expect(heading?.textContent).toBe("North Vanguard");
    const swatch = heading?.querySelector("svg.figure-swatch");
    expect(swatch?.getAttribute("aria-hidden")).toBe("true");
    expect(swatch?.querySelector("use")?.getAttribute("href")).toBe("#figure-knight-front");

    panel.update(match, null, match.seat, null, "letters");
    expect(part(".details h2 .figure-swatch .glyph")?.textContent).toBe("Va");
    const turn = part(".turn svg.swatch");
    expect(turn?.querySelector(".body")).not.toBeNull();
    expect(turn?.classList.contains("figure-swatch")).toBe(false);
  });
});

describe("panel: a lesson", () => {
  // Tutorial plan: a lesson has no turn timer and no surrender; Start over and All lessons take
  // its place.
  it("panel: a coached match shows no surrender and no clock", () => {
    const { panel, part } = drawnPanel();
    const hidden = (selector: string) => !!part(selector)?.closest("[hidden]");
    const { match: game } = newMatch(KNIGHT, KNIGHT);
    panel.update(game);
    expect([hidden(".clock"), hidden(".hold"), hidden(".confirm")]).toEqual([false, false, true]);

    const state = createGame({ north: KNIGHT, south: KNIGHT, first: "south" });
    const lesson = new Match({ state, turnTime: "off", allow: () => true });
    panel.update(lesson);
    expect([hidden(".clock"), hidden(".hold"), hidden(".confirm")]).toEqual([true, true, true]);
    panel.clock(lesson);
    expect(part(".clock time")?.textContent).not.toMatch(/Infinity|NaN/);
  });

  it("panel: a coached match that ends opens no result dialog", () => {
    const doc = new JSDOM("<!doctype html><body></body>").window.document;
    const panel = createPanel(
      doc,
      () => {},
      () => {},
    );
    doc.body.append(panel.element, panel.dialog);
    // jsdom has no modal dialogs, so showModal opens it as a browser would.
    panel.dialog.showModal = () => panel.dialog.setAttribute("open", "");
    const surrendered = (allow?: () => boolean) => {
      const state = createGame({ north: KNIGHT, south: KNIGHT, first: "south" });
      const match = new Match({ state, turnTime: "off", ...(allow && { allow }) });
      match.play({ type: "surrender", side: "south" });
      expect(match.state.result?.kind).toBe("win");
      return match;
    };
    panel.update(surrendered(() => true));
    expect(panel.dialog.open).toBe(false);
    // With no dialog over it, the turn line says how the game ended.
    expect(panel.element.querySelector(".turn")?.textContent).toBe("North wins");
    panel.update(surrendered());
    expect(panel.dialog.open).toBe(true);
    expect(doc.getElementById("result-heading")?.textContent).toBe("North wins");
  });

  it("panel: wireKeys presses Move with M, Attack with A, clears with Escape, and flips with F, and stands aside for a key a control took or while a dialog is open", () => {
    const { document: doc, KeyboardEvent } = new JSDOM("<!doctype html><body></body>").window;
    const { match } = newMatch(KNIGHT, KNIGHT);
    const commands: ((current: Match) => void)[] = [];
    wireKeys(doc, (command) => {
      commands.push(command);
      command(match);
    });
    const press = (key: string, init: KeyboardEventInit = {}) =>
      doc.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));

    // North's knight, then Attack with A: it has no one in reach, so the mode stays Move.
    match.activate({ x: 5, y: 4 });
    const setMode = vi.spyOn(match, "setMode");
    press("a");
    expect(setMode).toHaveBeenLastCalledWith("attack");
    press("M");
    expect(setMode).toHaveBeenLastCalledWith("move");
    expect(match.view().mode).toBe("move");
    press("Escape");
    expect(match.view().selected).toBeNull();
    const flip = vi.spyOn(match, "flip");
    press("f");
    expect(flip).toHaveBeenCalledOnce();
    expect(commands).toHaveLength(4);

    // A held key, a key with a modifier, a key a control took, as the phrases' list takes Escape,
    // and any key while a dialog is open are left alone.
    press("a", { repeat: true });
    press("m", { ctrlKey: true });
    doc.body.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
    press("Escape", { cancelable: true });
    doc.body.append(Object.assign(doc.createElement("dialog"), { open: true }));
    press("Escape");
    expect(commands).toHaveLength(4);
  });
});

describe("panel: animation", () => {
  // Animation plan, decision: "The result dialog opens when the animation ends".
  it("panel: the result dialog waits until the board is still", () => {
    const { panel } = drawnPanel();
    panel.dialog.showModal = () => panel.dialog.setAttribute("open", "");
    const { match } = newMatch(KNIGHT, KNIGHT);
    match.surrender();
    const { result } = match.state;
    if (!result) throw new Error("the surrender did not end the game");
    panel.update(match, null, match.seat, null, "figures", false);
    expect(panel.dialog.open).toBe(false);
    panel.update(match, null, match.seat, null, "figures", true);
    expect(panel.dialog.open).toBe(true);
    expect(panel.dialog.querySelector("h2")?.textContent).toBe(resultHeading(result));
    expect(resultHeading(result)).toBe("South wins");
    expect(resultHeading({ kind: "draw", by: "passes" })).toBe("A draw");
  });
});

// Spectate plan, web/src/panel.ts: a spectator reads the panel and can act on nothing.
describe("panel: a spectator", () => {
  /** The panel drawn for a spectator of a started game, live or delayed. */
  function watched(delayed: boolean) {
    const { table } = started(delayed ? { delayed } : {});
    const watcher = table.watcher();
    const panel = createPanel(
      document,
      () => undefined,
      () => undefined,
    );
    panel.update(matchOf(watcher), watcher.game);
    const shown = (element: Element | null | undefined) =>
      element !== null && !element?.closest("[hidden]");
    return { panel, shown, match: matchOf(watcher) };
  }

  it("panel: a spectator's panel says whose turn with no (your opponent), and shows no actions", () => {
    const { panel, shown, match } = watched(false);
    expect(turnText(match)).toBe("North to move");
    expect(panel.element.querySelector(".turn")?.textContent).toBe("North to move");
    const parts = [...panel.element.querySelectorAll(".actions, .facing")];
    expect(parts).toHaveLength(3);
    for (const part of parts) expect(shown(part)).toBe(false);
    for (const words of ["Move", "End turn", "Hold to surrender"]) {
      const control = [...panel.element.querySelectorAll("button")].find(
        (each) => each.textContent === words,
      );
      expect(shown(control)).toBe(false);
    }
    expect(shown(panel.element.querySelector(".clock"))).toBe(true);
    expect(shown(panel.element.querySelector(".details"))).toBe(true);
  });

  it("panel: a delayed game's spectator sees no clock", () => {
    const { panel, shown } = watched(true);
    expect(shown(panel.element.querySelector(".clock"))).toBe(false);
  });

  it("panel: a player's panel still shows its actions and its clock", () => {
    const { table, host } = started({ delayed: true });
    expect(table.game.state.result).toBeNull();
    const panel = createPanel(
      document,
      () => undefined,
      () => undefined,
    );
    panel.update(matchOf(host), host.game);
    for (const part of panel.element.querySelectorAll(".actions, .facing, .clock")) {
      expect(part.closest("[hidden]")).toBeNull();
    }
  });
});
