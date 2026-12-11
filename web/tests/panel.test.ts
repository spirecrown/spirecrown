import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { Match } from "../src/match";
import { createPanel, seatText, turnText } from "../src/panel";
import { KNIGHT, newMatch, unitOf } from "./helpers";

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
    const doc = new JSDOM("<!doctype html><body></body>").window.document;
    const panel = createPanel(
      doc,
      () => {},
      () => {},
    );
    const endTurn = () =>
      [...panel.element.querySelectorAll("button")].find((each) => each.textContent === "End turn");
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
  /** A panel in a fresh document, its rose of facing buttons, and the letters on them in order. */
  function withRose() {
    const { window } = new JSDOM("<!doctype html><body></body>");
    const panel = createPanel(
      window.document,
      () => {},
      () => {},
    );
    const rose = panel.element.querySelector(".rose");
    if (!rose) throw new Error("the panel has no rose");
    const letters = () => [...rose.querySelectorAll("button")].map((each) => each.textContent);
    return { window, panel, rose, letters };
  }

  // Own-side-down plan, test 13. Decision: "The facing buttons in the panel follow the rose. From
  // South's seat they run W, N, S, E (top left, top right, bottom left, bottom right), as today.
  // From North's seat they run E, S, N, W. The buttons are reordered in the DOM".
  it("panel: the facing buttons sit in the rose's order from the seat", () => {
    const { panel, letters } = withRose();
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
    const { window, panel, rose } = withRose();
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
    const { match } = newMatch(KNIGHT, KNIGHT, "south");
    expect(seatText(match)).toBe("The board turns so South's side is nearest you.");
  });
});

describe("panel: the unit details", () => {
  // Plan, what the player sees: "Block 80%" while the modifier is 0; after a hit from the front by a
  // Knight, "Block 80%, modifier +80"; after the turn ends, "+72"; after a block from the side,
  // "−120".
  it("panel: a chosen unit's Block line shows its blocking modifier", () => {
    const doc = new JSDOM("<!doctype html><body></body>").window.document;
    const panel = createPanel(
      doc,
      () => {},
      () => {},
    );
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
