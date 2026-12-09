import { describe, expect, it } from "vitest";
import { apply } from "../src/index";
import type { Command, GameState, UnitState, UnitType } from "../src/index";
import {
  arena,
  attack,
  expectRefused,
  face,
  move,
  NORTH_SPARE,
  pass,
  play,
  playRolls,
  SOUTH_SPARE,
  unit,
} from "./helpers";

/** North's unit n1 at (5,4) with nothing near it. */
function lone(type: UnitType, fields: Partial<UnitState> = {}): GameState {
  return arena([[type, 5, 4, fields], NORTH_SPARE], [SOUTH_SPARE]);
}

/**
 * The wait n1 has once its turn is over. It moves one tile south, attacks the empty tile
 * `reach` tiles north of where it then stands, or does both.
 */
function waitAfter(type: UnitType, did: "both" | "moved" | "attacked", reach: number): number {
  const commands: Command[] = [];
  if (did !== "attacked") commands.push(move("n1", 5, 5));
  if (did !== "moved") commands.push(attack("n1", 5, (did === "attacked" ? 4 : 5) - reach));
  return unit(play(lone(type), ...commands, pass), "n1").wait;
}

/** Type, the reach of its test attack, and its wait after both, a move, and an attack. */
const WAITS: [UnitType, number, number, number, number][] = [
  ["knight", 1, 1, 0, 1],
  ["scout", 1, 2, 1, 1],
  ["pyromancer", 3, 3, 1, 2],
  ["cleric", 0, 5, 2, 3],
];

/** A north Berserker n1 beside the south knight s1. */
function brawl(fields: Partial<UnitState>): GameState {
  return arena([["berserker", 5, 4], NORTH_SPARE], [["knight", 5, 5, fields], SOUTH_SPARE]);
}

describe("6. recovery", () => {
  it("6.1: after acting, a unit sits out as many of its owner's turns as its wait", () => {
    const third = play(lone("knight"), attack("n1", 5, 3), pass, pass);
    expect(third.toMove).toBe("north");
    expect(unit(third, "n1").wait).toBe(1);
    expectRefused(() => apply(third, move("n1", 5, 5)), "3.7");

    const fifth = play(third, pass, pass);
    expect(unit(fifth, "n1").wait).toBe(0);
    expect(unit(play(fifth, move("n1", 5, 5)), "n1")).toMatchObject({ x: 5, y: 5 });
  });

  it.each(WAITS)("6.2: a %s that moved and attacked waits its Recovery", (type, reach, both) => {
    expect(waitAfter(type, "both", reach)).toBe(both);
  });

  it.each(WAITS)(
    "6.2: a %s that only moved waits half its Recovery, rounded down",
    (type, reach, _both, moved) => {
      expect(waitAfter(type, "moved", reach)).toBe(moved);
    },
  );

  it.each(WAITS)(
    "6.2: a %s that only attacked waits half its Recovery, rounded up",
    (type, reach, _both, _moved, attacked) => {
      expect(waitAfter(type, "attacked", reach)).toBe(attacked);
    },
  );

  it("6.2: a unit that only changed direction, or did nothing, does not wait", () => {
    expect(unit(play(lone("pyromancer"), face("n1", "E")), "n1").wait).toBe(0);
    expect(unit(play(lone("pyromancer"), pass), "n1").wait).toBe(0);
  });

  it("6.3: an immobile unit waits its full Recovery after attacking", () => {
    const struck = play(lone("lightning-ward"), attack("n1", 5, 5));
    expect(struck.toMove).toBe("south");
    expect(unit(struck, "n1").wait).toBe(4);

    const shielded = play(lone("barrier-ward"), attack("n1", 5, 4));
    expect(shielded.toMove).toBe("south");
    expect(unit(shielded, "n1").wait).toBe(2);
  });

  it("6.4: a wait counts down at the end of its owner's turns only", () => {
    const first = lone("knight", { wait: 2 });
    const second = play(first, pass);
    expect(unit(second, "n1").wait).toBe(1);
    const third = play(second, pass);
    expect(unit(third, "n1").wait).toBe(1);
    const fourth = play(third, pass);
    expect(unit(fourth, "n1").wait).toBe(0);
    expect(unit(play(fourth, pass), "n1").wait).toBe(0);
  });

  it("6.4: the unit that acted takes its new wait and does not count it down that turn", () => {
    const state = arena(
      [
        ["pyromancer", 5, 4],
        ["scout", 8, 0, { wait: 2 }],
        ["knight", 2, 0],
      ],
      [SOUTH_SPARE],
    );
    const second = play(state, move("n1", 5, 5), attack("n1", 5, 2), pass);
    expect(unit(second, "n1").wait).toBe(3);
    expect(unit(second, "n2").wait).toBe(1);
  });

  it("6.5: a stun adds 1 turn to the target's wait (9.11)", () => {
    const { state: fresh, events } = apply(brawl({ facing: "S" }), attack("n1", 5, 5));
    expect(unit(fresh, "s1")).toMatchObject({ hp: 33, wait: 1 });
    expect(events).toContainEqual({ type: "stun", unit: "s1" });

    const waiting = play(brawl({ facing: "S", wait: 2 }), attack("n1", 5, 5));
    expect(unit(waiting, "s1").wait).toBe(3);
  });

  it("6.5: a stunned unit sits out its owner's next turn", () => {
    const second = play(brawl({ facing: "S" }), attack("n1", 5, 5), pass);
    expect(second.toMove).toBe("south");
    expectRefused(() => apply(second, move("s1", 5, 6)), "3.7");
    expect(unit(play(second, pass), "s1").wait).toBe(0);
  });

  it("6.5: a blocked attack does not stun (9.11)", () => {
    const blocked = playRolls(brawl({}), attack("n1", 5, 5), 0);
    expect(unit(blocked, "s1")).toMatchObject({ hp: 50, wait: 0 });

    const hit = playRolls(brawl({}), attack("n1", 5, 5), 99);
    expect(unit(hit, "s1")).toMatchObject({ hp: 33, wait: 1 });
  });
});
