import { describe, expect, it } from "vitest";
import {
  apply,
  attackableTiles,
  canSpecial,
  createGame,
  damage,
  effects,
  hitChance,
  movableTiles,
  UNITS,
} from "../src/index";
import type { AttackKind, GameState, UnitState, UnitType } from "../src/index";
import type { Piece } from "./helpers";
import {
  arena,
  attack,
  expectRefused,
  expectTiles,
  face,
  formation,
  has,
  holds,
  move,
  NORTH_SPARE,
  pass,
  play,
  playRolls,
  ring,
  shrubTiles,
  SOUTH_SPARE,
  special,
  tiles,
  unit,
} from "./helpers";

/** Type, Hit Points, Power, Armor, Blocking, Recovery, Movement, teleports, kind of attack. */
const STATS: [UnitType, number, number, number, number, number, number, boolean, AttackKind][] = [
  ["knight", 50, 22, 25, 80, 1, 3, false, "blockable"],
  ["scout", 40, 18, 8, 60, 2, 4, false, "blockable"],
  ["assassin", 35, 18, 12, 70, 1, 4, false, "blockable"],
  ["cleric", 24, 12, 0, 0, 5, 3, false, "heal"],
  ["pyromancer", 30, 15, 0, 33, 3, 3, false, "unblockable"],
  ["enchantress", 35, 0, 0, 0, 3, 3, false, "focus"],
  ["dragonspeaker-mage", 30, 15, 0, 33, 3, 3, false, "unblockable"],
  ["dark-magic-witch", 28, 24, 0, 20, 3, 3, false, "unblockable"],
  ["lightning-ward", 56, 30, 18, 100, 4, 0, false, "unblockable"],
  ["barrier-ward", 32, 0, 0, 100, 2, 0, false, "focus"],
  ["mud-golem", 60, 20, 0, 0, 2, 5, true, "blockable"],
  ["golem-ambusher", 60, 20, 0, 0, 3, 2, false, "blockable"],
  ["frost-golem", 60, 0, 0, 0, 2, 2, false, "focus"],
  ["stone-golem", 60, 0, 30, 0, 4, 2, false, "focus"],
  ["dragon-tyrant", 68, 28, 16, 40, 3, 4, true, "unblockable"],
  ["berserker", 42, 22, 0, 25, 1, 3, false, "blockable"],
  ["beast-rider", 38, 19, 15, 45, 1, 4, false, "blockable"],
  ["poison-wisp", 30, 4, 0, 0, 2, 6, true, "focus"],
  ["furgon", 48, 0, 0, 50, 1, 3, false, "summon"],
  ["shrub", 0, 0, 0, 0, 0, 0, false, "none"],
];

/** North's unit n1 alone at (5,5). */
function alone(type: UnitType): GameState {
  return arena([[type, 5, 5]], [SOUTH_SPARE]);
}

const ADJACENT = tiles([5, 4], [6, 5], [5, 6], [4, 5]);

/** A north Furgon n1 at (5,4) that has grown Shrubs around (5,6); it is still north's turn. */
function grove(south: Piece[], north: Piece[] = []): GameState {
  const state = arena([["furgon", 5, 4], NORTH_SPARE, ...north], [...south, SOUTH_SPARE]);
  return play(state, attack("n1", 5, 6));
}

const GROVE = tiles([5, 6], [5, 5], [4, 6], [6, 6], [5, 7]);

/** A lone north Assassin n1 at (5,5) with the Hit Points given. */
function desperate(hp: number, south: Piece[], north: Piece[] = []): GameState {
  return arena(
    [["assassin", 5, 5, { hp }], NORTH_SPARE, ...north],
    [...south, SOUTH_SPARE],
    "south",
  );
}

/** The Power n1, n2, ... attack with, read as their damage to the armorless Cleric s1. */
function powers(state: GameState, count: number): number[] {
  return Array.from({ length: count }, (_, index) => damage(state, `n${index + 1}`, "s1"));
}

function bonuses(state: GameState, count: number): number[] {
  return Array.from({ length: count }, (_, index) => effects(state, `n${index + 1}`).powerBonus);
}

/** North's units side by side on row 2, a south Cleric s1, and a south knight s2 at (4,1). */
function dragonspeak(north: [UnitType, Partial<UnitState>?][]): GameState {
  return arena(
    north.map(([type, fields = {}], index): Piece => [type, 2 + 2 * index, 2, fields]),
    [
      ["cleric", 5, 8],
      ["knight", 4, 1],
    ],
    "south",
  );
}

/**
 * A north Furgon n1 at (5,2) inside a ring of its own Shrubs. South's knight s1 has just
 * destroyed north's knight n2, and it is north's turn. South's s2 is a knight at (8,7) and
 * s3 a Lightning Ward at (2,8).
 */
