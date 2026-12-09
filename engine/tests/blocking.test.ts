import { describe, expect, it } from "vitest";
import { apply, createGame, damage, hitChance, RuleError } from "../src/index";
import type { Direction, GameState, UnitState, UnitType } from "../src/index";
import {
  arena,
  attack,
  DEFAULT_TEAM,
  NORTH_SPARE,
  pass,
  play,
  playRolls,
  SOUTH_SPARE,
  unit,
} from "./helpers";

/** North's attacker n1 at (5,4), straight north of south's target s1 at (5,5). */
function faceOff(attacker: UnitType, target: UnitType, fields: Partial<UnitState> = {}): GameState {
  return arena([[attacker, 5, 4], NORTH_SPARE], [[target, 5, 5, fields], SOUTH_SPARE]);
}

const strike = attack("n1", 5, 5);

function knightChance(fields: Partial<UnitState>): number {
  return hitChance(faceOff("knight", "knight", fields), "n1", "s1");
}

/** A north Scout n1 and the south knight s1 it aims at, facing the way given. */
function shot(scout: [number, number], target: [number, number], facing: Direction): GameState {
  return arena(
    [["scout", ...scout], NORTH_SPARE],
    [["knight", ...target, { facing }], SOUTH_SPARE],
  );
}

function decayed(modifier: number, turns: number): number {
  const state = faceOff("knight", "knight", { blockModifier: modifier });
  const passes = Array.from({ length: turns }, () => pass);
  return unit(play(state, ...passes), "s1").blockModifier;
}

/** Each type that can block: its chance to be hit from the front and from the side. */
const CHANCES: [UnitType, number, number][] = [
  ["knight", 20, 60],
  ["scout", 40, 70],
  ["assassin", 30, 65],
  ["pyromancer", 67, 84],
  ["dragonspeaker-mage", 67, 84],
  ["dark-magic-witch", 80, 90],
  ["dragon-tyrant", 60, 80],
  ["berserker", 75, 88],
  ["beast-rider", 55, 78],
  ["furgon", 50, 75],
];

const NO_BLOCKING: UnitType[] = [
  "cleric",
  "enchantress",
  "mud-golem",
  "golem-ambusher",
  "frost-golem",
  "stone-golem",
  "poison-wisp",
];

