import { describe, expect, it } from "vitest";
import { createGame, RuleError, validateTeam } from "../src/index";
import type { Placement, UnitType } from "../src/index";
import { DEFAULT_TEAM, formation } from "./helpers";

function many(type: UnitType, count: number): UnitType[] {
  return Array.from({ length: count }, () => type);
}

const LIMITS: [UnitType, number][] = [
  ["knight", 3],
  ["scout", 1],
  ["lightning-ward", 1],
  ["stone-golem", 1],
  ["dragon-tyrant", 1],
  ["furgon", 1],
  ["golem-ambusher", 1],
];

const UNLIMITED: UnitType[] = [
  "assassin",
  "cleric",
  "pyromancer",
  "enchantress",
  "dragonspeaker-mage",
  "dark-magic-witch",
  "barrier-ward",
  "mud-golem",
  "frost-golem",
  "berserker",
  "beast-rider",
  "poison-wisp",
];

describe("2. building a team", () => {
  it("2.1: a team of 10 units is legal and a team of 11 is not", () => {
    expect(validateTeam(formation(many("cleric", 10)))).toEqual([]);
    expect(validateTeam(formation(many("cleric", 11)))).toEqual(["2.1"]);
  });

  it("2.1: a Shrub cannot be part of a formation", () => {
    expect(validateTeam(formation(["knight", "shrub"]))).toEqual(["2.1"]);
  });

  it("2.2: the Dragon Tyrant counts as 2 of the 10", () => {
    expect(validateTeam(formation(["dragon-tyrant", ...many("cleric", 8)]))).toEqual([]);
    expect(validateTeam(formation(["dragon-tyrant", ...many("cleric", 9)]))).toEqual(["2.1"]);
  });

  it("2.3: a team needs at least one mobile unit", () => {
    expect(validateTeam(formation(["lightning-ward", "barrier-ward"]))).toEqual(["2.3"]);
    expect(validateTeam(formation(["lightning-ward", "barrier-ward", "cleric"]))).toEqual([]);
  });

  it("2.4: a team may have fewer than 10 units", () => {
    expect(validateTeam(formation(["knight"]))).toEqual([]);
  });

  it.each(LIMITS)("2.5: a team may field %s up to %i times", (type, limit) => {
    expect(validateTeam(formation(["cleric", ...many(type, limit)]))).toEqual([]);
    expect(validateTeam(formation(["cleric", ...many(type, limit + 1)]))).toEqual(["2.5"]);
  });

  it.each(UNLIMITED)("2.5: %s has no limit of its own", (type) => {
    expect(validateTeam(formation(["knight", ...many(type, 9)]))).toEqual([]);
  });

  it("2.6: duplicates are legal", () => {
    expect(validateTeam(formation(["cleric", "cleric", "enchantress", "enchantress"]))).toEqual([]);
  });

  it("2.7: the default team is legal and fills the 10 places", () => {
    expect(DEFAULT_TEAM).toHaveLength(10);
    expect(validateTeam(DEFAULT_TEAM)).toEqual([]);
  });

  it("2.5: createGame refuses an illegal formation of either side", () => {
    const legal = formation(["knight"]);
    const illegal = formation(many("knight", 4));
    expect(() => createGame({ north: illegal, south: legal, first: "north" })).toThrowError(
      RuleError,
    );
    expect(() => createGame({ north: legal, south: illegal, first: "north" })).toThrowError(
      RuleError,
    );
  });
});

describe("unknown units", () => {
  it("2.1: a unit type the game does not have breaks rule 2.1", () => {
    const formation = [{ type: "dragon", x: 5, y: 0 } as unknown as Placement];
    expect(validateTeam(formation)).toContain("2.1");
  });
});
