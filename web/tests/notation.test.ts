import { isTile } from "@spirecrown/engine";
import { describe, expect, it } from "vitest";
import { parseTile, tileName } from "../src/notation";

describe("notation", () => {
  it("notation: a1 is (0, 0) and k11 is (10, 10)", () => {
    expect(tileName({ x: 0, y: 0 })).toBe("a1");
    expect(tileName({ x: 10, y: 10 })).toBe("k11");
    expect(tileName({ x: 4, y: 4 })).toBe("e5");
    expect(tileName({ x: 2, y: 9 })).toBe("c10");
  });

  it("notation: a name converts back to its tile", () => {
    expect(parseTile("e5")).toEqual({ x: 4, y: 4 });
    expect(parseTile("c10")).toEqual({ x: 2, y: 9 });
    expect(parseTile("f1")).toEqual({ x: 5, y: 0 });
  });

  it("notation: conversions run both ways on every tile of the board", () => {
    let count = 0;
    for (let x = 0; x <= 10; x++) {
      for (let y = 0; y <= 10; y++) {
        if (isTile(x, y)) {
          count += 1;
          expect(parseTile(tileName({ x, y }))).toEqual({ x, y });
        }
      }
    }
    expect(count).toBe(109);
  });

  it("notation: a tile off the board, or a malformed name, is refused", () => {
    for (const name of [
      "l1",
      "a12",
      "a0",
      "e0",
      "e12",
      "z5",
      "",
      "e",
      "5",
      "5e",
      "ee",
      "e 5",
      "e5x",
    ]) {
      expect(parseTile(name), name).toBeNull();
    }
  });
});
