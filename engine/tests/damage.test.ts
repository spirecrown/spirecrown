import { describe, expect, it } from "vitest";
import { apply, damage, effects } from "../src/index";
import type { UnitType } from "../src/index";
import { arena, attack, has, holds, NORTH_SPARE, pass, play, SOUTH_SPARE, unit } from "./helpers";

/** Attacker, target, and Power × (100 − Armor) / 100 before and after rounding. */
const DAMAGE: [UnitType, UnitType, number, number][] = [
  ["knight", "knight", 16.5, 17],
  ["knight", "scout", 20.24, 20],
  ["knight", "assassin", 19.36, 19],
  ["knight", "cleric", 22, 22],
  ["knight", "lightning-ward", 18.04, 18],
  ["knight", "stone-golem", 15.4, 15],
  ["knight", "dragon-tyrant", 18.48, 18],
  ["knight", "beast-rider", 18.7, 19],
  ["scout", "knight", 13.5, 14],
  ["assassin", "knight", 13.5, 14],
  ["pyromancer", "knight", 11.25, 11],
  ["pyromancer", "lightning-ward", 12.3, 12],
  ["dragonspeaker-mage", "knight", 11.25, 11],
  ["dark-magic-witch", "knight", 18, 18],
  ["lightning-ward", "knight", 22.5, 23],
  ["lightning-ward", "beast-rider", 25.5, 26],
  ["lightning-ward", "lightning-ward", 24.6, 25],
  ["mud-golem", "knight", 15, 15],
  ["golem-ambusher", "knight", 15, 15],
  ["dragon-tyrant", "knight", 21, 21],
  ["dragon-tyrant", "dragon-tyrant", 23.52, 24],
  ["berserker", "knight", 16.5, 17],
  ["beast-rider", "knight", 14.25, 14],
];

describe("5. attacks: damage and healing", () => {
  it.each(DAMAGE)(
    "5.22: a %s does a %s %d damage, which rounds to %i",
    (attacker, target, _, whole) => {
      const y = attacker === "golem-ambusher" ? 1 : 4;
      const state = arena([[attacker, 5, y], NORTH_SPARE], [[target, 5, 5], SOUTH_SPARE]);
      expect(damage(state, "n1", "s1")).toBe(whole);
    },
  );

  // With +30 Armor a knight has 55: 22 × 45 / 100 = 9.9 and 15 × 45 / 100 = 6.75.
  // The Golem itself has 60: 22 × 40 / 100 = 8.8.
  it("5.22: an Armor bonus is added to Armor", () => {
    const state = arena(
      [
        ["stone-golem", 5, 4],
        ["knight", 4, 4],
      ],
      [["knight", 4, 5], ["pyromancer", 4, 6], SOUTH_SPARE],
    );
    const armored = play(state, attack("n1", 5, 4));
    expect(damage(armored, "s1", "n2")).toBe(10);
    expect(damage(armored, "s2", "n2")).toBe(7);
    expect(damage(armored, "s1", "n1")).toBe(9);
  });

  it("5.23: a unit whose Hit Points reach 0 is destroyed", () => {
    const state = arena(
      [["knight", 5, 4]],
      [["knight", 5, 5, { facing: "S", hp: 17 }], SOUTH_SPARE],
    );
    const { state: after, events } = apply(state, attack("n1", 5, 5));
    expect(has(after, "s1")).toBe(false);
    expect(events).toContainEqual({ type: "destroyed", unit: "s1" });
  });

  it("5.23: a unit with Hit Points left stays on the board", () => {
    const state = arena(
      [["knight", 5, 4]],
      [["knight", 5, 5, { facing: "S", hp: 18 }], SOUTH_SPARE],
    );
    expect(unit(play(state, attack("n1", 5, 5)), "s1").hp).toBe(1);
  });

  it("5.24: Armor does not reduce healing", () => {
    const state = arena(
      [
        ["cleric", 5, 2],
        ["stone-golem", 5, 3, { hp: 40 }],
      ],
      [SOUTH_SPARE],
    );
    expect(unit(play(state, attack("n1", 5, 2)), "n2").hp).toBe(52);
  });

  it("5.24: Armor does not reduce poison", () => {
    const state = arena([["poison-wisp", 5, 5], NORTH_SPARE], [["stone-golem", 5, 6], SOUTH_SPARE]);
    const poisoned = play(state, attack("n1", 5, 5));
    const later = play(poisoned, pass);
    expect(unit(later, "s1").hp).toBe(unit(poisoned, "s1").hp - 4);
  });

  it("5.25: healing stops at the unit's starting Hit Points", () => {
    const state = arena(
      [
        ["cleric", 5, 2, { hp: 20 }],
        ["knight", 5, 3, { hp: 45 }],
        ["knight", 5, 4, { hp: 38 }],
      ],
      [SOUTH_SPARE],
    );
    const after = play(state, attack("n1", 5, 2));
    expect(unit(after, "n1").hp).toBe(24);
    expect(unit(after, "n2").hp).toBe(50);
    expect(unit(after, "n3").hp).toBe(50);
  });

  it("5.26: when a unit is destroyed, every focus it held ends", () => {
    const state = arena(
      [["enchantress", 5, 4, { hp: 1 }], NORTH_SPARE],
      [["knight", 5, 6], ["pyromancer", 8, 4], SOUTH_SPARE],
    );
    const held = play(state, attack("n1", 5, 4));
    expect(effects(held, "s1").paralyzed).toBe(true);

    const freed = play(held, attack("s2", 5, 4));
    expect(has(freed, "n1")).toBe(false);
    expect(effects(freed, "s1").paralyzed).toBe(false);
  });

  it("5.26: when a unit is destroyed, every focus on it ends", () => {
    const state = arena(
      [
        ["enchantress", 5, 4],
        ["knight", 3, 5],
      ],
      [["cleric", 5, 6], ["cleric", 4, 5, { hp: 1 }], SOUTH_SPARE],
    );
    const held = play(state, attack("n1", 5, 4), pass);
    expect(holds(held, "n1")).toEqual(["s1", "s2"]);

    const after = play(held, attack("n2", 4, 5));
    expect(has(after, "s2")).toBe(false);
    expect(holds(after, "n1")).toEqual(["s1"]);
    expect(effects(after, "s1").paralyzed).toBe(true);
  });
});
