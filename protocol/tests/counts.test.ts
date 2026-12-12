import { describe, expect, expectTypeOf, it } from "vitest";
import { apply, createGame } from "@spirecrown/engine";
import type { GameState, Level, Result } from "@spirecrown/engine";
import {
  consistent,
  endedCount,
  LESSON_IDS,
  lessonEnded,
  lessonStarted,
  LEVELS,
  parseGameCount,
  startedCount,
} from "../src/index";
import type { GameCount } from "../src/index";
import { DUEL, setupOf } from "./helpers";

const BEGUN = createGame(setupOf(DUEL, DUEL));

/** The duel at this turn, with this result. */
function ended(result: Result | null, turn = 9): GameState {
  return { ...BEGUN, turn, result };
}

const STARTED = startedCount("computer", "hard");
const ENDED: GameCount = {
  event: "game-ended",
  mode: "computer",
  level: "easy",
  ending: "units",
  winner: "player",
  turns: 12,
};

/** Counts whose fields disagree, each with what is wrong with it. */
const INCONSISTENT: [string, GameCount][] = [
  ["a screen game with a level", { ...startedCount("screen", ""), level: "easy" }],
  ["a game against the computer with no level", { ...STARTED, level: "" }],
  ["a start with an ending", { ...STARTED, ending: "units" }],
  ["a start with a winner", { ...STARTED, winner: "player" }],
  ["a start with turns", { ...STARTED, turns: 3 }],
  ["an end with no ending", { ...ENDED, ending: "", winner: "" }],
  ["an end at turn 0", { ...ENDED, turns: 0 }],
  ["a won game against the computer with no winner", { ...ENDED, winner: "" }],
  [
    "a screen game with a winner",
    { ...ENDED, mode: "screen", level: "", ending: "surrender", winner: "player" },
  ],
  ["a left game with a winner", { ...ENDED, ending: "left", winner: "computer" }],
];

/** Lesson counts whose fields disagree, or game counts with a lesson's, each with what is wrong. */
const INCONSISTENT_LESSONS: [string, GameCount][] = [
  ["a game with a lesson's id", { ...startedCount("computer", "easy"), level: "focus" }],
  ["a game that was finished", { ...ENDED, ending: "finished", winner: "" }],
  ["a lesson with a level", { ...lessonStarted("focus"), level: "easy" }],
  ["a lesson against the computer", { ...lessonStarted("focus"), mode: "computer" }],
  ["a lesson event on a game", { ...startedCount("screen", ""), event: "lesson-started" }],
  ["a lesson finished with no step", lessonEnded("focus", 0, true)],
  ["a lesson with a winner", { ...lessonEnded("focus", 2, true), winner: "player" }],
  ["a lesson started with steps", { ...lessonStarted("focus"), turns: 1 }],
  ["a lesson that ended at the start", { ...lessonStarted("focus"), ending: "left" }],
  ["a lesson ended with no ending", { ...lessonEnded("focus", 2, false), ending: "" }],
  ["a lesson with a game's ending", { ...lessonEnded("focus", 2, false), ending: "units" }],
  ["a lesson past its steps", lessonEnded("focus", 21, false)],
];

