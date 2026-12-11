import { COMPUTER_TEAMS } from "@spirecrown/engine";
import type { Level } from "@spirecrown/engine";
import { describe, expect, it } from "vitest";
import { drawTeam, PREPARED_TEAMS } from "../src/computer-teams";
import { TEAM_NAMES } from "../src/names";
import { decodeTeam } from "../src/team-code";

const LEVELS: Level[] = ["easy", "normal", "hard"];

describe("computer teams", () => {
  // Plan, test 16: a prepared team is offered as a saved team is, under an id no saved team has.
  it("computer teams: each prepared team has an id starting prepared:, its name, its formation, and its formation's code", () => {
    expect(PREPARED_TEAMS).toHaveLength(COMPUTER_TEAMS.length);
    COMPUTER_TEAMS.forEach(({ id, formation, levels }, index) => {
      const team = PREPARED_TEAMS[index];
      expect(team?.id).toBe(`prepared:${id}`);
      expect(team?.name).toBe(TEAM_NAMES[id]);
      expect(team?.formation).toEqual(formation);
      // Review: in the same order, as the page fields the team from its code, since the units'
      // ids follow the order and the team's record holds only in its own.
      expect(decodeTeam(team?.code ?? "")).toEqual(formation);
      expect(team?.levels).toEqual(levels);
    });
  });

  // Plan, test 17.
  it("computer teams: drawTeam draws from the level's teams only", () => {
    for (const level of LEVELS) {
      for (const draw of [0, 0.5, 0.999]) {
        expect(drawTeam(level, () => draw, null).levels, `${level} at ${draw}`).toContain(level);
      }
    }
  });

  // Plan, test 18: a uniform draw would bring the team just played again one game in four.
  it("computer teams: drawTeam never draws the last team again when the level has another", () => {
    for (const level of LEVELS) {
      for (const last of PREPARED_TEAMS.filter((team) => team.levels.includes(level))) {
        for (const draw of [0, 0.25, 0.5, 0.75, 0.999]) {
          expect(drawTeam(level, () => draw, last.id).id, `${level} at ${draw}`).not.toBe(last.id);
        }
      }
    }
  });

  // Plan, test 19.
  it("computer teams: drawTeam takes the team at random × the teams left, in order", () => {
    expect(drawTeam("easy", () => 0, null).name).toBe("Flank March");
    expect(drawTeam("easy", () => 0.999, null).name).toBe("Twin Menders");
    expect(drawTeam("easy", () => 0, "prepared:flank-march").name).toBe("Hexer Wall");
  });
});
