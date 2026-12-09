import { describe, expect, it } from "vitest";
import { apply, createGame, turnTimeLimit } from "../src/index";
import type { GameState } from "../src/index";
import { arena, attack, DEFAULT_TEAM, has, move, pass, play, timeout } from "./helpers";

/** North's knight n1 stands behind south's knight s1, which one hit destroys. */
function oneHitAway(spareNorth: boolean): GameState {
  return arena(
    spareNorth
      ? [
          ["knight", 5, 4],
          ["knight", 8, 0],
        ]
      : [["knight", 5, 4]],
    [
      ["knight", 5, 5, { facing: "S", hp: 1 }],
      ["knight", 2, 10],
    ],
  );
}

describe("3. the turn timer", () => {
  it("3.16: each player's first turn has a limit of 300 seconds", () => {
    const first = createGame({ north: DEFAULT_TEAM, south: DEFAULT_TEAM, first: "north" });
    expect(turnTimeLimit(first)).toBe(300);
    expect(turnTimeLimit(play(first, pass))).toBe(300);
  });

  it("3.15: ten against ten gives 120 seconds", () => {
    const first = createGame({ north: DEFAULT_TEAM, south: DEFAULT_TEAM, first: "north" });
    expect(turnTimeLimit(play(first, pass, pass))).toBe(120);
  });

  // Two against two: i = 4. With one unit lost c = 2, and 120 × (2 + 4 − 2) / (8 − 2) = 80.
  it("3.15: the limit falls as units are lost", () => {
    const third = play(oneHitAway(true), pass, pass);
    expect(turnTimeLimit(third)).toBe(120);

    const fourth = play(third, attack("n1", 5, 5), pass);
    expect(has(fourth, "s1")).toBe(false);
    expect(turnTimeLimit(fourth)).toBe(80);
  });

  // One against two: i = 2. With one unit each c = 1, and 120 × (1 + 2 − 2) / (4 − 2) = 60.
  it("3.15: one against one gives 60 seconds", () => {
    const third = play(oneHitAway(false), pass, pass);
    expect(turnTimeLimit(third)).toBe(120);

    const fourth = play(third, attack("n1", 5, 5), pass);
    expect(fourth.result).toBeNull();
    expect(turnTimeLimit(fourth)).toBe(60);
  });

  it("3.15: Shrubs are not counted", () => {
    const state = arena(
      [
        ["furgon", 5, 2],
        ["knight", 8, 0],
      ],
      [
        ["knight", 5, 8],
        ["knight", 2, 10],
      ],
    );
    const fourth = play(state, pass, pass, attack("n1", 5, 2), pass);
    expect(fourth.units).toHaveLength(8);
    expect(turnTimeLimit(fourth)).toBe(120);
  });

  it("3.17: when time runs out after a command, the turn ends", () => {
    const state = play(oneHitAway(true), move("n2", 8, 1));
    const { state: after, events } = apply(state, timeout);
    expect(after).toMatchObject({ toMove: "south", turn: 2, result: null });
    expect(events).toContainEqual({ type: "turn-end", side: "north" });
  });

  it("3.17: when time runs out with no command given, the player surrenders", () => {
    const { state: after } = apply(oneHitAway(true), timeout);
    expect(after.result).toEqual({ kind: "win", winner: "south", by: "surrender" });
  });
});
