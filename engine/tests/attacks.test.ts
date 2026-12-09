import { describe, expect, it } from "vitest";
import { aimsAtSelf, apply, attackArea, effects, forecast, hitChance } from "../src/index";
import type { Direction, GameState, UnitType } from "../src/index";
import type { Piece } from "./helpers";
import { arena, attack, expectRefused, NORTH_SPARE, play, SOUTH_SPARE, unit } from "./helpers";

/** A north Scout n1 at (5,5) and south Clerics s1, s2, ... on the tiles given. */
function archery(...clerics: [number, number][]): GameState {
  return arena(
    [["scout", 5, 5], NORTH_SPARE],
    [...clerics.map(([x, y]): Piece => ["cleric", x, y]), SOUTH_SPARE],
  );
}

function facingAfterAttack(attacker: Piece, x: number, y: number): Direction | null {
  const state = arena([attacker, NORTH_SPARE], [SOUTH_SPARE]);
  return unit(play(state, attack("n1", x, y)), "n1").facing;
}

/** The chance that n1, north of it, hits a south knight that faces north. */
function chanceFromTheFront(type: UnitType, y: number): number {
  const state = arena([[type, 5, y], NORTH_SPARE], [["knight", 5, 5], SOUTH_SPARE]);
  return hitChance(state, "n1", "s1");
}

const BLOCKABLE: [UnitType, number][] = [
  ["knight", 4],
  ["assassin", 4],
  ["mud-golem", 4],
  ["berserker", 4],
  ["beast-rider", 4],
  ["scout", 1],
  ["golem-ambusher", 1],
];

const UNBLOCKABLE: [UnitType, number][] = [
  ["pyromancer", 3],
  ["dragonspeaker-mage", 3],
  ["dark-magic-witch", 3],
  ["lightning-ward", 3],
  ["dragon-tyrant", 3],
];

const FOCUS: [UnitType, number][] = [
  ["enchantress", 3],
  ["frost-golem", 3],
  ["barrier-ward", 3],
  ["stone-golem", 4],
  ["poison-wisp", 3],
];