describe("game counts", () => {
  it("counts: startedCount has no ending, no winner, and turn 0", () => {
    expect(STARTED).toEqual({
      event: "game-started",
      mode: "computer",
      level: "hard",
      ending: "",
      winner: "",
      turns: 0,
    });
    expect(consistent(STARTED)).toBe(true);
  });

  it("counts: endedCount names each ending", () => {
    const surrendered = apply(BEGUN, { type: "surrender", side: "north" }).state;
    const cases: [GameState, boolean, string][] = [
      [ended({ kind: "win", winner: "south", by: "units" }, 14), false, "units"],
      [surrendered, false, "surrender"],
      [surrendered, true, "timeout"],
      [ended({ kind: "draw", by: "units" }), false, "draw-units"],
      [ended({ kind: "draw", by: "passes" }, 31), false, "draw-passes"],
      [ended({ kind: "draw", by: "no-contact" }), false, "draw-no-contact"],
      [ended(null, 5), false, "left"],
    ];
    for (const [state, byClock, ending] of cases) {
      const count = endedCount("screen", "", state, byClock, null);
      expect(count, ending).toEqual({
        event: "game-ended",
        mode: "screen",
        level: "",
        ending,
        winner: "",
        turns: state.turn,
      });
      expect(consistent(count), ending).toBe(true);
    }
  });

  it("counts: the winner is the player or the computer only in a won game against the computer", () => {
    const winner = (state: GameState, computer: "north" | null) =>
      endedCount(computer ? "computer" : "screen", computer ? "normal" : "", state, false, computer)
        .winner;
    const north = ended({ kind: "win", winner: "north", by: "units" });
    const south = ended({ kind: "win", winner: "south", by: "surrender" });
    expect(winner(north, "north")).toBe("computer");
    expect(winner(south, "north")).toBe("player");
    expect(winner(ended({ kind: "draw", by: "passes" }), "north")).toBe("");
    expect(winner(ended(null), "north")).toBe("");
    expect(winner(north, null)).toBe("");
    expect(consistent(endedCount("computer", "normal", north, false, "north"))).toBe(true);
  });

  it("counts: consistent refuses fields that disagree", () => {
    for (const [what, count] of INCONSISTENT) expect(consistent(count), what).toBe(false);
  });

  it("counts: lessonStarted and lessonEnded are consistent, and lesson fields on a game are not", () => {
    expect(lessonStarted("focus")).toEqual({
      event: "lesson-started",
      mode: "lesson",
      level: "focus",
      ending: "",
      winner: "",
      turns: 0,
    });
    expect(lessonEnded("focus", 2, false)).toMatchObject({
      event: "lesson-ended",
      ending: "left",
      turns: 2,
    });
    expect(lessonEnded("focus", 3, true)).toMatchObject({ ending: "finished", turns: 3 });
    for (const id of LESSON_IDS) {
      expect(consistent(lessonStarted(id)), id).toBe(true);
      expect(consistent(lessonEnded(id, 0, false)), id).toBe(true);
      expect(consistent(lessonEnded(id, 1, true)), id).toBe(true);
    }
    for (const [what, count] of INCONSISTENT_LESSONS) expect(consistent(count), what).toBe(false);
  });

  it("parseGameCount accepts a page's count, and refuses anything else", () => {
    const accepted: GameCount[] = [
      STARTED,
      ENDED,
      startedCount("screen", ""),
      { ...ENDED, mode: "screen", level: "", ending: "draw-passes", winner: "", turns: 31 },
      lessonStarted("moving"),
      lessonEnded("first-game", 2, true),
    ];
    for (const count of accepted) expect(parseGameCount(JSON.stringify(count))).toEqual(count);

    const refused: [string, unknown][] = [
      ["an extra field", { ...STARTED, room: "k7m2q9xr4t" }],
      ["an online game", startedCount("online", "")],
      ["an unknown ending", { ...ENDED, ending: "resigned" }],
      ["negative turns", { ...ENDED, ending: "left", winner: "", turns: -1 }],
      ["fractional turns", { ...ENDED, turns: 1.5 }],
      ["too many turns", { ...ENDED, turns: 10_001 }],
      ["an unknown lesson", { ...lessonStarted("moving"), level: "chess" }],
      ...INCONSISTENT,
      ...INCONSISTENT_LESSONS,
    ];
    expect(parseGameCount("{")).toBeNull();
    for (const [what, body] of refused)
      expect(parseGameCount(JSON.stringify(body)), what).toBeNull();
  });

  // Checked by `pnpm typecheck`: a level the engine adds must join LEVELS, which the schema, the
  // new-game dialog, and the summary all read.
  it("counts: LEVELS holds every level the engine has, and the schema takes each", () => {
    expectTypeOf<(typeof LEVELS)[number]>().toEqualTypeOf<Level>();
    for (const level of LEVELS) {
      const count = startedCount("computer", level);
      expect(parseGameCount(JSON.stringify(count))).toEqual(count);
    }
  });
});
