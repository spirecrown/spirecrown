import { describe, expect, it } from "vitest";
import { apply, damage, effects, hitChance } from "../src/index";
import type { FocusKind, GameState, UnitState, UnitType } from "../src/index";
import type { Piece } from "./helpers";
import {
  arena,
  attack,
  expectRefused,
  face,
  has,
  holds,
  move,
  NORTH_SPARE,
  pass,
  patched,
  play,
  SOUTH_SPARE,
  unit,
} from "./helpers";

/**
 * A north Enchantress n1 at (5,4) that has paralyzed the south knight s1 at (5,6). It is
 * south's turn. Extra units are n3, n4, ... and s3, s4, ...
 */
function spellbound(south: Piece[] = [], north: Piece[] = []): GameState {
  const state = arena(
    [["enchantress", 5, 4], NORTH_SPARE, ...north],
    [["knight", 5, 6], SOUTH_SPARE, ...south],
  );
  return play(state, attack("n1", 5, 4));
}

/**
 * A north Barrier Ward n1 at (5,2) that has put a Barrier on the north knight n2 at (5,4).
 * It is south's turn. Extra units are n3, ... and s1, ..., with south's spare last.
 */
function shielded(
  south: Piece[] = [],
  north: Piece[] = [],
  fields: Partial<UnitState> = {},
): GameState {
  const state = arena(
    [["barrier-ward", 5, 2], ["knight", 5, 4, fields], ...north],
    [...south, SOUTH_SPARE],
  );
  return play(state, attack("n1", 5, 4));
}

/** A south Poison Wisp s1 at (3,3) that has poisoned the north knight n1 at (5,3). */
function sickened(fields: Partial<UnitState> = {}): GameState {
  const state = arena(
    [["knight", 5, 3, fields], NORTH_SPARE],
    [
      ["poison-wisp", 3, 3],
      ["knight", 5, 4],
    ],
    "south",
  );
  return play(state, attack("s1", 3, 3));
}

/** Each caster n1 at (5,4), the tile it aims at to reach s1 at (5,6), and what it then holds. */
const CASTERS: [UnitType, FocusKind, number, number, string[]][] = [
  ["enchantress", "paralyze", 5, 4, ["s1"]],
  ["frost-golem", "paralyze", 5, 6, ["s1"]],
  ["stone-golem", "armor", 5, 5, ["n1", "s1"]],
  ["barrier-ward", "barrier", 5, 6, ["s1"]],
  ["poison-wisp", "poison", 5, 4, ["s1"]],
];

function cast(type: UnitType, x: number, y: number): GameState {
  const state = arena([[type, 5, 4], NORTH_SPARE], [["knight", 5, 6], SOUTH_SPARE]);
  return play(state, attack("n1", x, y));
}

