// A lesson's or a diagram's position: each piece where it is set, with its hit points.
import { UNITS } from "@spirecrown/engine";
import { describe, expect, it } from "vitest";
import { position, unitAt } from "../src/diagram";

describe("diagram", () => {
  it("diagram: a piece can start with fewer hit points", () => {
    const state = position(
      [
        { side: "south", type: "assassin", tile: "f5", hp: 4 },
        { side: "south", type: "knight", tile: "f7" },
        { side: "north", type: "knight", tile: "f3" },
      ],
      "south",
    );
    expect(unitAt(state, "f5").hp).toBe(4);
    expect(unitAt(state, "f7").hp).toBe(UNITS.knight.hp);
    expect(unitAt(state, "f3").hp).toBe(UNITS.knight.hp);
  });
});
