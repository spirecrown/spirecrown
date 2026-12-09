import { describe, expect, it } from "vitest";
import {
  addBlocker,
  createGame,
  DEFAULT_TEAM,
  formationTiles,
  isTile,
  placesFor,
  RuleError,
  TEAM_PLACES,
  unitLimit,
  validateTeam,
} from "../src/index";
import type { Placement, UnitType } from "../src/index";
import { formation } from "./helpers";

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

  it("2.7: the default team is legal and matches the rule's ten tiles", () => {
    expect(DEFAULT_TEAM).toHaveLength(10);
    expect(validateTeam(DEFAULT_TEAM)).toEqual([]);
    const tiles = DEFAULT_TEAM.map(({ type, x, y }) => `${type} ${x},${y}`).sort();
    expect(tiles).toEqual(
      [
        "cleric 5,0",
        "dark-magic-witch 2,1",
        "pyromancer 3,1",
        "pyromancer 7,1",
        "enchantress 8,1",
        "assassin 1,2",
        "knight 4,2",
        "knight 5,2",
        "knight 6,2",
        "scout 9,2",
      ].sort(),
    );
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

describe("the team helpers", () => {
  it("1.5: formationTiles has the 49 tiles of rows 0 to 4, on the board, row by row", () => {
    const tiles = formationTiles();
    expect(tiles).toHaveLength(49);
    expect(new Set(tiles.map(({ x, y }) => `${x},${y}`)).size).toBe(49);
    for (const { x, y } of tiles) {
      expect(isTile(x, y), `${x},${y}`).toBe(true);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(4);
    }
    const rows = tiles.map(({ y }) => y);
    expect(rows).toEqual([...rows].sort((a, b) => a - b));
  });

  it("2.5: addBlocker gives 2.5 for a fourth Knight and null for an eighth Pyromancer", () => {
    expect(addBlocker(formation(["cleric", ...many("knight", 3)]), "knight")).toBe("2.5");
    expect(addBlocker(formation(many("pyromancer", 7)), "pyromancer")).toBeNull();
  });

  it("2.1: addBlocker gives 2.1 for an eleventh unit, a Dragon Tyrant with 9 places used, and a Shrub", () => {
    expect(addBlocker(formation(many("cleric", 10)), "cleric")).toBe("2.1");
    expect(addBlocker(formation(many("cleric", 9)), "dragon-tyrant")).toBe("2.1");
    expect(addBlocker(formation(["knight"]), "shrub")).toBe("2.1");
  });

  // Interface lines: the places a type takes and the limit it has, from the same tables as validateTeam.
  it("2.1, 2.2, 2.5: TEAM_PLACES is 10, a Dragon Tyrant takes 2 places, and unitLimit follows the limits", () => {
    expect(TEAM_PLACES).toBe(10);
    expect(placesFor("dragon-tyrant")).toBe(2);
    expect(placesFor("knight")).toBe(1);
    for (const [type, limit] of LIMITS) expect(unitLimit(type), type).toBe(limit);
    for (const type of UNLIMITED) expect(unitLimit(type), type).toBeNull();
  });
});

describe("team: review fixes", () => {
  // Review: validateTeam counted every type once per unit; a formation as big as a code allows
  // is counted once per type and still names each rule.
  it("2.5: a unit on every formation tile is checked once per type", () => {
    const full: Placement[] = formationTiles().map((tile, index) => ({
      type: index % 2 === 0 ? "knight" : "scout",
      ...tile,
    }));
    expect(validateTeam(full)).toEqual(["2.1", "2.5"]);
  });
});
