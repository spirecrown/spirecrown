import { describe, expect, it } from "vitest";
import { apply, effects, movableTiles } from "../src/index";
import type { Direction, GameState, Side } from "../src/index";
import type { Piece } from "./helpers";
import {
  arena,
  attack,
  expectRefused,
  expectTiles,
  move,
  NORTH_SPARE,
  pass,
  play,
  ring,
  SOUTH_SPARE,
  tiles,
  unit,
} from "./helpers";

/** A north knight n1 at (2,0), whose only ways out are (3,0) and (2,1). */
function cornered(north: Piece[], south: Piece[], first: Side = "north"): GameState {
  return arena([["knight", 2, 0], ...north], south, first);
}

const ENEMY_AT_2_1: Piece[] = [
  ["knight", 2, 1],
  ["knight", 2, 10],
];

/** What n1 reaches through (3,0) alone. */
const THROUGH_3_0 = tiles([4, 0], [3, 1], [5, 0], [4, 1], [3, 2]);

/** Positions where north's unit n2 at (3,0) cannot step aside and an enemy holds (2,1). */
const STUCK: [string, () => GameState][] = [
  [
    "focusing",
    () => play(cornered([["frost-golem", 3, 0]], ENEMY_AT_2_1), attack("n2", 2, 1), pass),
  ],
  [
    "paralyzed",
    () => {
      const south: Piece[] = [
        ["knight", 2, 1],
        ["frost-golem", 5, 2],
      ];
      return play(cornered([["cleric", 3, 0]], south, "south"), attack("s2", 3, 0));
    },
  ],
  [
    "under a Barrier",
    () => {
      const north: Piece[] = [
        ["cleric", 3, 0],
        ["barrier-ward", 6, 2],
      ];
      return play(cornered(north, ENEMY_AT_2_1), attack("n3", 3, 0), pass);
    },
  ],
  [
    "poisoned",
    () => {
      const north: Piece[] = [
        ["cleric", 3, 0],
        ["poison-wisp", 5, 0],
      ];
      return play(cornered(north, ENEMY_AT_2_1), attack("n3", 5, 0), pass);
    },
  ],
];

function facingAfter(state: GameState, x: number, y: number): Direction | null {
  return unit(play(state, move("n1", x, y)), "n1").facing;
}

