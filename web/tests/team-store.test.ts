import { DEFAULT_TEAM } from "@spirecrown/engine";
import { describe, expect, it } from "vitest";
import { encodeTeam } from "../src/team-code";
import {
  cleanName,
  findTeam,
  loadTeams,
  saveTeams,
  shownName,
  TEAMS_KEY,
  updateTeams,
} from "../src/team-store";
import type { SavedTeam } from "../src/team-store";
import { memory, sorted, team } from "./helpers";

const FIRST: SavedTeam = { id: "t1", name: "First", code: encodeTeam(DEFAULT_TEAM) };
const SECOND: SavedTeam = {
  id: "t2",
  name: "Second & last",
  code: encodeTeam(team(["knight", "cleric", "pyromancer"])),
};
/** Four Vanguards: it breaks rule 2.5. */
const BROKEN: SavedTeam = {
  id: "t3",
  name: "Too many",
  code: encodeTeam(team(["knight", "knight", "knight", "knight", "cleric"])),
};

describe("team-store", () => {
  it("team-store: saved teams load back as they were saved", () => {
    const storage = memory();
    expect(saveTeams(storage, [FIRST, SECOND])).toBe(true);
    expect(loadTeams(storage)).toEqual([FIRST, SECOND]);
  });

  it("team-store: missing or malformed storage loads as no teams", () => {
    expect(loadTeams({ getItem: () => null })).toEqual([]);
    const stored = [
      "not json {",
      "42",
      "null",
      JSON.stringify({ version: 1, teams: "nope" }),
      JSON.stringify([FIRST]),
    ];
    for (const text of stored) expect(loadTeams({ getItem: () => text }), text).toEqual([]);
  });

  // Plan: a stored team that breaks a rule is kept and shown with the rule, never dropped.
  it("team-store: a stored team that breaks a rule is kept, and findTeam gives the default team for it", () => {
    const storage = memory();
    saveTeams(storage, [FIRST, BROKEN]);
    const teams = loadTeams(storage);
    expect(teams).toEqual([FIRST, BROKEN]);
    expect(findTeam(BROKEN.id, teams)).toEqual(DEFAULT_TEAM);
  });

  // Interface line: DEFAULT_TEAM for "default" or an unknown id, else the team's formation.
  it("team-store: findTeam gives the default team for default or an unknown id, else the saved formation", () => {
    const teams = [FIRST, SECOND];
    expect(findTeam("default", teams)).toEqual(DEFAULT_TEAM);
    expect(findTeam("gone", teams)).toEqual(DEFAULT_TEAM);
    expect(sorted(findTeam("t2", teams))).toEqual(sorted(team(["knight", "cleric", "pyromancer"])));
  });

  it("team-store: saveTeams returns false when setItem throws", () => {
    const refusing = {
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(saveTeams(refusing, [FIRST])).toBe(false);
  });
});

describe("team-store: review fixes", () => {
  // Review: a second tab's teams survive, because a change is made to the teams stored now.
  it("team-store: updateTeams changes the teams as stored now, not as last read", () => {
    const storage = memory();
    saveTeams(storage, [FIRST]);
    const read = loadTeams(storage);
    saveTeams(storage, [FIRST, SECOND]);
    expect(read).toEqual([FIRST]);
    expect(updateTeams(storage, (teams) => teams.filter(({ id }) => id !== "t1"))).toEqual([
      SECOND,
    ]);
    expect(loadTeams(storage)).toEqual([SECOND]);
  });

  // Review: storage this version doesn't know is never written over.
  it("team-store: updateTeams writes nothing over teams stored in a form it doesn't know", () => {
    for (const text of [JSON.stringify({ version: 2, teams: [] }), "not json {", "42"]) {
      const storage = memory();
      storage.setItem(TEAMS_KEY, text);
      expect(
        updateTeams(storage, () => [FIRST]),
        text,
      ).toBeNull();
      expect(storage.getItem(TEAMS_KEY)).toBe(text);
    }
  });

  it("team-store: updateTeams keeps entries it can't read as they were", () => {
    const storage = memory();
    const odd = { id: 7, name: "From a later version", code: ["1", "2"] };
    storage.setItem(TEAMS_KEY, JSON.stringify({ version: 1, teams: [FIRST, odd] }));
    expect(updateTeams(storage, (teams) => [...teams, SECOND])).toEqual([FIRST, SECOND]);
    expect(JSON.parse(storage.getItem(TEAMS_KEY) ?? "")).toEqual({
      version: 1,
      teams: [FIRST, SECOND, odd],
    });
  });

  it("team-store: updateTeams gives null when the browser refuses the write", () => {
    const refusing = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(updateTeams(refusing, () => [FIRST])).toBeNull();
  });

  // Review: names are trimmed and at most 40 characters on every path; an empty one is shown
  // as "Untitled team".
  it("team-store: a name is kept trimmed and at most 40 characters, and shown with a fallback", () => {
    expect(cleanName("  Shield wall  ")).toBe("Shield wall");
    expect(cleanName("x".repeat(60))).toBe("x".repeat(40));
    expect(shownName("   ")).toBe("Untitled team");
    expect(shownName(" Mine ")).toBe("Mine");
  });
});