describe("7. status effects", () => {
  it("7.1: a unit under no spell has no status effect", () => {
    const state = arena([["knight", 5, 4]], [SOUTH_SPARE]);
    expect(effects(state, "n1")).toEqual({
      paralyzed: false,
      poisoned: false,
      barriered: false,
      focusing: false,
      armorBonus: 0,
      powerBonus: 0,
    });
  });

  it("7.1: different status effects stack", () => {
    const held = play(spellbound([], [["poison-wisp", 7, 6]]), pass);
    const both = play(held, attack("n3", 7, 6));
    expect(effects(both, "s1")).toMatchObject({ paralyzed: true, poisoned: true });
  });

  // With +60 Armor the knight has 85 and the Golem 90: 22 × 15 / 100 = 3.3, 22 × 10 / 100 = 2.2.
  it("7.1: two Armor bonuses stack", () => {
    const state = arena(
      [
        ["stone-golem", 5, 4],
        ["knight", 5, 5],
      ],
      [["stone-golem", 5, 6], SOUTH_SPARE],
    );
    const twice = play(state, attack("n1", 5, 5), attack("s1", 5, 5));
    expect(effects(twice, "n2").armorBonus).toBe(60);
    expect(effects(twice, "n1").armorBonus).toBe(60);
    expect(effects(twice, "s1").armorBonus).toBe(60);
    expect(damage(twice, "s2", "n2")).toBe(3);
    expect(damage(twice, "s2", "n1")).toBe(2);
  });

  it.each(CASTERS)(
    "7.2: the spell of a %s lasts while it focuses, with no count of turns",
    (type, kind, x, y, held) => {
      const begun = cast(type, x, y);
      expect(unit(begun, "n1").focus?.kind).toBe(kind);
      expect(holds(begun, "n1")).toEqual(held);
      expect(effects(begun, "n1").focusing).toBe(true);

      const later = play(begun, pass, pass, pass, pass);
      expect(holds(later, "n1")).toEqual(held);
      expect(effects(later, "n1").focusing).toBe(true);
    },
  );

  it.each(CASTERS)("7.3: the turn of a %s ends when it begins to focus", (type, _kind, x, y) => {
    expect(cast(type, x, y)).toMatchObject({ toMove: "south", turn: 2, acted: null });
  });

  it("7.4: focus ends when the caster is damaged", () => {
    const burned = play(spellbound([["pyromancer", 8, 4]]), attack("s3", 5, 4));
    expect(unit(burned, "n1")).toMatchObject({ hp: 20, focus: null });
    expect(effects(burned, "n1").focusing).toBe(false);
    expect(effects(burned, "s1").paralyzed).toBe(false);
  });

  it("7.4: focus ends when the caster is paralyzed", () => {
    const frozen = play(spellbound([["frost-golem", 5, 8]]), attack("s3", 5, 4));
    expect(effects(frozen, "n1")).toMatchObject({ paralyzed: true, focusing: false });
    expect(effects(frozen, "s1").paralyzed).toBe(false);
  });

  it("7.4: focus ends when the caster is given any command, a change of direction included", () => {
    const fifth = play(cast("frost-golem", 5, 6), pass, pass, pass);
    expect(fifth.toMove).toBe("north");
    expect(unit(fifth, "n1").wait).toBe(0);
    expect(effects(fifth, "s1").paralyzed).toBe(true);

    const turned = play(fifth, face("n1", "E"));
    expect(unit(turned, "n1").focus).toBeNull();
    expect(effects(turned, "s1").paralyzed).toBe(false);

    const moved = play(fifth, move("n1", 5, 3));
    expect(unit(moved, "n1").focus).toBeNull();
    expect(effects(moved, "s1").paralyzed).toBe(false);
  });

  it("7.4: focus ends when its targets are gone (5.26)", () => {
    const state = arena(
      [["frost-golem", 5, 4], NORTH_SPARE, ["knight", 6, 6]],
      [["knight", 5, 6, { hp: 1 }], SOUTH_SPARE],
    );
    const after = play(state, attack("n1", 5, 6), pass, attack("n3", 5, 6));
    expect(has(after, "s1")).toBe(false);
    expect(unit(after, "n1").focus).toBeNull();
    expect(effects(after, "n1").focusing).toBe(false);
  });

  it("7.5: being poisoned ends a caster's focus", () => {
    const state = spellbound([["poison-wisp", 5, 8]]);
    const poisoned = play(state, move("s3", 5, 2), attack("s3", 5, 2));
    expect(effects(poisoned, "n1")).toMatchObject({ poisoned: true, focusing: false });
    expect(effects(poisoned, "s1").paralyzed).toBe(false);
  });

  it("7.6: when focus ends, its effect leaves every unit it was holding", () => {
    const state = spellbound([
      ["knight", 4, 5],
      ["pyromancer", 8, 4],
    ]);
    expect(holds(state, "n1")).toEqual(["s1", "s3"]);

    const burned = play(state, attack("s4", 5, 4));
    expect(effects(burned, "s1").paralyzed).toBe(false);
    expect(effects(burned, "s3").paralyzed).toBe(false);
  });

  it("7.6: a unit held by two casters stays affected until the second lets go", () => {
    const state = spellbound([["pyromancer", 8, 4]], [["frost-golem", 8, 6]]);
    const twice = play(state, pass, attack("n3", 5, 6));
    const once = play(twice, attack("s3", 5, 4));
    expect(effects(once, "n1").focusing).toBe(false);
    expect(effects(once, "s1").paralyzed).toBe(true);

    const ready = patched(play(once, pass), { n3: { wait: 0 } });
    expect(effects(play(ready, face("n3", "N")), "s1").paralyzed).toBe(false);
  });

  it("7.7: a paralyzed unit's wait still counts down", () => {
    const state = arena(
      [["enchantress", 5, 4], NORTH_SPARE],
      [["knight", 5, 6, { wait: 2 }], SOUTH_SPARE],
    );
    const third = play(state, attack("n1", 5, 4), pass);
    expect(effects(third, "s1").paralyzed).toBe(true);
    expect(unit(third, "s1").wait).toBe(1);
  });

  it("7.8: a unit under a Barrier is untouched by an unblockable attack", () => {
    const state = shielded([["pyromancer", 5, 7]]);
    expect(effects(state, "n2").barriered).toBe(true);
    expect(hitChance(state, "s1", "n2")).toBe(0);
    expect(unit(play(state, attack("s1", 5, 4)), "n2").hp).toBe(50);
  });

  it("7.8: a unit under a Barrier is untouched by a blockable attack", () => {
    const state = shielded([["knight", 5, 3]]);
    expect(hitChance(state, "s1", "n2")).toBe(0);
    expect(unit(play(state, attack("s1", 5, 4)), "n2").hp).toBe(50);
  });

  it("7.8: a unit under a Barrier is untouched by healing", () => {
    const state = shielded([], [["cleric", 2, 2, { hp: 10 }]], { hp: 30 });
    const healed = play(state, pass, attack("n3", 2, 2));
    expect(unit(healed, "n2").hp).toBe(30);
    expect(unit(healed, "n3").hp).toBe(22);
  });

  it("7.9: changing direction keeps a Barrier", () => {
    const turned = play(shielded(), pass, face("n2", "E"));
    expect(effects(turned, "n2").barriered).toBe(true);
  });

  it("7.9: a unit that moves loses its Barrier", () => {
    const moved = play(shielded(), pass, move("n2", 5, 5));
    expect(effects(moved, "n2").barriered).toBe(false);
  });

  it("7.9: a unit that attacks loses its Barrier", () => {
    const attacked = play(shielded(), pass, attack("n2", 5, 5));
    expect(effects(attacked, "n2").barriered).toBe(false);
  });

  it("7.9: the Barrier Ward keeps its own Barrier until its focus ends", () => {
    const state = arena(
      [["barrier-ward", 5, 2], NORTH_SPARE],
      [["pyromancer", 5, 5], ["frost-golem", 5, 6], SOUTH_SPARE],
    );
    const walled = play(state, attack("n1", 5, 2));
    expect(effects(walled, "n1")).toMatchObject({ barriered: true, focusing: true });

    const burned = play(walled, attack("s1", 5, 2));
    expect(unit(burned, "n1").hp).toBe(32);
    expect(effects(burned, "n1")).toMatchObject({ barriered: true, focusing: true });

    const frozen = play(walled, attack("s2", 5, 2));
    expect(effects(frozen, "n1")).toMatchObject({
      paralyzed: true,
      barriered: false,
      focusing: false,
    });
  });

  it("7.10: a poisoned unit cannot attack", () => {
    const state = sickened();
    expect(effects(state, "n1").poisoned).toBe(true);
    expectRefused(() => apply(state, attack("n1", 4, 3)), "7.10");
  });

  it("7.10: a poisoned unit can move and can block", () => {
    const state = sickened();
    expect(hitChance(state, "s2", "n1")).toBe(20);
    expect(unit(play(state, move("n1", 6, 3)), "n1")).toMatchObject({ x: 6, y: 3 });
  });

  it("7.11: poison does 4 damage when it lands and 4 more at the end of that turn", () => {
    expect(unit(sickened(), "n1").hp).toBe(42);
  });

  it("7.11: poison does 4 damage at the end of every turn, either player's", () => {
    const second = sickened();
    const third = play(second, pass);
    expect(third.toMove).toBe("south");
    expect(unit(third, "n1").hp).toBe(unit(second, "n1").hp - 4);

    const fourth = play(third, pass);
    expect(fourth.toMove).toBe("north");
    expect(unit(fourth, "n1").hp).toBe(unit(second, "n1").hp - 8);
  });

  it.each([3, 4, 5])("7.11: poison cannot take a unit with %i Hit Points below 1", (hp) => {
    const second = sickened({ hp });
    expect(unit(second, "n1").hp).toBe(1);
    expect(unit(play(second, pass, pass), "n1").hp).toBe(1);
  });

  it("7.12: a poisoned unit that moves leaves the poison but cannot attack that turn", () => {
    const second = sickened();
    const moved = play(second, move("n1", 6, 3));
    expect(effects(moved, "n1").poisoned).toBe(false);
    expect(holds(moved, "s1")).not.toContain("n1");
    expectRefused(() => apply(moved, attack("n1", 7, 3)));

    const fourth = play(moved, pass, pass);
    expect(unit(fourth, "n1").hp).toBe(unit(second, "n1").hp);
  });
});

describe("poison from two Wisps", () => {
  it("7.1: two Poison Wisps holding a unit do 4 each at the end of every turn", () => {
    const state = arena(
      [["knight", 5, 5], NORTH_SPARE],
      [["poison-wisp", 5, 3], ["poison-wisp", 5, 7], SOUTH_SPARE],
      "south",
    );
    const once = play(state, attack("s1", 5, 3), pass);
    expect(unit(once, "n1").hp).toBe(38);
    // 4 when the second poison lands, then 8 at the end of the turn.
    const twice = play(once, attack("s2", 5, 7));
    expect(unit(twice, "n1").hp).toBe(26);
  });
});
