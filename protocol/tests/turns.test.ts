import { createGame, DEFAULT_TEAM, turnTimeLimit } from "@spirecrown/engine";
import { describe, expect, it } from "vitest";
import { turnLimit } from "../src/index";

describe("turnLimit", () => {
  it("turnLimit: Standard is the rules' limit and Long three times it", () => {
    const state = createGame({ north: DEFAULT_TEAM, south: DEFAULT_TEAM, first: "north" });
    expect(turnLimit(state, "standard")).toBe(turnTimeLimit(state));
    expect(turnLimit(state, "long")).toBe(turnTimeLimit(state) * 3);
  });
});
