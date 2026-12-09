import { describe, expect, it } from "vitest";
import { attackableTiles, createGame, distance, isTile, validateTeam } from "../src/index";
import type { Placement } from "../src/index";
import { arena, expectTiles, formation, tiles, unit } from "./helpers";

describe("1. the board", () => {
  it("1.1: the board has 109 tiles", () => {
    let count = 0;
    for (let x = -1; x <= 11; x++) {
      for (let y = -1; y <= 11; y++) {
        if (isTile(x, y)) count++;
      }
    }
    expect(count).toBe(109);
  });

  it("1.1: three tiles are cut from each corner", () => {
    const cut = tiles(
      [0, 0],
      [1, 0],
      [0, 1],
      [10, 0],
      [9, 0],
      [10, 1],
      [0, 10],
      [1, 10],
      [0, 9],
      [10, 10],
      [9, 10],
      [10, 9],
    );
    for (const { x, y } of cut) expect(isTile(x, y), `(${x}, ${y})`).toBe(false);

    const kept = tiles(
      [2, 0],
      [8, 0],
      [1, 1],
      [9, 1],
      [0, 2],
      [10, 2],
      [0, 8],
      [10, 8],
      [1, 9],
      [9, 9],
      [2, 10],
      [8, 10],
      [5, 5],
    );
    for (const { x, y } of kept) expect(isTile(x, y), `(${x}, ${y})`).toBe(true);
  });

  it("1.1: nothing outside columns and rows 0 to 10 is a tile", () => {
    for (const { x, y } of tiles([-1, 5], [11, 5], [5, -1], [5, 11])) {
      expect(isTile(x, y), `(${x}, ${y})`).toBe(false);
    }
  });

  it("1.2: a tile touches its four orthogonal neighbors and no diagonal", () => {
    const state = arena([["knight", 5, 5]], [["knight", 2, 10]]);
    expectTiles(attackableTiles(state, "n1"), tiles([5, 4], [6, 5], [5, 6], [4, 5]));
  });

  it("1.2: a tile at the edge touches only the neighbors that are on the board", () => {
    const state = arena([["knight", 2, 0]], [["knight", 2, 10]]);
    expectTiles(attackableTiles(state, "n1"), tiles([3, 0], [2, 1]));
  });

  it("1.2: distance is the columns apart plus the rows apart", () => {
    expect(distance({ x: 1, y: 1 }, { x: 4, y: 5 })).toBe(7);
    expect(distance({ x: 4, y: 5 }, { x: 1, y: 1 })).toBe(7);
    expect(distance({ x: 5, y: 5 }, { x: 5, y: 5 })).toBe(0);
    expect(distance({ x: 5, y: 5 }, { x: 5, y: 4 })).toBe(1);
  });

  it("1.3: the wards face no direction", () => {
    const north = formation(["knight", "lightning-ward", "barrier-ward"]);
    const state = createGame({ north, south: formation(["knight"]), first: "north" });
    expect(unit(state, "n1").facing).toBe("S");
    expect(unit(state, "n2").facing).toBeNull();
    expect(unit(state, "n3").facing).toBeNull();
  });

  it("1.5: a formation may use the 49 tiles of rows 0 to 4", () => {
    let legal = 0;
    for (let x = 0; x <= 10; x++) {
      for (let y = 0; y <= 10; y++) {
        if (validateTeam([{ type: "knight", x, y }]).length === 0) legal++;
      }
    }
    expect(legal).toBe(49);
    expect(validateTeam([{ type: "knight", x: 5, y: 4 }])).toEqual([]);
  });

  it("1.5: row 5 starts empty", () => {
    expect(validateTeam([{ type: "knight", x: 5, y: 5 }])).toEqual(["1.5"]);
  });

  it("1.5: a formation cannot use a tile that is cut from the board", () => {
    expect(validateTeam([{ type: "knight", x: 0, y: 0 }])).toEqual(["1.5"]);
    expect(validateTeam([{ type: "knight", x: 10, y: 1 }])).toEqual(["1.5"]);
  });

  it("1.5: two units cannot start on one tile", () => {
    const stacked: Placement[] = [
      { type: "knight", x: 5, y: 2 },
      { type: "cleric", x: 5, y: 2 },
    ];
    expect(validateTeam(stacked)).toEqual(["1.5"]);
  });

  it("1.5: the north formation stands where it is given, with ids in formation order", () => {
    const north: Placement[] = [
      { type: "knight", x: 2, y: 0 },
      { type: "cleric", x: 9, y: 4 },
    ];
    const state = createGame({ north, south: formation(["knight"]), first: "north" });
    expect(unit(state, "n1")).toMatchObject({ type: "knight", side: "north", x: 2, y: 0 });
    expect(unit(state, "n2")).toMatchObject({ type: "cleric", side: "north", x: 9, y: 4 });
  });

  it("1.5: the south formation is turned half a circle", () => {
    const south: Placement[] = [
      { type: "knight", x: 2, y: 0 },
      { type: "cleric", x: 9, y: 4 },
    ];
    const state = createGame({ north: formation(["knight"]), south, first: "north" });
    expect(unit(state, "s1")).toMatchObject({ type: "knight", side: "south", x: 8, y: 10 });
    expect(unit(state, "s2")).toMatchObject({ type: "cleric", side: "south", x: 1, y: 6 });
  });

  it("1.6: units start facing the other side", () => {
    const team = formation(["knight", "cleric"]);
    const state = createGame({ north: team, south: team, first: "north" });
    expect(unit(state, "n1").facing).toBe("S");
    expect(unit(state, "n2").facing).toBe("S");
    expect(unit(state, "s1").facing).toBe("N");
    expect(unit(state, "s2").facing).toBe("N");
  });
});