describe("5. attacks: blocking", () => {
  it.each(NO_BLOCKING)("5.11: a %s, with no Blocking, cannot block", (type) => {
    const state = faceOff("knight", type);
    expect(hitChance(state, "n1", "s1")).toBe(100);
    expect(unit(play(state, strike), "s1").blockModifier).toBe(0);
  });

  it("5.11: a paralyzed unit cannot block", () => {
    const state = arena(
      [
        ["knight", 5, 4],
        ["frost-golem", 5, 2],
      ],
      [["knight", 5, 5], SOUTH_SPARE],
    );
    expect(hitChance(state, "n1", "s1")).toBe(20);
    expect(hitChance(play(state, attack("n2", 5, 5)), "n1", "s1")).toBe(100);
  });

  it("5.11: a focusing unit cannot block", () => {
    const state = arena(
      [["knight", 5, 4], NORTH_SPARE],
      [
        ["barrier-ward", 5, 5],
        ["knight", 5, 7],
      ],
      "south",
    );
    expect(hitChance(state, "n1", "s1")).toBe(0);
    expect(hitChance(play(state, attack("s1", 5, 7)), "n1", "s1")).toBe(100);
  });

  it("5.11: a poisoned unit can still block", () => {
    const state = arena(
      [
        ["knight", 5, 4],
        ["poison-wisp", 3, 5],
      ],
      [["knight", 5, 5], SOUTH_SPARE],
    );
    expect(hitChance(play(state, attack("n2", 3, 5)), "n1", "s1")).toBe(20);
  });

  it("5.12: the larger of the column gap and the row gap decides where an attack comes from", () => {
    expect(hitChance(shot([5, 1], [6, 5], "N"), "n1", "s1")).toBe(20);
    expect(hitChance(shot([5, 1], [6, 5], "W"), "n1", "s1")).toBe(60);
    expect(hitChance(shot([5, 1], [6, 5], "E"), "n1", "s1")).toBe(60);
    expect(hitChance(shot([5, 1], [6, 5], "S"), "n1", "s1")).toBe(100);

    expect(hitChance(shot([1, 4], [5, 5], "W"), "n1", "s1")).toBe(20);
    expect(hitChance(shot([1, 4], [5, 5], "N"), "n1", "s1")).toBe(60);
    expect(hitChance(shot([1, 4], [5, 5], "E"), "n1", "s1")).toBe(100);
  });

  it("5.13: an attack from the front or the side can be blocked, and one from the back cannot", () => {
    expect(knightChance({ facing: "N" })).toBe(20);
    expect(knightChance({ facing: "E" })).toBe(60);
    expect(knightChance({ facing: "W" })).toBe(60);
    expect(knightChance({ facing: "S" })).toBe(100);
  });

  it("5.13: on an exact diagonal an attack is from the back or the front, never the side", () => {
    expect(hitChance(shot([3, 3], [5, 5], "E"), "n1", "s1")).toBe(100);
    expect(hitChance(shot([3, 3], [5, 5], "S"), "n1", "s1")).toBe(100);
    expect(hitChance(shot([3, 3], [5, 5], "N"), "n1", "s1")).toBe(20);
    expect(hitChance(shot([3, 3], [5, 5], "W"), "n1", "s1")).toBe(20);
  });

  it.each(CHANCES)(
    "5.14: a %s is hit %i times in 100 from the front and %i from the side",
    (type, front, side) => {
      expect(hitChance(faceOff("knight", type, { facing: "N" }), "n1", "s1")).toBe(front);
      expect(hitChance(faceOff("knight", type, { facing: "E" }), "n1", "s1")).toBe(side);
    },
  );

  it("5.14: the modifier is added before the side's half is taken, rounded down", () => {
    expect(knightChance({ facing: "N", blockModifier: -15 })).toBe(35);
    expect(knightChance({ facing: "E", blockModifier: -15 })).toBe(68);
    expect(knightChance({ facing: "N", blockModifier: 10 })).toBe(10);
    expect(knightChance({ facing: "E", blockModifier: 10 })).toBe(55);
  });

  it("5.14: the chance to block is held between 0 and 100", () => {
    expect(knightChance({ facing: "N", blockModifier: 80 })).toBe(0);
    expect(knightChance({ facing: "N", blockModifier: -100 })).toBe(100);
    expect(knightChance({ facing: "E", blockModifier: -100 })).toBe(100);
    expect(knightChance({ facing: "S", blockModifier: 80 })).toBe(100);
  });

  it("5.15: the attack is blocked when the number drawn is below the chance to block", () => {
    const front = faceOff("knight", "knight");
    expect(unit(playRolls(front, strike, 79), "s1").hp).toBe(50);
    expect(unit(playRolls(front, strike, 80), "s1").hp).toBe(33);

    const side = faceOff("knight", "knight", { facing: "E" });
    expect(unit(playRolls(side, strike, 39), "s1").hp).toBe(50);
    expect(unit(playRolls(side, strike, 40), "s1").hp).toBe(33);
  });

  it("5.15: no number is drawn when the chance to block is 0 or 100", () => {
    const back = faceOff("knight", "knight", { facing: "S" });
    expect(unit(playRolls(back, strike), "s1").hp).toBe(33);

    const certain = faceOff("knight", "knight", { blockModifier: 20 });
    expect(unit(playRolls(certain, strike), "s1").hp).toBe(50);
  });

  it("5.15: an attack that needs a draw cannot be applied without one", () => {
    const state = faceOff("knight", "knight");
    expect(() => apply(state, strike)).toThrowError();
    expect(() => apply(state, strike)).not.toThrowError(RuleError);
  });

  it("5.15: each target of one attack gets its own draw", () => {
    const state = arena(
      [["beast-rider", 5, 3], NORTH_SPARE],
      [["knight", 5, 4], ["knight", 5, 5], SOUTH_SPARE],
    );
    const hit = playRolls(state, attack("n1", 5, 4), 90, 90);
    expect(unit(hit, "s1").hp).toBe(36);
    expect(unit(hit, "s2").hp).toBe(36);

    const blocked = playRolls(state, attack("n1", 5, 4), 10, 10);
    expect(unit(blocked, "s1").hp).toBe(50);
    expect(unit(blocked, "s2").hp).toBe(50);
  });

  it("5.16: a blocked attack does no damage, and a unit that blocks from the front stays put", () => {
    const { state, events } = apply(faceOff("knight", "knight"), strike, () => 0);
    expect(unit(state, "s1")).toMatchObject({ hp: 50, facing: "N" });
    expect(events).toContainEqual({ type: "block", unit: "s1" });
  });

  it("5.16: a unit that blocks from the side turns to face its attacker", () => {
    const fromNorth = playRolls(faceOff("knight", "knight", { facing: "E" }), strike, 0);
    expect(unit(fromNorth, "s1")).toMatchObject({ hp: 50, facing: "N" });

    const fromWest = playRolls(shot([1, 5], [5, 5], "S"), attack("n1", 5, 5), 0);
    expect(unit(fromWest, "s1")).toMatchObject({ hp: 50, facing: "W" });
  });

  it.each(["N", "W"] as const)(
    "5.16: a unit facing %s that blocks an attack from the north-west keeps its facing",
    (facing) => {
      const blocked = playRolls(shot([3, 3], [5, 5], facing), attack("n1", 5, 5), 0);
      expect(unit(blocked, "s1")).toMatchObject({ hp: 50, facing });
    },
  );

  it("5.17: every unit starts with a blocking modifier of 0", () => {
    const state = createGame({ north: DEFAULT_TEAM, south: DEFAULT_TEAM, first: "north" });
    expect(state.units).toHaveLength(20);
    for (const each of state.units) expect(each.blockModifier, each.id).toBe(0);
  });

  it("5.18: a hit from the front raises the modifier by the target's Blocking", () => {
    const hit = playRolls(faceOff("knight", "knight"), strike, 99);
    expect(unit(hit, "s1")).toMatchObject({ hp: 33, blockModifier: 80 });
    expect(hitChance(hit, "n1", "s1")).toBe(0);

    const scorched = playRolls(faceOff("knight", "pyromancer"), strike, 33);
    expect(unit(scorched, "s1")).toMatchObject({ hp: 8, blockModifier: 33 });
  });

  it("5.18: a hit from the side raises the modifier by the target's Blocking", () => {
    const hit = playRolls(faceOff("knight", "knight", { facing: "E" }), strike, 40);
    expect(unit(hit, "s1")).toMatchObject({ hp: 33, blockModifier: 80, facing: "E" });
  });

  it("5.18: a hit from behind leaves the modifier alone", () => {
    const hit = playRolls(faceOff("knight", "knight", { facing: "S" }), strike);
    expect(unit(hit, "s1")).toMatchObject({ hp: 33, blockModifier: 0 });
  });

  it("5.18: a block from the front lowers the modifier by 100 less the target's Blocking", () => {
    const blocked = playRolls(faceOff("knight", "knight"), strike, 0);
    expect(unit(blocked, "s1")).toMatchObject({ hp: 50, blockModifier: -20 });
    expect(hitChance(blocked, "n1", "s1")).toBe(40);

    const parried = playRolls(faceOff("knight", "pyromancer"), strike, 32);
    expect(unit(parried, "s1")).toMatchObject({ hp: 30, blockModifier: -67 });
  });

  it("5.18: a block from the side lowers the modifier by 200 less the target's Blocking", () => {
    const blocked = playRolls(faceOff("knight", "knight", { facing: "E" }), strike, 39);
    expect(unit(blocked, "s1")).toMatchObject({ hp: 50, blockModifier: -120 });

    const parried = playRolls(faceOff("knight", "pyromancer", { facing: "W" }), strike, 15);
    expect(unit(parried, "s1")).toMatchObject({ hp: 30, blockModifier: -167 });
  });

  it("5.19: at the end of every turn, either player's, each modifier is multiplied by 0.9", () => {
    expect(decayed(80, 1)).toBeCloseTo(72, 9);
    expect(decayed(80, 2)).toBeCloseTo(64.8, 9);
    expect(decayed(-20, 1)).toBeCloseTo(-18, 9);
    expect(decayed(10, 1)).toBeCloseTo(9, 9);
  });

  it("5.19: a modifier nearer to 0 than 2 becomes 0", () => {
    expect(Math.abs(decayed(1, 1))).toBe(0);
    expect(Math.abs(decayed(-1, 1))).toBe(0);
    expect(Math.abs(decayed(2, 2))).toBe(0);
  });

  it.each(["lightning-ward", "barrier-ward"] as const)(
    "5.20: a %s that is not focusing blocks every blockable attack",
    (ward) => {
      const state = faceOff("knight", ward);
      expect(hitChance(state, "n1", "s1")).toBe(0);

      const after = playRolls(state, strike);
      expect(unit(after, "s1")).toMatchObject({
        hp: unit(state, "s1").hp,
        blockModifier: 0,
        facing: null,
      });
    },
  );

  it("5.20: a ward blocks equally from every side", () => {
    const state = arena(
      [
        ["knight", 5, 4],
        ["berserker", 4, 5],
        ["mud-golem", 6, 5],
        ["scout", 5, 9],
      ],
      [["lightning-ward", 5, 5], SOUTH_SPARE],
    );
    for (const attacker of ["n1", "n2", "n3", "n4"]) {
      expect(hitChance(state, attacker, "s1"), attacker).toBe(0);
    }
  });

  // 22 × (100 − 18) / 100 = 18.04.
  it("5.20: for a ward a hit adds nothing to the modifier and a block takes nothing from it", () => {
    const state = faceOff("knight", "lightning-ward", { blockModifier: -30 });
    expect(hitChance(state, "n1", "s1")).toBe(30);
    expect(unit(playRolls(state, strike, 70), "s1")).toMatchObject({ hp: 38, blockModifier: -30 });
    expect(unit(playRolls(state, strike, 69), "s1")).toMatchObject({ hp: 56, blockModifier: -30 });
  });

  it("5.21: the damage and the chance to hit can be read before the attack is made", () => {
    const state = faceOff("knight", "knight");
    const before = structuredClone(state);
    expect(damage(state, "n1", "s1")).toBe(17);
    expect(hitChance(state, "n1", "s1")).toBe(20);
    expect(state).toEqual(before);
  });
});

describe("a unit that cannot block", () => {
  it("5.18: a hit on a unit that cannot block leaves its modifier unchanged", () => {
    const state = arena(
      [["knight", 5, 4], ["frost-golem", 5, 2], NORTH_SPARE],
      [["knight", 5, 5], SOUTH_SPARE],
    );
    const hit = play(state, attack("n2", 5, 5), pass, attack("n1", 5, 5));
    expect(unit(hit, "s1").blockModifier).toBe(0);
  });
});
