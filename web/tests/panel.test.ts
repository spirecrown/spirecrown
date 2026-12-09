import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { createPanel, turnText } from "../src/panel";
import { KNIGHT, newMatch } from "./helpers";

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