describe("4. movement", () => {
  it("4.1: a unit may end on any empty tile within its Movement", () => {
    const state = arena([["knight", 5, 5]], [["knight", 2, 10]]);
    expectTiles(movableTiles(state, "n1"), ring(5, 5, 1, 3));
    expect(unit(play(state, move("n1", 7, 6)), "n1")).toMatchObject({ x: 7, y: 6 });
  });

  it("4.1: a unit cannot move farther than its Movement", () => {
    const state = arena([["knight", 5, 5]], [["knight", 2, 10]]);
    expectRefused(() => apply(state, move("n1", 5, 9)), "4.1");
  });

  it.each(["lightning-ward", "barrier-ward"] as const)("4.1: a %s cannot move", (ward) => {
    const state = arena(
      [
        [ward, 5, 2],
        ["knight", 8, 0],
      ],
      [["knight", 2, 10]],
    );
    expect(movableTiles(state, "n1")).toEqual([]);
    expectRefused(() => apply(state, move("n1", 5, 3)));
  });

  it("4.2: a unit cannot enter a tile that holds an enemy", () => {
    const south: Piece[] = [["knight", 3, 0], ...ENEMY_AT_2_1];
    const state = cornered([], south);
    expect(movableTiles(state, "n1")).toEqual([]);
    expectRefused(() => apply(state, move("n1", 3, 0)), "4.2");
    expectRefused(() => apply(state, move("n1", 4, 0)));
  });

  it("4.2: a unit cannot end on a tile that holds a unit of its own team", () => {
    const state = cornered([["cleric", 3, 0]], [["knight", 2, 10]]);
    expect(movableTiles(state, "n1")).not.toContainEqual({ x: 3, y: 0 });
    expectRefused(() => apply(state, move("n1", 3, 0)), "4.2");
  });

  it("4.3: a unit passes through friendly units, which step aside", () => {
    const north: Piece[] = [
      ["knight", 3, 0],
      ["knight", 2, 1],
    ];
    const state = cornered(north, [["knight", 2, 10]]);
    const beyond = tiles([4, 0], [3, 1], [2, 2], [1, 1], [5, 0], [4, 1], [3, 2], [2, 3], [1, 2]);
    expectTiles(movableTiles(state, "n1"), beyond);
    expect(unit(play(state, move("n1", 5, 0)), "n1")).toMatchObject({ x: 5, y: 0, facing: "E" });
  });

  it("4.3: a friendly unit steps aside even with an enemy on the other way out", () => {
    const state = cornered([["cleric", 3, 0]], ENEMY_AT_2_1);
    expectTiles(movableTiles(state, "n1"), THROUGH_3_0);
  });

  it.each(["beast-rider", "berserker", "dragon-tyrant", "lightning-ward", "barrier-ward"] as const)(
    "4.4: a %s never steps aside",
    (blocker) => {
      const state = cornered([[blocker, 3, 0]], ENEMY_AT_2_1);
      expect(movableTiles(state, "n1")).toEqual([]);
    },
  );

  it("4.4: a Shrub never steps aside", () => {
    const state = cornered([["furgon", 5, 1]], [["knight", 2, 10]]);
    const grown = play(state, attack("n2", 3, 1), pass, pass);
    expect(grown.toMove).toBe("north");
    expect(movableTiles(grown, "n1")).toEqual([]);
  });

  it("4.5: a Frost Golem that is not focusing steps aside", () => {
    const state = cornered([["frost-golem", 3, 0]], ENEMY_AT_2_1);
    expectTiles(movableTiles(state, "n1"), THROUGH_3_0);
  });

  it.each(STUCK)("4.5: a unit that is %s cannot step aside", (_condition, build) => {
    const state = build();
    expect(state).toMatchObject({ toMove: "north", result: null });
    expect(movableTiles(state, "n1")).toEqual([]);
  });

  it.each([
    ["mud-golem", 24],
    ["dragon-tyrant", 16],
    ["poison-wisp", 33],
  ] as const)("4.6: a %s lands on any of the %i empty tiles in range", (type, count) => {
    const south: Piece[] = [["knight", 3, 0], ...ENEMY_AT_2_1];
    const state = arena(
      [
        [type, 2, 0],
        ["knight", 8, 4],
      ],
      south,
    );
    const landings = movableTiles(state, "n1");
    expect(landings).toHaveLength(count);
    expect(landings).toContainEqual({ x: 4, y: 0 });
    expect(landings).toContainEqual({ x: 2, y: 2 });
    expect(landings).not.toContainEqual({ x: 3, y: 0 });
    expect(landings).not.toContainEqual({ x: 2, y: 1 });
    expect(landings).not.toContainEqual({ x: 1, y: 0 });
    expect(unit(play(state, move("n1", 4, 0)), "n1")).toMatchObject({ x: 4, y: 0 });
  });

  it("4.7: after a move the unit faces the way of its last step", () => {
    const state = arena([["knight", 5, 5]], [["knight", 2, 10]]);
    expect(facingAfter(state, 5, 4)).toBe("N");
    expect(facingAfter(state, 8, 5)).toBe("E");
    expect(facingAfter(state, 5, 8)).toBe("S");
    expect(facingAfter(state, 2, 5)).toBe("W");
  });

  it("4.7: a teleporting unit faces toward its destination", () => {
    const state = arena([["mud-golem", 5, 5], NORTH_SPARE], [["knight", 2, 10]]);
    expect(facingAfter(state, 5, 2)).toBe("N");
    expect(facingAfter(state, 8, 6)).toBe("E");
    expect(facingAfter(state, 4, 8)).toBe("S");
    expect(facingAfter(state, 2, 4)).toBe("W");
  });

  it.each([
    ["S", 7, 7],
    ["E", 7, 7],
    ["N", 7, 3],
    ["W", 3, 7],
  ] as const)(
    "4.7: a unit facing %s that teleports diagonally to (%i, %i) keeps its facing",
    (facing, x, y) => {
      const state = arena([["mud-golem", 5, 5, { facing }], NORTH_SPARE], [["knight", 2, 10]]);
      expect(facingAfter(state, x, y)).toBe(facing);
    },
  );

  it("4.8: of two shortest paths, the one with no friendly unit on it is taken", () => {
    const south: Piece[] = [["knight", 2, 10]];
    const friendEast = arena(
      [
        ["knight", 5, 5],
        ["cleric", 6, 5],
      ],
      south,
    );
    expect(facingAfter(friendEast, 6, 6)).toBe("E");

    const friendSouth = arena(
      [
        ["knight", 5, 5],
        ["cleric", 5, 6],
      ],
      south,
    );
    expect(facingAfter(friendSouth, 6, 6)).toBe("S");
  });

  it("4.8: a path an enemy stands on is not taken", () => {
    const state = arena(
      [["knight", 5, 5]],
      [
        ["knight", 6, 5],
        ["knight", 2, 10],
      ],
    );
    expect(facingAfter(state, 6, 6)).toBe("E");
  });
});

describe("moving out of a focus", () => {
  it("7.4: a caster walks through friends its own spell held, since the command ends the spell", () => {
    const state = arena(
      [
        ["enchantress", 5, 2],
        ["knight", 5, 3],
        ["knight", 4, 2],
        ["knight", 6, 2],
        ["cleric", 5, 1],
      ],
      [SOUTH_SPARE],
    );
    // North's turns pass by themselves while she waits, so south passes until she is ready.
    let held = play(state, attack("n1", 5, 2));
    while (held.toMove !== "north") held = play(held, pass);
    expect(effects(held, "n2").paralyzed).toBe(true);
    expect(movableTiles(held, "n1")).toContainEqual({ x: 5, y: 4 });
    expect(unit(play(held, move("n1", 5, 4)), "n1")).toMatchObject({ x: 5, y: 4, focus: null });
  });
});