describe("5. attacks: targeting and kinds", () => {
  it("5.1: an attack may be aimed at an empty tile", () => {
    const state = arena([["knight", 5, 5]], [SOUTH_SPARE]);
    const after = play(state, attack("n1", 6, 5));
    expect(after.acted).toEqual({ unit: "n1", moved: false, attacked: true });
    expect(unit(after, "n1").hp).toBe(50);
    expect(unit(after, "s1").hp).toBe(50);
  });

  it("5.1: an attack cannot be aimed outside its reach", () => {
    const state = arena([["knight", 5, 5]], [["knight", 5, 7], SOUTH_SPARE]);
    expectRefused(() => apply(state, attack("n1", 5, 7)), "5.1");
    expectRefused(() => apply(state, attack("n1", 6, 6)), "5.1");
  });

  it("5.2: an attack hurts the attacker's own team as well", () => {
    const state = arena(
      [
        ["pyromancer", 5, 2],
        ["cleric", 5, 4],
      ],
      [["cleric", 5, 6], SOUTH_SPARE],
    );
    const after = play(state, attack("n1", 5, 5));
    expect(unit(after, "n2").hp).toBe(9);
    expect(unit(after, "s1").hp).toBe(9);
  });

  it("5.2: an attack aimed at the attacker's own tile hurts the attacker", () => {
    const state = arena([["pyromancer", 5, 2], NORTH_SPARE], [SOUTH_SPARE]);
    expect(unit(play(state, attack("n1", 5, 2)), "n1").hp).toBe(15);
  });

  it("5.2: the Cleric's heal reaches only its own team", () => {
    const state = arena(
      [
        ["cleric", 5, 2],
        ["knight", 5, 3, { hp: 20 }],
      ],
      [["knight", 5, 4, { hp: 20 }], SOUTH_SPARE],
    );
    const after = play(state, attack("n1", 5, 2));
    expect(unit(after, "n2").hp).toBe(32);
    expect(unit(after, "s1").hp).toBe(20);
  });

  it("5.3: after attacking a tile, the attacker faces it", () => {
    expect(facingAfterAttack(["knight", 5, 5], 4, 5)).toBe("W");
    expect(facingAfterAttack(["knight", 5, 5], 5, 4)).toBe("N");
    expect(facingAfterAttack(["pyromancer", 5, 5], 7, 6)).toBe("E");
    expect(facingAfterAttack(["pyromancer", 5, 5], 4, 3)).toBe("N");
  });

  it("5.3: an attacker aiming along an exact diagonal keeps a facing that points that way", () => {
    expect(facingAfterAttack(["pyromancer", 5, 5, { facing: "S" }], 6, 6)).toBe("S");
    expect(facingAfterAttack(["pyromancer", 5, 5, { facing: "E" }], 6, 6)).toBe("E");
    expect(facingAfterAttack(["pyromancer", 5, 5, { facing: "N" }], 4, 4)).toBe("N");
    expect(facingAfterAttack(["pyromancer", 5, 5, { facing: "W" }], 4, 4)).toBe("W");
  });

  it("5.4: the Scout's arrow hits the first unit on its line, friend or enemy", () => {
    const state = arena(
      [
        ["scout", 5, 1],
        ["cleric", 5, 3],
      ],
      [["cleric", 5, 6], SOUTH_SPARE],
    );
    const after = play(state, attack("n1", 5, 6));
    expect(unit(after, "n2").hp).toBe(6);
    expect(unit(after, "s1").hp).toBe(24);
  });

  it("5.4: the Dragon Tyrant's fireball hits the first unit on its line, friend or enemy", () => {
    const state = arena(
      [["dragon-tyrant", 5, 2], ["mud-golem", 5, 3], NORTH_SPARE],
      [["cleric", 5, 4], SOUTH_SPARE],
    );
    const after = play(state, attack("n1", 5, 3));
    expect(unit(after, "n2").hp).toBe(32);
    expect(unit(after, "s1").hp).toBe(24);
  });

  it("5.4: no other attack needs a clear line", () => {
    const state = arena(
      [
        ["golem-ambusher", 5, 1],
        ["cleric", 5, 3],
      ],
      [["cleric", 5, 5], SOUTH_SPARE],
    );
    const after = play(state, attack("n1", 5, 5));
    expect(unit(after, "n2").hp).toBe(24);
    expect(unit(after, "s1").hp).toBe(4);
  });

  it("5.5: the Dragon Tyrant fires only along a row or column", () => {
    const state = arena([["dragon-tyrant", 5, 5], NORTH_SPARE], [["cleric", 6, 6], SOUTH_SPARE]);
    expectRefused(() => apply(state, attack("n1", 6, 6)), "5.1");
  });

  it("5.5: the Scout may aim off its row and column", () => {
    const after = play(archery([8, 7]), attack("n1", 8, 7));
    expect(unit(after, "s1").hp).toBe(6);
  });

  it("5.5: the arrow stops at the tile it is aimed at", () => {
    const after = play(archery([5, 8]), attack("n1", 5, 7));
    expect(unit(after, "s1").hp).toBe(24);
  });

  it("5.5: the Scout cannot aim past distance 6", () => {
    const state = archery([9, 8]);
    expectRefused(() => apply(state, attack("n1", 9, 8)), "5.1");
  });

  it("5.6: a unit whose tile the line crosses takes the arrow", () => {
    const after = play(archery([6, 6], [7, 7]), attack("n1", 7, 7));
    expect(unit(after, "s1").hp).toBe(6);
    expect(unit(after, "s2").hp).toBe(24);
  });

  it("5.6: a tile the line only touches at a corner is not crossed", () => {
    const after = play(archery([6, 5], [5, 6], [7, 7]), attack("n1", 7, 7));
    expect(unit(after, "s1").hp).toBe(24);
    expect(unit(after, "s2").hp).toBe(24);
    expect(unit(after, "s3").hp).toBe(6);
  });

  // The line from (5,5) to (7,6) crosses (6,5), then (6,6), and never enters (5,6) or (7,5).
  it("5.6: a line two columns over and one row down crosses the nearer tile first", () => {
    const nearer = play(archery([6, 5], [6, 6], [7, 6]), attack("n1", 7, 6));
    expect(unit(nearer, "s1").hp).toBe(6);
    expect(unit(nearer, "s2").hp).toBe(24);
    expect(unit(nearer, "s3").hp).toBe(24);

    const farther = play(archery([6, 6], [7, 6]), attack("n1", 7, 6));
    expect(unit(farther, "s1").hp).toBe(6);
    expect(unit(farther, "s2").hp).toBe(24);

    const beside = play(archery([5, 6], [7, 5], [7, 6]), attack("n1", 7, 6));
    expect(unit(beside, "s1").hp).toBe(24);
    expect(unit(beside, "s2").hp).toBe(24);
    expect(unit(beside, "s3").hp).toBe(6);
  });

  it.each(BLOCKABLE)("5.7: the attack of a %s can be blocked", (type, y) => {
    expect(chanceFromTheFront(type, y)).toBe(20);
  });

  it.each(UNBLOCKABLE)("5.8: the attack of a %s cannot be blocked", (type, y) => {
    expect(chanceFromTheFront(type, y)).toBe(100);
  });

  it("5.8: an unblockable attack draws no number", () => {
    const state = arena([["pyromancer", 5, 3], NORTH_SPARE], [["knight", 5, 5], SOUTH_SPARE]);
    expect(unit(play(state, attack("n1", 5, 5)), "s1").hp).toBe(39);
  });

  it.each(FOCUS)("5.9: the focus spell of a %s always takes effect", (type, y) => {
    expect(chanceFromTheFront(type, y)).toBe(100);
  });

  it("5.9: a focus spell passes through a Barrier", () => {
    const state = arena(
      [["barrier-ward", 5, 2], ["knight", 5, 4], NORTH_SPARE],
      [["frost-golem", 5, 7], SOUTH_SPARE],
    );
    const shielded = play(state, attack("n1", 5, 4));
    expect(hitChance(shielded, "s1", "n2")).toBe(100);

    const frozen = play(shielded, attack("s1", 5, 4));
    expect(effects(frozen, "n2")).toMatchObject({ barriered: true, paralyzed: true });
  });

  // The Golem's armor ends when the fire hurts it, but the knight's damage is worked out with
  // the armor still on: 15 × (100 − 55) / 100 = 6.75. The Golem takes 15 × (100 − 60) / 100.
  it("5.10: every result is worked out from the board as it stood before the attack", () => {
    const state = arena(
      [["stone-golem", 5, 4], ["knight", 4, 4], NORTH_SPARE],
      [["pyromancer", 4, 6], SOUTH_SPARE],
    );
    const armored = play(state, attack("n1", 5, 4));
    expect(effects(armored, "n2").armorBonus).toBe(30);

    const burned = play(armored, attack("s1", 4, 4));
    expect(unit(burned, "n2").hp).toBe(43);
    expect(unit(burned, "n1").hp).toBe(54);
    expect(effects(burned, "n1").focusing).toBe(false);
    expect(effects(burned, "n2").armorBonus).toBe(0);
  });
});

