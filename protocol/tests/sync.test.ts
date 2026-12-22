// What the page and the server share of account sync: which of two changes is the later one, a
// team as an item's value, the body of a sync, and the data file's name. Each test names the test
// of the account-sync plan it is.
import { describe, expect, it } from "vitest";
import {
  byCodePoint,
  dataFileName,
  fits,
  newer,
  parseSync,
  readTeamValue,
  SYNC_ITEMS,
  TEAM_NAME_MAX,
  teamValue,
} from "../src/index";
import type { SyncItem } from "../src/index";

function team(change: Partial<SyncItem> = {}): SyncItem {
  return { kind: "team", key: "ab-1", value: teamValue("Rush", "1AB"), at: 1000, ...change };
}

function setting(change: Partial<SyncItem> = {}): SyncItem {
  return { kind: "setting", key: "scheme", value: "dark", at: 1000, ...change };
}

function body(items: object[], more: object = {}): string {
  return JSON.stringify({ items, ...more });
}

describe("which change is newer", () => {
  // Plan, test 1: the item with the later stamp is newer.
  it("newer: the later stamp wins", () => {
    const later = { at: 2, value: "a" };
    const earlier = { at: 1, value: "b" };
    expect(newer(later, earlier)).toBe(true);
    expect(newer(earlier, later)).toBe(false);
  });

  // Plan, test 2: two changes with the same stamp, the larger value wins, compared by code point,
  // a deletion counting as the empty string.
  it("newer: at one stamp the larger value by code point wins, and a deletion counts as empty", () => {
    /** Whether the first is newer than the second, and the second than the first, at one stamp. */
    const beats = (first: string | null, second: string | null) => [
      newer({ at: 5, value: first }, { at: 5, value: second }),
      newer({ at: 5, value: second }, { at: 5, value: first }),
    ];
    expect(beats("b", "a")).toEqual([true, false]);
    expect(beats("a", null)).toEqual([true, false]);
    // UTF-16 order would say the opposite: the emoji's first unit, D83D, is below FFFD.
    expect(beats("\u{1F600}", "�")).toEqual([true, false]);
    expect(byCodePoint("\u{1F600}", "�")).toBeGreaterThan(0);
    expect(byCodePoint("�", "\u{1F600}")).toBeLessThan(0);
    expect(byCodePoint("a", "a")).toBe(0);
    expect(beats("a", "a")).toEqual([false, false]);
    expect(beats(null, null)).toEqual([false, false]);
  });
});

describe("a team as an item's value", () => {
  // Plan, test 3: a team's fields always in one order, so that equal teams have equal values.
  it("teamValue: equal teams give equal text, and readTeamValue reads it back", () => {
    const value = teamValue("Rush", "1AB");
    expect(value).toBe('{"name":"Rush","code":"1AB"}');
    expect(readTeamValue(value)).toEqual({ name: "Rush", code: "1AB" });
    expect(readTeamValue("{}")).toBeNull();
    expect(readTeamValue("x")).toBeNull();
  });
});

describe("the body of a sync", () => {
  // Plan, test 4: the key and value rules of each kind, the stamp from 0 to 2^53 - 1, the user
  // handle, and no field the body doesn't name.
  it("parseSync: takes teams and settings, and refuses bad kinds, keys, values, and stamps", () => {
    const items = [
      team(),
      setting(),
      team({ key: "deleted", value: null }),
      team({ key: "first-sync", at: 0 }),
      team({ key: "latest", at: Number.MAX_SAFE_INTEGER }),
    ];
    expect(parseSync(body(items))).toEqual({ items });
    expect(parseSync(body(items, { user: "a2VsdHo" }))).toEqual({ user: "a2VsdHo", items });

    const refused: [string, object][] = [
      ["the kind lesson", { ...team(), kind: "lesson" }],
      ["a team key with a space", team({ key: "ab 1" })],
      [
        "a 41-character team name",
        team({ value: teamValue("x".repeat(TEAM_NAME_MAX + 1), "1AB") }),
      ],
      ["a code with I", team({ value: teamValue("Rush", "1AI") })],
      ["a team's fields in the other order", team({ value: '{"code":"1AB","name":"Rush"}' })],
      ["the setting key Scheme", setting({ key: "Scheme" })],
      ["a 33-character setting value", setting({ value: "x".repeat(33) })],
      ["the stamp -1", team({ at: -1 })],
      ["the stamp 1.5", team({ at: 1.5 })],
      ["a stamp past 2^53 - 1", team({ at: 2 ** 53 })],
      ["an extra field", { ...team(), extra: true }],
    ];
    for (const [what, item] of refused) expect(parseSync(body([item])), what).toBeNull();
    expect(parseSync(body([team()], { extra: true }))).toBeNull();
    expect(parseSync(body([team()], { user: "not a handle" }))).toBeNull();
    expect(parseSync("{")).toBeNull();
  });

  // One item checked as parseSync checks it, so that a device leaves out what would be refused.
  it("fits: an item a sync takes fits, and one it refuses doesn't", () => {
    expect(fits(team())).toBe(true);
    expect(fits(setting({ value: null }))).toBe(true);
    expect(fits(setting({ key: "Scheme" }))).toBe(false);
    expect(fits(team({ value: "{}" }))).toBe(false);
  });

  // Plan, test 5: SYNC_ITEMS, the most items one request may carry.
  it("parseSync: refuses more than 300 items", () => {
    expect(SYNC_ITEMS).toBe(300);
    const items = Array.from({ length: SYNC_ITEMS + 1 }, (_v, each) => team({ key: `t${each}` }));
    expect(parseSync(body(items.slice(0, SYNC_ITEMS)))?.items).toHaveLength(SYNC_ITEMS);
    expect(parseSync(body(items))).toBeNull();
  });
});

describe("the data file", () => {
  // Plan, test 6: spirecrown-<name>-<YYYY-MM-DD>.json, by the UTC date.
  it("dataFileName: names the file by the account and the UTC day", () => {
    expect(dataFileName("keltz", Date.UTC(2026, 11, 10, 23, 30))).toBe(
      "spirecrown-keltz-2026-12-10.json",
    );
  });
});
