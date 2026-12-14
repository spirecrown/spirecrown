// The name rules, the name filter, and recovery codes, in Node.
import { describe, expect, it } from "vitest";
import { nameKeys, nameProblem } from "@spirecrown/protocol";
import { unacceptable, WORDS } from "../src/names";
import { hashOf, newCodes, normalizeCode } from "../src/recovery";
import { counting } from "./helpers";

describe("names", () => {
  it("names: lichess's rules: 2 to 20 characters, a letter first, a letter or number last, no two separators in a row", () => {
    for (const name of ["ab", "Keltz_7", "a-b_c", "a".repeat(20)]) {
      expect(nameProblem(name)).toBeNull();
    }
    for (const name of ["a", "a".repeat(21), ""]) expect(nameProblem(name)).toBe("length");
    for (const name of ["7up", "_ab"]) expect(nameProblem(name)).toBe("start");
    for (const name of ["ab_", "ab-"]) expect(nameProblem(name)).toBe("end");
    for (const name of ["a__b", "a-_b", "a b", "añb"]) expect(nameProblem(name)).toBe("characters");
  });

  // Changed from the plan, whose one key couldn't make ALICE and AIice both Alice without making
  // every i an l: names clash by either of two keys.
  it("names: two names clash by case, or by the confusables 1, I, and l, 0 and O, and m and rn", () => {
    const clash = (one: string, other: string) => {
      const keys = nameKeys(other);
      return nameKeys(one).some((key, each) => key === keys[each]);
    };
    for (const name of ["AIice", "a1ice", "ALICE"]) expect(clash(name, "Alice"), name).toBe(true);
    expect(clash("Mom", "rnorn")).toBe(true);
    expect(clash("B0b", "bob")).toBe(true);
    for (const [one, other] of [
      ["al_ice", "al-ice"],
      ["Ali", "All"],
      ["Mike", "Mlke"],
      ["Bill", "Blll"],
    ] as const) {
      expect(clash(one, other), `${one} and ${other}`).toBe(false);
    }
  });

  it("names: an offensive word is found through case, separators, repeated letters, and lookalike digits", () => {
    const word = WORDS.find((each) => /^[a-z]{5,}$/.test(each) && /[os]/.test(each));
    if (!word) throw new Error("the list has no long word with an o or an s");
    const [first = "", second = "", ...rest] = word;
    const spellings = [
      word,
      word.toUpperCase(),
      [...word].join("_"),
      `${first}${second.repeat(3)}${rest.join("")}`,
      word.replaceAll("o", "0").replaceAll("s", "5"),
    ];
    for (const spelling of spellings) expect(unacceptable(spelling), spelling).toBe(true);
    expect(unacceptable("Keltz")).toBe(false);
  });

  it("names: reserved names are refused whole, and reserved words anywhere", () => {
    for (const name of [
      "admin",
      "ADMIN",
      "Mod",
      "rnod",
      "guest",
      "TheModerator",
      "spirecrown_fan",
    ]) {
      expect(unacceptable(name), name).toBe(true);
    }
    for (const name of ["Admiral", "Modest", "Guestly"]) {
      expect(unacceptable(name), name).toBe(false);
    }
  });
});

describe("recovery codes", () => {
  it("recovery: ten codes of 24 Crockford characters, shown in six groups of four", async () => {
    const { shown, hashes } = newCodes(counting());
    expect(new Set(shown).size).toBe(10);
    for (const code of shown) {
      expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$/);
    }
    expect(await hashes).toEqual(
      await Promise.all(shown.map((code) => hashOf(normalizeCode(code)))),
    );
  });

  // Corrected from the plan, whose second spelling, `ZEo0`, put the o in place of the 6: it is
  // `ZE6o`, an o for the 0.
  it("recovery: a code typed in lowercase, with spaces, or with I, L, and O for 1, 1, and 0 matches its hash", async () => {
    const hash = await hashOf(normalizeCode("7KQ2-MXW9-PD3R-T8BN-4HCA-ZE60"));
    for (const typed of ["7kq2 mxw9 pd3r t8bn 4hca ze60", "7KQ2-MXW9-PD3R-T8BN-4HCA-ZE6o"]) {
      expect(await hashOf(normalizeCode(typed))).toBe(hash);
    }
    const one = await hashOf(normalizeCode("1KQ2-MXW9-PD3R-T8BN-4HCA-ZE60"));
    for (const typed of ["IKQ2-MXW9-PD3R-T8BN-4HCA-ZE6O", "lkq2mxw9pd3rt8bn4hcaze60"]) {
      expect(await hashOf(normalizeCode(typed))).toBe(one);
    }
  });
});