describe("section 9 attacks table: the area queries", () => {
  it("9: a Pyromancer's area is the tile aimed at and its 4 neighbors", () => {
    const state = arena([["pyromancer", 5, 3], NORTH_SPARE], [SOUTH_SPARE]);
    expect(attackArea(state, "n1", { x: 5, y: 5 })).toEqual([
      { x: 5, y: 5 },
      { x: 5, y: 4 },
      { x: 6, y: 5 },
      { x: 5, y: 6 },
      { x: 4, y: 5 },
    ]);
  });

  it("9: the Scout's arrow reaches only the first unit on its line", () => {
    const state = archery([5, 6], [5, 7]);
    const [hit, ...rest] = forecast(state, "n1", { x: 5, y: 7 });
    expect(hit).toEqual({ unit: "s1", chance: hitChance(state, "n1", "s1"), damage: 18, heal: 0 });
    expect(rest).toEqual([]);
  });

  it("9.3: the Cleric's heal is aimed at itself and forecasts what it restores to each unit", () => {
    const state = arena(
      [
        ["cleric", 5, 3],
        ["knight", 8, 0, { hp: 44 }],
      ],
      [SOUTH_SPARE],
    );
    expect(aimsAtSelf(state, "n1")).toBe(true);
    expect(aimsAtSelf(state, "n2")).toBe(false);
    expect(forecast(state, "n1", { x: 5, y: 3 }).map(({ unit, heal }) => [unit, heal])).toEqual([
      ["n1", 0],
      ["n2", 6],
    ]);
  });
});

describe("rule 5.21: the forecast", () => {
  it("9.13: a Summon forecasts no unit, since it touches none", () => {
    const state = arena([["furgon", 5, 3], NORTH_SPARE], [["knight", 5, 4], SOUTH_SPARE]);
    expect(forecast(state, "n1", { x: 5, y: 4 })).toEqual([]);
  });

  it("9.14: a focus spell's forecast leaves out the Shrubs it reaches", () => {
    const state = arena(
      [["enchantress", 5, 3], NORTH_SPARE],
      [["knight", 5, 4], ["knight", 6, 3, { type: "shrub", facing: null }], SOUTH_SPARE],
    );
    expect(forecast(state, "n1", { x: 5, y: 3 }).map(({ unit }) => unit)).toEqual(["s1"]);
  });
});
