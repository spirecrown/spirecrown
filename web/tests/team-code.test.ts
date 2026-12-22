import { formationTiles, UNITS } from "@spirecrown/engine";
import type { Placement, UnitType } from "@spirecrown/engine";
import { fits, teamValue } from "@spirecrown/protocol/sync";
import { describe, expect, it } from "vitest";
import { CODE_TYPES, decodeTeam, encodeTeam, readLink, teamLink } from "../src/team-code";
import { DEFAULT_TEAM, sorted } from "./helpers";

const TILES = formationTiles();

/** The unit type at this place in the code's order, and at the first and last tiles. */
function placed(typeIndex: number, tileIndex: number): Placement[] {
  const { x, y } = TILES[tileIndex] as Placement;
  return [{ type: CODE_TYPES[typeIndex] as UnitType, x, y }];
}

describe("team-code", () => {
  it("team-code: the code types are the 19 unit types, each once, and not the Thornbush", () => {
    expect(CODE_TYPES).toHaveLength(19);
    expect(new Set(CODE_TYPES).size).toBe(19);
    for (const type of CODE_TYPES) expect(UNITS[type].hp, type).toBeGreaterThan(0);
    expect(CODE_TYPES).not.toContain("shrub");
  });

  // Plan: every type on every formation tile, one at a time, decodes to what was encoded.
  it("team-code: every type on every formation tile decodes to what was encoded", () => {
    for (const type of CODE_TYPES) {
      for (const { x, y } of TILES) {
        const one = [{ type, x, y }];
        expect(decodeTeam(encodeTeam(one)), `${type} at ${x},${y}`).toEqual(one);
      }
    }
  });

  // Plan: the default team's code is 21 characters (the version and two for each of ten units).
  it("team-code: the default team's code is 21 characters and decodes to the default team", () => {
    const code = encodeTeam(DEFAULT_TEAM);
    expect(code).toHaveLength(21);
    expect(code.startsWith("1")).toBe(true);
    expect(sorted(decodeTeam(code) ?? [])).toEqual(sorted(DEFAULT_TEAM));
  });

  // Plan: version 1, then two characters a unit for typeIndex × 49 + tileIndex, high character
  // first, tileIndex the tile's place in formationTiles(); 930 is the last index.
  it("team-code: a unit's two characters are typeIndex × 49 + tileIndex in Crockford base32", () => {
    expect(encodeTeam(placed(0, 0))).toBe("100");
    expect(encodeTeam(placed(CODE_TYPES.length - 1, TILES.length - 1))).toBe("1X2");
  });

  // Plan: units are sorted by tile, so a formation has one code.
  it("team-code: two orders of the same formation give the same code", () => {
    expect(encodeTeam([...DEFAULT_TEAM].reverse())).toBe(encodeTeam(DEFAULT_TEAM));
  });

  // Plan: decoding ignores case, spaces, and hyphens, and reads O as 0 and I or L as 1.
  it("team-code: lowercase, spaces, and hyphens decode as the canonical code", () => {
    const code = encodeTeam(DEFAULT_TEAM);
    const spaced = code.replace(/(.{4})/g, "$1 ");
    const hyphenated = code.replace(/(.{3})/g, "$1-");
    for (const variant of [code.toLowerCase(), spaced, hyphenated, ` ${code.toLowerCase()} `]) {
      expect(decodeTeam(variant), variant).toEqual(decodeTeam(code));
    }
  });

  it("team-code: O reads as 0 and I or L as 1", () => {
    const code = encodeTeam(placed(0, 0));
    expect(code).toContain("0");
    expect(code).toContain("1");
    const expected = decodeTeam(code);
    expect(expected).not.toBeNull();
    for (const [zero, one] of [
      ["O", "I"],
      ["o", "l"],
      ["O", "L"],
    ] as const) {
      const variant = code.replaceAll("0", zero).replaceAll("1", one);
      expect(decodeTeam(variant), variant).toEqual(expected);
    }
  });

  // Plan: an unknown version, a character outside the alphabet, an odd length, or an index past 930.
  it("team-code: an unknown version decodes to null", () => {
    const code = encodeTeam(DEFAULT_TEAM);
    for (const version of ["0", "2", "Z"]) {
      expect(decodeTeam(version + code.slice(1)), version).toBeNull();
    }
  });

  it("team-code: a character outside the alphabet decodes to null", () => {
    const code = encodeTeam(DEFAULT_TEAM);
    for (const bad of ["U", "!", "é"]) {
      expect(decodeTeam(`${code.slice(0, 5)}${bad}${code.slice(6)}`), bad).toBeNull();
    }
  });

  it("team-code: a code with half a unit decodes to null", () => {
    expect(decodeTeam(encodeTeam(DEFAULT_TEAM).slice(0, -1))).toBeNull();
    expect(decodeTeam("1000")).toBeNull();
  });

  it("team-code: an index past 930 decodes to null, and 930 itself decodes", () => {
    expect(decodeTeam("1X2")).not.toBeNull();
    expect(decodeTeam("1X3")).toBeNull();
    expect(decodeTeam("1ZZ")).toBeNull();
  });

  // Plan: readLink(teamLink(code, name)) gives back the code and a name with spaces and &.
  it("team-code: a link gives back the code and a name containing spaces and an ampersand", () => {
    const code = encodeTeam(DEFAULT_TEAM);
    const name = "Sam & Alex's fast team";
    const link = teamLink(code, name);
    expect(link.startsWith("/team#t=")).toBe(true);
    const hash = new URL(link, "https://spirecrown.test").hash;
    expect(readLink(hash)).toEqual({ code, name });
  });

  // Performance budgets plan, decision 10: links go to the clean address, with no redirect.
  it("team code: a link to play with a team is /play with the team in the hash", () => {
    expect(teamLink("CODE", "Name", "play")).toBe("/play#t=CODE&n=Name");
  });

  // Interface lines: a link with no name gives a null name, and a hash with no code is no link.
  it("team-code: a hash with a code and no name reads with a null name, and one with no code reads as null", () => {
    expect(readLink("#t=100")).toEqual({ code: "100", name: null });
    expect(readLink("#n=Lonely")).toBeNull();
    expect(readLink("")).toBeNull();
  });
});

describe("team-code: review fixes", () => {
  // Review: a code with no units isn't a team, so "1" and its look-alikes are refused.
  it("team-code: a code with no units decodes to null", () => {
    for (const code of ["1", "I", "l", " 1 "]) expect(decodeTeam(code), code).toBeNull();
  });

  // Review: a long #t= link could freeze the tab, so a code is at most a unit on every tile.
  it("team-code: a unit on every formation tile decodes, and anything longer is refused", () => {
    const full = formationTiles().map((tile) => ({ type: "barrier-ward" as const, ...tile }));
    const code = encodeTeam(full);
    expect(code).toHaveLength(1 + 2 * 49);
    expect(decodeTeam(code)).toHaveLength(49);
    expect(decodeTeam(`${code}00`)).toBeNull();
    expect(decodeTeam(`1${"00".repeat(500_000)}`)).toBeNull();
  });

  // Review: protocol's sync holds a share code to a pattern of its own, so every code made here
  // must fit it, or the team would never sync.
  it("team-code: the longest codes, with every character of the alphabet, fit a synced team", () => {
    for (const type of [CODE_TYPES[0], CODE_TYPES.at(-1)] as UnitType[]) {
      const code = encodeTeam(TILES.map(({ x, y }) => ({ type, x, y })));
      const value = teamValue("Team", code);
      expect(fits({ kind: "team", key: "t1", value, at: 0 }), code).toBe(true);
    }
  });
});