function ringed(): GameState {
  const state = arena(
    [
      ["furgon", 5, 2],
      ["knight", 2, 2, { hp: 1 }],
    ],
    [
      ["knight", 2, 1],
      ["knight", 8, 7],
      ["lightning-ward", 2, 8],
    ],
  );
  return play(state, attack("n1", 5, 2), pass, attack("s1", 2, 2), pass);
}

/** South's knight s1 destroys a north unit n2 while north's Furgon n1 still has a wait. */
function bereaved(victim: UnitType, killer: Piece): GameState {
  const state = arena(
    [
      ["furgon", 5, 2, { wait: 3 }],
      [victim, 2, 2, { hp: 1 }],
      ["knight", 8, 0],
    ],
    [killer, SOUTH_SPARE],
    "south",
  );
  return play(state, attack("s1", 2, 2));
}

describe("9. units", () => {
  it.each(STATS)(
    "9: the stats of a %s",
    (type, hp, power, armor, blocking, recovery, movement, teleports, kind) => {
      expect(UNITS[type]).toEqual({
        hp,
        power,
        armor,
        blocking,
        recovery,
        movement,
        teleports,
        attack: kind,
      });
    },
  );

  it("9: every unit starts with its type's Hit Points", () => {
    for (const [type, hp] of STATS.slice(0, 19)) {
      const north = formation([type, "cleric"]);
      const state = createGame({ north, south: formation(["knight"]), first: "north" });
      expect(unit(state, "n1").hp, type).toBe(hp);
    }
  });

  it.each(["knight", "mud-golem", "berserker"] as const)(
    "9: a %s attacks one adjacent tile",
    (type) => {
      expectTiles(attackableTiles(alone(type), "n1"), ADJACENT);
    },
  );

  it.each(["assassin", "cleric", "enchantress", "poison-wisp"] as const)(
    "9: a %s has no choice of target",
    (type) => {
      expect(attackableTiles(alone(type), "n1")).toEqual([]);
    },
  );

  it.each(["pyromancer", "dragonspeaker-mage"] as const)(
    "9: a %s aims at a tile within distance 3, its own included",
    (type) => {
      expectTiles(attackableTiles(alone(type), "n1"), ring(5, 5, 0, 3));
    },
  );

  it("9: a Golem Ambusher aims at a tile at distance 4 or 5", () => {
    expectTiles(attackableTiles(alone("golem-ambusher"), "n1"), ring(5, 5, 4, 5));
  });

  it("9: a Stone Golem aims at its own tile or an adjacent one", () => {
    expectTiles(attackableTiles(alone("stone-golem"), "n1"), ring(5, 5, 0, 1));
  });

  it("9: a Furgon aims at a tile within distance 2, its own included", () => {
    expectTiles(attackableTiles(alone("furgon"), "n1"), ring(5, 5, 0, 2));
  });

  it("9: a Scout aims at a tile within distance 6", () => {
    const reach = attackableTiles(alone("scout"), "n1");
    for (const near of tiles([5, 4], [8, 8], [0, 4], [5, 10])) expect(reach).toContainEqual(near);
    for (const far of tiles([9, 8], [0, 3], [1, 2])) expect(reach).not.toContainEqual(far);
  });

  it("9: a Lightning Ward aims at a tile within distance 3", () => {
    const state = arena([["lightning-ward", 5, 5], NORTH_SPARE], [SOUTH_SPARE]);
    const reach = attackableTiles(state, "n1");
    for (const near of tiles([5, 4], [5, 2], [7, 4], [4, 7])) expect(reach).toContainEqual(near);
    for (const far of tiles([5, 1], [7, 3], [9, 5])) expect(reach).not.toContainEqual(far);
  });

  it.each(["dark-magic-witch", "dragon-tyrant", "beast-rider"] as const)(
    "9: a %s aims along one of the 4 straight lines",
    (type) => {
      const reach = attackableTiles(alone(type), "n1");
      for (const near of ADJACENT) expect(reach).toContainEqual(near);
      for (const off of tiles([6, 6], [4, 4], [7, 6])) expect(reach).not.toContainEqual(off);
    },
  );

  it("9: a Barrier Ward aims at a unit within distance 6, or at itself", () => {
    const state = arena(
      [
        ["barrier-ward", 5, 2],
        ["knight", 5, 8],
        ["cleric", 5, 9],
      ],
      [SOUTH_SPARE],
    );
    const reach = attackableTiles(state, "n1");
    expect(reach).toContainEqual({ x: 5, y: 2 });
    expect(reach).toContainEqual({ x: 5, y: 8 });
    expect(reach).not.toContainEqual({ x: 5, y: 9 });

    expect(effects(play(state, attack("n1", 5, 8)), "n2").barriered).toBe(true);
    expectRefused(() => apply(state, attack("n1", 5, 9)), "5.1");
  });

  it("9: a Frost Golem aims at a unit within distance 4", () => {
    const state = arena(
      [["frost-golem", 5, 4]],
      [
        ["knight", 5, 8],
        ["knight", 5, 9],
      ],
    );
    const reach = attackableTiles(state, "n1");
    expect(reach).toContainEqual({ x: 5, y: 8 });
    expect(reach).not.toContainEqual({ x: 5, y: 9 });

    expect(effects(play(state, attack("n1", 5, 8)), "s1").paralyzed).toBe(true);
    expectRefused(() => apply(state, attack("n1", 5, 9)), "5.1");
  });

  it("9: the Knight's sword does 22 to a unit with no Armor", () => {
    const state = arena([["knight", 5, 4]], [["cleric", 5, 5], SOUTH_SPARE]);
    expect(unit(play(state, attack("n1", 5, 5)), "s1").hp).toBe(2);
  });

  it("9: the Mud Golem's punch does 20 to a unit with no Armor", () => {
    const state = arena([["mud-golem", 5, 4], NORTH_SPARE], [["cleric", 5, 5], SOUTH_SPARE]);
    expect(unit(play(state, attack("n1", 5, 5)), "s1").hp).toBe(4);
    expectRefused(() => apply(state, attack("n1", 5, 6)), "5.1");
  });

  it("9: the Scout's arrow reaches a unit at distance 6", () => {
    const state = arena([["scout", 5, 1], NORTH_SPARE], [["cleric", 5, 7], SOUTH_SPARE]);
    expect(unit(play(state, attack("n1", 5, 7)), "s1").hp).toBe(6);
  });

  it("9.1: the arrow is blocked or not by the unit it hits, judged from the Scout's tile", () => {
    const state = arena(
      [["scout", 5, 1], NORTH_SPARE],
      [
        ["knight", 5, 4],
        ["cleric", 5, 6],
      ],
    );
    const shoot = attack("n1", 5, 6);
    expect(unit(playRolls(state, shoot, 79), "s1")).toMatchObject({ hp: 50, blockModifier: -20 });

    const hit = playRolls(state, shoot, 80);
    expect(unit(hit, "s1")).toMatchObject({ hp: 36, blockModifier: 80 });
    expect(unit(hit, "s2").hp).toBe(24);
  });

  // 18 to the Clerics and 18 × 75 / 100 = 13.5, so 14, to the knight.
  it("9: the Assassin strikes all 4 adjacent tiles at once, friend and enemy", () => {
    const state = arena(
      [
        ["assassin", 5, 5],
        ["cleric", 5, 4],
      ],
      [
        ["cleric", 5, 6],
        ["knight", 4, 5, { facing: "W" }],
        ["cleric", 6, 6],
      ],
    );
    const after = play(state, attack("n1", 5, 5));
    expect(unit(after, "n2").hp).toBe(6);
    expect(unit(after, "s1").hp).toBe(6);
    expect(unit(after, "s2").hp).toBe(36);
    expect(unit(after, "s3").hp).toBe(24);
  });

  it("9.2: the Desperation Attack needs fewer than 5 Hit Points", () => {
    const weak = desperate(4, []);
    expect(canSpecial(play(weak, pass), "n1")).toBe(true);

    const hale = play(desperate(5, []), pass);
    expect(canSpecial(hale, "n1")).toBe(false);
    expectRefused(() => apply(hale, special("n1")), "9.2");
  });

  it("9.2: the Desperation Attack needs the team to have exactly one Assassin", () => {
    const state = play(desperate(4, [], [["assassin", 2, 2]]), pass);
    expect(canSpecial(state, "n1")).toBe(false);
    expectRefused(() => apply(state, special("n1")), "9.2");
  });

  it("9.2: the Assassin is destroyed and every unit on the 4 adjacent tiles takes 99", () => {
    const south: Piece[] = [
      ["knight", 5, 6],
      ["lightning-ward", 4, 5],
      ["dragon-tyrant", 6, 5],
      ["cleric", 6, 6],
    ];
    const state = play(desperate(4, south, [["cleric", 5, 4]]), pass);
    const after = play(state, special("n1"));
    for (const gone of ["n1", "n3", "s1", "s2", "s3"]) expect(has(after, gone), gone).toBe(false);
    expect(unit(after, "s4").hp).toBe(24);
    expect(after.result).toBeNull();
  });

  // With +30 Armor the Golem has 60, which would cut 99 to 39.6 and let it live.
  it("9.2: Armor does not reduce the Desperation Attack", () => {
    const state = desperate(4, [["stone-golem", 5, 6]]);
    const armored = play(state, attack("s1", 5, 6));
    expect(effects(armored, "s1").armorBonus).toBe(30);
    expect(has(play(armored, special("n1")), "s1")).toBe(false);
  });

  it("9.2: a Barrier stops the Desperation Attack", () => {
    const south: Piece[] = [
      ["barrier-ward", 5, 8],
      ["knight", 5, 6],
    ];
    const shielded = play(desperate(4, south), attack("s1", 5, 6));
    const after = play(shielded, special("n1"));
    expect(has(after, "n1")).toBe(false);
    expect(unit(after, "s2").hp).toBe(50);
  });

  it("9.2: a unit with no special attack cannot make one", () => {
    const state = alone("knight");
    expect(canSpecial(state, "n1")).toBe(false);
    expectRefused(() => apply(state, special("n1")));
  });

  it("9.3: the heal restores 12 to every hurt unit of the team, the Cleric included", () => {
    const state = arena(
      [
        ["cleric", 5, 2, { hp: 5 }],
        ["knight", 5, 3, { hp: 20 }],
        ["knight", 8, 0],
      ],
      [SOUTH_SPARE],
    );
    const after = play(state, attack("n1", 5, 2));
    expect(unit(after, "n1").hp).toBe(17);
    expect(unit(after, "n2").hp).toBe(32);
    expect(unit(after, "n3").hp).toBe(50);
  });

  it("9.3: the Cleric may heal when nobody is hurt", () => {
    const state = arena([["cleric", 5, 2], NORTH_SPARE], [SOUTH_SPARE]);
    const after = play(state, attack("n1", 5, 2));
    expect(after.acted).toEqual({ unit: "n1", moved: false, attacked: true });
    expect(unit(after, "n1").hp).toBe(24);
    expect(unit(after, "n2").hp).toBe(50);
  });

  it.each(["pyromancer", "dragonspeaker-mage"] as const)(
    "9: the fire of a %s burns the tile aimed at and its 4 neighbors",
    (type) => {
      const state = arena(
        [
          [type, 5, 2],
          ["cleric", 5, 4],
        ],
        [
          ["cleric", 5, 5],
          ["cleric", 5, 6],
          ["knight", 4, 5],
          ["cleric", 6, 6],
        ],
      );
      const after = play(state, attack("n1", 5, 5));
      expect(unit(after, "n2").hp).toBe(9);
      expect(unit(after, "s1").hp).toBe(9);
      expect(unit(after, "s2").hp).toBe(9);
      expect(unit(after, "s3").hp).toBe(39);
      expect(unit(after, "s4").hp).toBe(24);
      expectRefused(() => apply(state, attack("n1", 5, 6)), "5.1");
    },
  );

  it("9: the Enchantress paralyzes every other unit within distance 2, friend and enemy", () => {
    const state = arena(
      [
        ["enchantress", 5, 4],
        ["cleric", 5, 3],
      ],
      [
        ["knight", 5, 6],
        ["cleric", 6, 5],
        ["knight", 5, 7],
      ],
    );
    const after = play(state, attack("n1", 5, 4));
    expect(holds(after, "n1")).toEqual(["n2", "s1", "s2"]);
    for (const held of ["n2", "s1", "s2"]) expect(effects(after, held).paralyzed, held).toBe(true);
    for (const free of ["n1", "s3"]) expect(effects(after, free).paralyzed, free).toBe(false);
    expect(after.result).toBeNull();
  });

  // 24 to the units with no Armor and 24 × 75 / 100 = 18 to the knight.
  it("9.5: dark energy hits all 4 tiles of its line, and no unit shields another", () => {
    const state = arena(
      [["dark-magic-witch", 5, 1], ["pyromancer", 5, 2], NORTH_SPARE],
      [
        ["knight", 5, 3],
        ["enchantress", 5, 4],
        ["cleric", 5, 5],
        ["cleric", 5, 6],
        ["cleric", 6, 2],
      ],
    );
    const after = play(state, attack("n1", 5, 2));
    expect(unit(after, "n2").hp).toBe(6);
    expect(unit(after, "s1").hp).toBe(32);
    expect(unit(after, "s2").hp).toBe(11);
    expect(has(after, "s3")).toBe(false);
    expect(unit(after, "s4").hp).toBe(24);
    expect(unit(after, "s5").hp).toBe(24);
  });

  // 30 × 75 / 100 = 22.5, so 23.
  it("9.6: the Lightning Ward strikes one tile within distance 3, and its turn ends", () => {
    const state = arena([["lightning-ward", 5, 2], NORTH_SPARE], [["knight", 5, 5], SOUTH_SPARE]);
    const after = play(state, attack("n1", 5, 5));
    expect(unit(after, "s1").hp).toBe(27);
    expect(after.toMove).toBe("south");
    expectRefused(() => apply(state, attack("n1", 5, 6)), "5.1");
  });

  it("9.7: a Barrier Ward holding a Barrier can be hit, which ends the Barrier", () => {
    const state = arena(
      [["knight", 5, 4], NORTH_SPARE],
      [
        ["barrier-ward", 5, 5],
        ["knight", 5, 7],
      ],
      "south",
    );
    const shielded = play(state, attack("s1", 5, 7));
    expect(effects(shielded, "s2").barriered).toBe(true);

    const struck = play(shielded, attack("n1", 5, 5));
    expect(unit(struck, "s1")).toMatchObject({ hp: 10, focus: null });
    expect(effects(struck, "s2").barriered).toBe(false);
  });

  it("9: the Golem Ambusher's boulder lands at distance 4 or 5, over any unit between", () => {
    const state = arena(
      [["golem-ambusher", 5, 1], NORTH_SPARE],
      [
        ["cleric", 5, 4],
        ["cleric", 5, 5],
        ["cleric", 5, 6],
        ["cleric", 5, 7],
      ],
    );
    const near = play(state, attack("n1", 5, 5));
    expect(unit(near, "s1").hp).toBe(24);
    expect(unit(near, "s2").hp).toBe(4);
    expect(unit(near, "s3").hp).toBe(24);

    const far = play(state, attack("n1", 5, 6));
    expect(unit(far, "s2").hp).toBe(24);
    expect(unit(far, "s3").hp).toBe(4);
    expect(unit(far, "s4").hp).toBe(24);

    expectRefused(() => apply(state, attack("n1", 5, 4)), "5.1");
    expectRefused(() => apply(state, attack("n1", 5, 7)), "5.1");
  });

  it("9.8: the quake needs the team to have exactly one Mud Golem", () => {
    const one = arena([["mud-golem", 5, 5], NORTH_SPARE], [["mud-golem", 5, 9]]);
    expect(canSpecial(one, "n1")).toBe(true);

    const two = arena(
      [
        ["mud-golem", 5, 5],
        ["mud-golem", 8, 0],
        ["knight", 2, 0],
      ],
      [SOUTH_SPARE],
    );
    expect(canSpecial(two, "n1")).toBe(false);
    expectRefused(() => apply(two, special("n1")), "9.8");
  });

  // A knight takes 15, 10, and 5 less a quarter: 11.25, 7.5, and 3.75, so 11, 8, and 4.
  it("9.8: the quake hits every unit within distance 3 with Power 15, 10, or 5 (9.12)", () => {
    const state = arena(
      [
        ["mud-golem", 5, 5],
        ["cleric", 5, 4],
      ],
      [
        ["cleric", 5, 7],
        ["cleric", 5, 8],
        ["cleric", 5, 9],
        ["knight", 4, 5],
        ["knight", 3, 5],
        ["knight", 2, 5],
        ["poison-wisp", 6, 5],
        ["cleric", 6, 6],
      ],
    );
    const after = play(state, special("n1"));
    expect(unit(after, "n1").hp).toBe(60);
    expect(unit(after, "n2").hp).toBe(9);
    expect(unit(after, "s1").hp).toBe(14);
    expect(unit(after, "s2").hp).toBe(19);
    expect(unit(after, "s3").hp).toBe(24);
    expect(unit(after, "s4")).toMatchObject({ hp: 39, blockModifier: 0 });
    expect(unit(after, "s5").hp).toBe(42);
    expect(unit(after, "s6").hp).toBe(46);
    expect(unit(after, "s7").hp).toBe(30);
    expect(unit(after, "s8").hp).toBe(14);
  });

  it("9.9: the Stone Golem's units keep +30 Armor while it focuses, even after moving away", () => {
    const state = arena(
      [
        ["stone-golem", 5, 4],
        ["knight", 4, 4],
      ],
      [SOUTH_SPARE],
    );
    const armored = play(state, attack("n1", 5, 4));
    expect(effects(armored, "n1")).toMatchObject({ armorBonus: 30, focusing: true });
    expect(effects(armored, "n2").armorBonus).toBe(30);

    const away = play(armored, pass, move("n2", 4, 1));
    expect(effects(away, "n2").armorBonus).toBe(30);
    expect(effects(away, "n1").focusing).toBe(true);
  });

  it("9.10: with one caster the Dragon has 16 Power and the caster 27", () => {
    const state = dragonspeak([["dragonspeaker-mage"], ["dragon-tyrant"]]);
    expect(powers(state, 2)).toEqual([27, 16]);
    expect(bonuses(state, 2)).toEqual([12, -12]);
  });

  it("9.10: with two casters the Dragon has 4 Power and the casters 27 each", () => {
    const mixed = dragonspeak([["dragonspeaker-mage"], ["pyromancer"], ["dragon-tyrant"]]);
    expect(powers(mixed, 3)).toEqual([27, 27, 4]);
    expect(bonuses(mixed, 3)).toEqual([12, 12, -24]);

    const mages = dragonspeak([["dragonspeaker-mage"], ["dragonspeaker-mage"], ["dragon-tyrant"]]);
    expect(powers(mages, 3)).toEqual([27, 27, 4]);
  });

  it("9.10: with three casters the Dragon has no Power and the casters 24 each", () => {
    const state = dragonspeak([
      ["dragonspeaker-mage"],
      ["pyromancer"],
      ["pyromancer"],
      ["dragon-tyrant"],
    ]);
    expect(powers(state, 4)).toEqual([24, 24, 24, 0]);
    expect(bonuses(state, 4)).toEqual([9, 9, 9, -28]);
  });

  it("9.10: with four casters the 28 is shared as 7 each", () => {
    const state = dragonspeak([
      ["dragonspeaker-mage"],
      ["pyromancer"],
      ["pyromancer"],
      ["pyromancer"],
      ["dragon-tyrant"],
    ]);
    expect(powers(state, 5)).toEqual([22, 22, 22, 22, 0]);
  });

  it("9.10: Dragonspeak needs a Dragonspeaker Mage and a Dragon Tyrant on the same team", () => {
    expect(powers(dragonspeak([["pyromancer"], ["dragon-tyrant"]]), 2)).toEqual([15, 28]);
    expect(powers(dragonspeak([["dragonspeaker-mage"], ["pyromancer"]]), 2)).toEqual([15, 15]);

    const apart = arena(
      [["dragonspeaker-mage", 5, 2]],
      [
        ["cleric", 5, 8],
        ["dragon-tyrant", 2, 8],
      ],
    );
    expect(damage(apart, "n1", "s1")).toBe(15);
    expect(damage(apart, "s2", "s1")).toBe(28);
    expect(effects(apart, "n1").powerBonus).toBe(0);
  });

  it("9.10: the bonus is worked out again when a caster is destroyed", () => {
    const state = dragonspeak([
      ["dragonspeaker-mage"],
      ["pyromancer", { hp: 1 }],
      ["pyromancer"],
      ["dragon-tyrant"],
    ]);
    const after = play(state, attack("s2", 4, 2));
    expect(has(after, "n2")).toBe(false);
    expect(damage(after, "n1", "s1")).toBe(27);
    expect(damage(after, "n3", "s1")).toBe(27);
    expect(damage(after, "n4", "s1")).toBe(4);
  });

  it("9.10: the bonus ends when the last Dragonspeaker Mage or the Dragon is destroyed", () => {
    const noDragon = play(
      dragonspeak([["dragonspeaker-mage"], ["dragon-tyrant", { hp: 1 }]]),
      attack("s2", 4, 2),
    );
    expect(damage(noDragon, "n1", "s1")).toBe(15);

    const noMage = play(
      dragonspeak([["pyromancer"], ["dragonspeaker-mage", { hp: 1 }], ["dragon-tyrant"]]),
      attack("s2", 4, 2),
    );
    expect(damage(noMage, "n1", "s1")).toBe(15);
    expect(damage(noMage, "n3", "s1")).toBe(28);
  });

  it("9.10: the bonus Power is what the attacks do", () => {
    const state = arena(
      [["dragonspeaker-mage", 5, 2], ["dragon-tyrant", 8, 2], NORTH_SPARE],
      [["mud-golem", 5, 5], ["cleric", 8, 4], SOUTH_SPARE],
    );
    expect(unit(play(state, attack("n1", 5, 5)), "s1").hp).toBe(33);
    expect(unit(play(state, attack("n2", 8, 3)), "s2").hp).toBe(8);
  });

  // 28 × 75 / 100 = 21.
  it("9: the Dragon Tyrant's fireball reaches up to 3 tiles along its line", () => {
    const close = arena(
      [["dragon-tyrant", 5, 2], NORTH_SPARE],
      [
        ["knight", 5, 5],
        ["cleric", 5, 6],
      ],
    );
    const burned = play(close, attack("n1", 5, 3));
    expect(unit(burned, "s1").hp).toBe(29);
    expect(unit(burned, "s2").hp).toBe(24);

    const distant = arena([["dragon-tyrant", 5, 2], NORTH_SPARE], [["cleric", 5, 6], SOUTH_SPARE]);
    expect(unit(play(distant, attack("n1", 5, 3)), "s1").hp).toBe(24);
  });

  it("9.11: the Berserker's claws do their damage and add 1 turn to the target's wait", () => {
    const state = arena([["berserker", 5, 4]], [["cleric", 5, 5], SOUTH_SPARE]);
    expect(unit(play(state, attack("n1", 5, 5)), "s1")).toMatchObject({ hp: 2, wait: 1 });
  });

  // 19 to the Cleric and 19 × 75 / 100 = 14.25, so 14, to the knight.
  it("9.4: the polearm reaches the second unit even when the first blocks", () => {
    const state = arena(
      [["beast-rider", 5, 3], NORTH_SPARE],
      [
        ["knight", 5, 4],
        ["knight", 5, 5, { facing: "S" }],
        ["cleric", 5, 6],
      ],
    );
    const after = playRolls(state, attack("n1", 5, 4), 0);
    expect(unit(after, "s1").hp).toBe(50);
    expect(unit(after, "s2").hp).toBe(36);
    expect(unit(after, "s3").hp).toBe(24);
  });

  it("9: the polearm hits both of the next 2 tiles of its line", () => {
    const state = arena(
      [["beast-rider", 5, 3]],
      [
        ["cleric", 5, 4],
        ["cleric", 5, 5],
        ["cleric", 5, 6],
      ],
    );
    const after = play(state, attack("n1", 5, 4));
    expect(unit(after, "s1").hp).toBe(5);
    expect(unit(after, "s2").hp).toBe(5);
    expect(unit(after, "s3").hp).toBe(24);
  });

  it("9: the Poison Wisp poisons all 4 straight lines at once, 2 tiles each", () => {
    const state = arena(
      [
        ["poison-wisp", 5, 5],
        ["knight", 4, 5],
      ],
      [
        ["knight", 5, 6],
        ["knight", 5, 7],
        ["cleric", 7, 5],
        ["knight", 5, 8],
        ["cleric", 6, 6],
      ],
    );
    const after = play(state, attack("n1", 5, 5));
    expect(holds(after, "n1")).toEqual(["n2", "s1", "s2", "s3"]);
    for (const sick of ["n2", "s1", "s2", "s3"]) {
      expect(effects(after, sick).poisoned, sick).toBe(true);
    }
    for (const well of ["n1", "s4", "s5"]) expect(effects(after, well).poisoned, well).toBe(false);
  });

  it("9.13: a Shrub grows on every empty tile of the area", () => {
    const state = grove([["knight", 5, 7]]);
    const grown = state.units.filter((each) => each.type === "shrub");
    expectTiles(shrubTiles(state), tiles([5, 6], [5, 5], [4, 6], [6, 6]));
    expect(grown.map((each) => each.id).sort()).toEqual(["n3", "n4", "n5", "n6"]);
    for (const shrub of grown) {
      expect(shrub).toMatchObject({ side: "north", hp: 0, facing: null });
    }
    expect(unit(state, "s1")).toMatchObject({ x: 5, y: 7, hp: 50 });
  });

  it("9.13: summoning needs no focus", () => {
    const state = grove([]);
    expectTiles(shrubTiles(state), GROVE);
    expect(unit(state, "n1").focus).toBeNull();
    expect(effects(state, "n1").focusing).toBe(false);
    expect(state.toMove).toBe("north");
  });

  it("9.13: the area must have at least one empty tile", () => {
    const state = arena(
      [
        ["furgon", 2, 0],
        ["cleric", 3, 0],
        ["cleric", 2, 1],
      ],
      [SOUTH_SPARE],
    );
    expectRefused(() => apply(state, attack("n1", 2, 0)));
  });

  it("9.13: the Furgon cannot summon past distance 2", () => {
    const state = arena([["furgon", 5, 4], NORTH_SPARE], [SOUTH_SPARE]);
    expectRefused(() => apply(state, attack("n1", 5, 7)), "5.1");
  });

  it("9.14: a Shrub cannot act", () => {
    const state = play(grove([]), pass, pass);
    const shrub = state.units.find((each) => each.type === "shrub");
    expect(shrub).toBeDefined();
    if (!shrub) return;
    expect(state.toMove).toBe("north");
    expect(movableTiles(state, shrub.id)).toEqual([]);
    expectRefused(() => apply(state, move(shrub.id, shrub.x + 1, shrub.y + 1)));
    expectRefused(() => apply(state, attack(shrub.id, shrub.x, shrub.y)));
    expectRefused(() => apply(state, face(shrub.id, "N")));
  });

  it("9.14: a Shrub blocks movement", () => {
    const state = play(grove([["knight", 5, 8]]), pass);
    const reach = movableTiles(state, "s1");
    for (const shrub of GROVE) expect(reach).not.toContainEqual(shrub);
    expect(reach).toContainEqual({ x: 4, y: 7 });
    expectRefused(() => apply(state, move("s1", 5, 7)), "4.2");
  });

  it("9.14: a Shrub blocks line of sight and falls to a blockable attack", () => {
    const state = play(grove([["scout", 5, 9]]), pass);
    const after = play(state, attack("s1", 5, 4));
    expectTiles(shrubTiles(after), tiles([5, 6], [5, 5], [4, 6], [6, 6]));
    expect(unit(after, "n1").hp).toBe(48);
  });

  it("9.14: a Shrub falls to an unblockable attack", () => {
    const state = play(grove([["pyromancer", 5, 9]]), pass);
    expect(shrubTiles(play(state, attack("s1", 5, 6)))).toEqual([]);
  });

  it("9.14: focus spells ignore Shrubs", () => {
    const state = play(grove([["enchantress", 5, 8]], [["cleric", 6, 8]]), pass);
    const after = play(state, attack("s1", 5, 8));
    expect(holds(after, "s1")).toEqual(["n3"]);
    for (const shrub of after.units.filter((each) => each.type === "shrub")) {
      expect(effects(after, shrub.id).paralyzed, shrub.id).toBe(false);
    }
  });

  it("9.14: Shrubs do not wilt", () => {
    const later = play(grove([]), pass, pass, pass, pass);
    expectTiles(shrubTiles(later), GROVE);
  });

  it("9.15: an enemy attack that destroys a mobile unit enrages the Furgon and clears its wait", () => {
    const state = bereaved("cleric", ["knight", 2, 1]);
    expect(has(state, "n2")).toBe(false);
    expect(unit(state, "n1")).toMatchObject({ enraged: true, wait: 0 });
  });

  it("9.15: the rage lasts until the end of the Furgon's owner's next turn", () => {
    const second = play(bereaved("cleric", ["knight", 2, 1]), pass);
    expect(second.toMove).toBe("north");
    expect(unit(second, "n1").enraged).toBe(true);
    expect(unit(play(second, pass), "n1").enraged).toBe(false);
  });

  it("9.15: the loss of an immobile unit does not enrage the Furgon", () => {
    const state = bereaved("barrier-ward", ["pyromancer", 2, 4]);
    expect(has(state, "n2")).toBe(false);
    expect(unit(state, "n1")).toMatchObject({ enraged: false, wait: 3 });
  });

  it("9.15: a unit destroyed by its own team does not enrage the Furgon", () => {
    const state = arena(
      [
        ["furgon", 5, 2, { wait: 3 }],
        ["cleric", 2, 2, { hp: 1 }],
        ["knight", 2, 1],
      ],
      [SOUTH_SPARE],
    );
    const after = play(state, attack("n3", 2, 2));
    expect(has(after, "n2")).toBe(false);
    expect(unit(after, "n1")).toMatchObject({ enraged: false, wait: 3 });
  });

  it("9.16: the Enraged Attack needs the Furgon to be enraged", () => {
    const state = arena([["furgon", 5, 2], NORTH_SPARE], [SOUTH_SPARE]);
    const calm = play(state, attack("n1", 5, 2), pass, pass, pass, pass);
    expect(unit(calm, "n1")).toMatchObject({ enraged: false, wait: 0 });
    expectTiles(shrubTiles(calm), ring(5, 2, 1, 1));
    expect(canSpecial(calm, "n1")).toBe(false);
    expectRefused(() => apply(calm, special("n1")), "9.16");
  });

  it("9.16: the Enraged Attack needs Shrubs on all 4 tiles next to the Furgon", () => {
    const bare = play(bereaved("cleric", ["knight", 2, 1]), pass);
    expect(canSpecial(bare, "n1")).toBe(false);
    expectRefused(() => apply(bare, special("n1")), "9.16");

    expect(canSpecial(ringed(), "n1")).toBe(true);
  });

  it("9.16: a Shrub grows on every empty tile next to every enemy unit that can move", () => {
    const after = play(ringed(), special("n1"));
    const grown = shrubTiles(after);
    for (const beside of tiles([8, 6], [7, 7], [9, 7], [8, 8]))
      expect(grown).toContainEqual(beside);
    for (const beside of tiles([2, 7], [1, 8], [3, 8], [2, 9])) {
      expect(grown).not.toContainEqual(beside);
    }
    expect(unit(after, "s2")).toMatchObject({ x: 8, y: 7, hp: 50 });
    expect(movableTiles(play(after, pass), "s2")).toEqual([]);
  });

  it("9.16: the Furgon is then exhausted: it waits 6 and cannot block", () => {
    const before = ringed();
    expect(hitChance(before, "s1", "n1")).toBe(75);

    const after = play(before, special("n1"));
    expect(unit(after, "n1")).toMatchObject({ exhausted: true, wait: 6, enraged: false });
    expect(hitChance(after, "s1", "n1")).toBe(100);
  });
});

describe("the Enraged Attack ends the turn", () => {
  it("3.10: after the Enraged Attack the Furgon's turn is over", () => {
    const state = ringed();
    expect(play(state, special("n1")).toMove).not.toBe(state.toMove);
  });
});
