// @vitest-environment jsdom
//
// The lesson runner: a step is met by any command that meets its goal, or for select and aim by
// what the board shows; any other command is not played and gets the step's hint; North answers
// with its script; and a lesson plays the same way every time, untimed. A practice game starts
// from a team the player chooses and is done when the game ends.
import { validateTeam } from "@spirecrown/engine";
import type { Placement, UnitType } from "@spirecrown/engine";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tileOf } from "../src/diagram";
import { loadLearning } from "../src/learn-store";
import { LessonRun, PracticeRun, startRun } from "../src/lesson";
import type { Drill, Goal, Run } from "../src/lesson";
import { Match } from "../src/match";
import { tileName } from "../src/notation";
import { memory } from "./helpers";
import {
  DRILLS,
  drill,
  finishByGoals,
  goalOf,
  lessonPage,
  meet,
  practice,
  replies,
  tileNow,
} from "./lesson-helpers";

const [MOVING, ATTACKING, BLOCKING] = ["moving", "attacking", "blocking"].map(drill) as [
  Drill,
  Drill,
  Drill,
];
const FIRST_GAME = practice("first-game");
const COULD_NOT_CHOOSE = "The computer could not choose a command, so it passes.";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("lesson", () => {
  it("lesson: each drill is finished by the commands its goals name, with North's replies, and no reply falls back to a pass", async () => {
    for (const each of DRILLS) {
      const run = new LessonRun(each);
      await finishByGoals(run);
      expect(run.phase, each.id).toBe("done");
      expect(run.step).toBe(each.steps.length);
      expect(run.hints).toBe(0);
      expect(run.match.log, each.id).not.toContain(COULD_NOT_CHOOSE);
    }
  });

  it("lesson: only the drill whose last step wins has a result", async () => {
    for (const each of DRILLS) {
      const run = new LessonRun(each);
      await finishByGoals(run);
      if (each.id === "ending") {
        expect(run.match.state.result).toEqual({ kind: "win", winner: "south", by: "units" });
      } else {
        expect(run.match.state.result, each.id).toBeNull();
      }
    }
  });

  it("lesson: a special goal is met by that unit's special attack, and only by it", async () => {
    const run = new LessonRun(drill("specials"));
    const rings: string[][] = [];
    while (run.step < 2) {
      meet(run);
      run.update();
      await replies(run);
      run.update();
    }
    expect(goalOf(run)).toEqual({ kind: "special", unit: "e8" });
    const before = run.match.state;
    run.match.endTurn();
    expect(run.match.state).toBe(before);
    expect(run.hint).toBe(drill("specials").steps[2]?.hint);
    // The Shade's Last Rite is a special attack too, but not the step's.
    run.match.activate(tileOf("f5"));
    run.match.special();
    expect(run.match.state).toBe(before);
    expect(run.hints).toBe(2);
    while (run.phase !== "done") {
      rings.push(run.goals().map(tileName));
      meet(run);
      run.update();
      await replies(run);
      run.update();
    }
    expect(rings).toEqual([["e8"], ["f5"], ["h8"]]);
  });

  it("lesson: a step that ends the game ends the lesson at once", async () => {
    const run = new LessonRun(drill("ending"));
    const phases: string[] = [];
    while (run.phase !== "done") {
      meet(run);
      phases.push(run.phase);
      run.update();
      await replies(run);
      run.update();
    }
    expect(phases).toEqual(["reply", "reply", "step", "done"]);
    expect(run.match.state.result).toEqual({ kind: "win", winner: "south", by: "units" });
  });

  it("lesson: a step whose command ends the game waits for no reply, whoever is to move", () => {
    // North's only unit waits, so each of North's turns passes by itself inside South's pass. After
    // South's move, South's fourth pass is the sixth in a row: a draw, with North to move.
    const pass = { say: "Pass.", hint: "Pass.", goal: { kind: "pass" } } as const;
    const run = new LessonRun({
      ...MOVING,
      pieces: [
        { side: "south", type: "knight", tile: "e8", facing: "N" },
        { side: "north", type: "knight", tile: "f2", facing: "S", wait: 9 },
      ],
      steps: [
        { say: "Move.", hint: "Move.", goal: { kind: "move", unit: "e8", to: ["e7"] } },
        pass,
        pass,
        pass,
        pass,
      ],
    });
    while (run.phase !== "done") meet(run);
    expect(run.match.state.result).toEqual({ kind: "draw", by: "passes" });
    expect(run.match.state.toMove).toBe("north");
    expect(run.phase).toBe("done");
  });

  it("lesson: a command other than the step's is not played, and the step's hint is given each time", () => {
    const page = lessonPage(MOVING);
    const before = page.run.match.state;
    page.act((match) => match.endTurn());
    expect(page.run.match.state).toBe(before);
    expect(page.run.hint).toBe(MOVING.steps[0]?.hint);
    expect(page.run.hints).toBe(1);
    page.act((match) => match.endTurn());
    expect(page.run.hints).toBe(2);
    expect(page.panel.element.querySelector(".message")?.textContent).toBe("");
  });

  it("lesson: a command the rules refuse gets the hint, not a refusal", () => {
    const run = new LessonRun(MOVING);
    meet(run);
    run.update();
    expect(run.step).toBe(1);
    const before = run.match.state;
    run.match.activate(tileOf("j5"));
    run.match.face("N");
    expect(run.match.state).toBe(before);
    expect(run.hint).toBe(MOVING.steps[1]?.hint);
    expect(run.match.view().message).toBeNull();
  });

  it("lesson: a goal is met by any command that meets it", () => {
    for (const to of ["f8", "e7"]) {
      const run = new LessonRun(ATTACKING);
      run.match.activate(tileOf("e9"));
      run.match.activate(tileOf(to));
      run.update();
      expect(run.step, to).toBe(1);
      expect(tileName(tileNow(run, "e9"))).toBe(to);
      expect(run.hints).toBe(0);
    }
  });

  // Settings' confirm step for moves: the first choice of the tile only aims the move, which meets
  // no goal and gets no hint; the second makes it.
  it("lesson: with moves confirmed, a move goal is met when the move is made", () => {
    const run = new LessonRun(MOVING);
    meet(run);
    run.update();
    const before = run.match.state;
    run.match.activate(tileOf("f6"), true);
    run.update();
    expect(run.match.state).toBe(before);
    expect([run.step, run.hints]).toEqual([1, 0]);
    run.match.activate(tileOf("f6"), true);
    run.update();
    expect(tileName(tileNow(run, "f9"))).toBe("f6");
    expect([run.step, run.hints]).toEqual([2, 0]);
  });

  it("lesson: an aim goal isn't met by a move waiting to be confirmed to the same tile", () => {
    const aimAt: Drill = {
      ...MOVING,
      steps: [
        { say: "Aim at f8.", hint: "Aim at f8.", goal: { kind: "aim", unit: "f9", at: "f8" } },
      ],
    };
    const run = new LessonRun(aimAt);
    run.match.activate(tileOf("f9"));
    run.match.activate(tileOf("f8"), true);
    run.update();
    expect(run.match.view()).toMatchObject({ mode: "move", aimed: tileOf("f8") });
    expect(run.phase).toBe("step");
  });

  it("lesson: a move goal is met only by the goal's unit", () => {
    const goal: Goal = { kind: "move", unit: "f9", to: ["f9", "f8"] };
    const run = new LessonRun({
      ...MOVING,
      pieces: [
        { side: "south", type: "knight", tile: "f9", facing: "N" },
        { side: "south", type: "knight", tile: "c9", facing: "N" },
        { side: "north", type: "knight", tile: "j5", facing: "S" },
      ],
      steps: [{ say: "Move the Vanguard on f9.", hint: "Move the Vanguard on f9.", goal }],
    });
    const before = run.match.state;
    run.match.activate(tileOf("c9"));
    run.match.activate(tileOf("c8"));
    expect(run.match.state).toBe(before);
    expect(run.hints).toBe(1);
    run.match.activate(tileOf("f9"));
    run.match.activate(tileOf("f8"));
    expect(run.phase).toBe("done");
  });

  it("lesson: select and aim steps are met by the board, with no command played", () => {
    const run = new LessonRun(BLOCKING);
    const start = run.match.state;
    for (const step of [0, 1, 2]) {
      expect(run.step).toBe(step);
      expect(goalOf(run).kind).toBe("aim");
      meet(run);
      run.update();
      expect(run.match.state).toBe(start);
    }
    expect(run.step).toBe(3);
    meet(run);
    expect(run.match.state).not.toBe(start);
    expect(run.phase).toBe("done");
  });

  it("lesson: the next step begins only after North's reply", async () => {
    const page = lessonPage(MOVING);
    const say = () => document.querySelector("#lesson-say")?.textContent;
    // Select the Vanguard, then move it.
    meet(page.run);
    page.draw();
    meet(page.run);
    page.draw();
    page.act((match) => match.endTurn());
    expect(page.run.phase).toBe("reply");
    expect(page.run.goals()).toEqual([]);
    expect(page.run.step).toBe(3);
    expect(say()).toBe(MOVING.steps[2]?.say);
    await page.replies();
    expect(page.run.phase).toBe("step");
    expect(tileName(tileNow(page.run, "j5"))).toBe("h6");
    expect(say()).toBe(MOVING.steps[3]?.say);
  });

  it("lesson: each step rings its goal's tiles", async () => {
    const rings = async (taught: Drill) => {
      const run = new LessonRun(taught);
      const seen: string[][] = [];
      while (run.phase !== "done") {
        seen.push(run.goals().map(tileName).sort());
        meet(run);
        run.update();
        if (run.phase === "reply") {
          expect(run.goals()).toEqual([]);
          await replies(run);
          run.update();
        }
      }
      return seen;
    };
    expect(await rings(MOVING)).toEqual([["f9"], ["f6"], [], ["f6"]]);
    expect(await rings(ATTACKING)).toEqual([["e7", "f8"], ["f7"], ["f7"]]);
    expect(await rings(BLOCKING)).toEqual([["f6"], ["f6"], ["f6"], ["f6"]]);
  });

  it("lesson: the same commands give the same game, whatever Math.random gives", async () => {
    const finished = async (draw: number) => {
      vi.spyOn(Math, "random").mockReturnValue(draw);
      const run = new LessonRun(BLOCKING);
      await finishByGoals(run);
      vi.restoreAllMocks();
      return run.match.state;
    };
    expect(await finished(0)).toEqual(await finished(0.99));
  });

  it("lesson: a lesson never times out", () => {
    let ms = 1_000_000;
    const run = new LessonRun(MOVING, { now: () => ms });
    const before = run.match.state;
    ms += 10_000_000;
    run.match.tick();
    expect(run.match.state).toBe(before);
    expect(run.match.timed).toBe(false);
  });

  it("lesson: once done, commands are ignored and no hint is given", async () => {
    const run = new LessonRun(ATTACKING);
    await finishByGoals(run);
    const before = run.match.state;
    const hints = run.hints;
    run.match.endTurn();
    expect(run.match.state).toBe(before);
    expect(run.hints).toBe(hints);
    expect(run.hint).toBeNull();
  });

  it("lesson: finishing a lesson marks it done in the store", async () => {
    const storage = memory();
    const page = lessonPage(MOVING, storage);
    expect(loadLearning(storage).done).toEqual([]);
    await finishByGoals(page.run, page.draw);
    expect(loadLearning(storage).done).toEqual(["moving"]);
  });
});

/** Every way to choose `count` of the types, in their order. */
function choices(types: UnitType[], count: number): UnitType[][] {
  if (count === 0) return [[]];
  return types.flatMap((type, index) =>
    choices(types.slice(index + 1), count - 1).map((rest) => [type, ...rest]),
  );
}

describe("practice", () => {
  it("practice: startRun gives a drill its steps and a practice lesson its game", () => {
    expect(startRun(MOVING)).toBeInstanceOf(LessonRun);
    const run = startRun(FIRST_GAME);
    expect(run).toBeInstanceOf(PracticeRun);
    expect([run.match, run.phase, run.step, run.goals()]).toEqual([null, "team", 0, []]);
  });

  it("practice: choosing other than the lesson's number of units is refused with the count, and no game starts", () => {
    const run = new PracticeRun(FIRST_GAME);
    expect(run.choose(["knight", "scout"])).toBe("Choose 4 units to start; you have chosen 2.");
    expect(run.match).toBeNull();
    expect(run.phase).toBe("team");
    expect(run.choose(["knight", "scout", "cleric", "assassin", "pyromancer"])).toBe(
      "Choose 4 units to start; you have chosen 5.",
    );
    // A type not offered is refused too, and the count is of the offered types chosen.
    expect(run.choose(["knight", "scout", "cleric", "berserker"])).toBe(
      "Choose 4 units to start; you have chosen 3.",
    );
    expect(run.match).toBeNull();
    expect(run.chosen).toEqual([]);
  });

  it("practice: the chosen units stand on the lesson's tiles in the order offered, against North's team, South first and untimed", () => {
    const run = new PracticeRun(FIRST_GAME, { now: () => 1_000_000 });
    expect(run.choose(["cleric", "scout", "knight", "frost-golem"])).toBeNull();
    const formation = (placed: [UnitType, string][]): Placement[] =>
      placed.map(([type, tile]) => ({ type, ...tileOf(tile) }));
    const expected = new Match({
      north: formation([
        ["knight", "e3"],
        ["knight", "g3"],
        ["scout", "f2"],
        ["cleric", "f1"],
      ]),
      south: formation([
        ["knight", "e3"],
        ["frost-golem", "f3"],
        ["scout", "g3"],
        ["cleric", "f2"],
      ]),
      first: "south",
    });
    const match = run.match as Match;
    expect(match.state).toEqual(expected.state);
    expect(match.state.toMove).toBe("south");
    expect(match.plays("south") && !match.plays("north")).toBe(true);
    expect(match.timed).toBe(false);
    expect(match.coached).toBe(true);
    expect([run.phase, run.step]).toEqual(["game", 1]);
    expect(run.chosen).toEqual(["cleric", "scout", "knight", "frost-golem"]);
  });

  it("practice: every 4 of the 6 is a legal team", () => {
    const { offer, choose, tiles } = FIRST_GAME.game;
    const teams = choices(offer, choose);
    expect(teams).toHaveLength(15);
    for (const team of teams) {
      const formation = team.map((type, index) => ({ type, ...tileOf(tiles[index] ?? "") }));
      expect(validateTeam(formation), team.join(" ")).toEqual([]);
      expect(new PracticeRun(FIRST_GAME).choose(team), team.join(" ")).toBeNull();
    }
  });

  it("practice: a team the rules refuse starts no game, and says why", () => {
    const spires = {
      ...FIRST_GAME,
      game: { ...FIRST_GAME.game, offer: ["lightning-ward", "barrier-ward"], choose: 2 },
    } satisfies typeof FIRST_GAME;
    const run = new PracticeRun(spires);
    const refused = validateTeam([
      { type: "lightning-ward", ...tileOf("e3") },
      { type: "barrier-ward", ...tileOf("f3") },
    ]);
    expect(refused).not.toEqual([]);
    expect(run.choose(["lightning-ward", "barrier-ward"])).toBe(refused.join(" "));
    expect(run.phase).toBe("team");
  });

  it("practice: the lesson is done when the game ends, however it ends", () => {
    const run = new PracticeRun(FIRST_GAME);
    run.choose(["knight", "assassin", "scout", "cleric"]);
    const match = run.match as Match;
    for (let turn = 0; turn < 3; turn += 1) {
      match.endTurn();
      run.update();
      expect(run.phase).toBe("game");
      match.play({ type: "pass" });
    }
    run.update();
    expect(match.state.result).toEqual({ kind: "draw", by: "passes" });
    expect([run.phase, run.step]).toEqual(["done", 2]);

    const lost = new PracticeRun(FIRST_GAME);
    lost.choose(["knight", "assassin", "scout", "cleric"]);
    lost.match?.play({ type: "surrender", side: "south" });
    lost.update();
    expect(lost.phase).toBe("done");
  });

  it("practice: a command the rules refuse gets the game's own refusal", () => {
    const run = new PracticeRun(FIRST_GAME);
    run.choose(["knight", "assassin", "scout", "cleric"]);
    const match = run.match as Match;
    const before = match.state;
    // The Longbow opens the game waiting, so it can't turn yet.
    const longbow = match.state.units.find(
      (unit) => unit.side === "south" && unit.type === "scout",
    );
    if (!longbow) throw new Error("no Longbow");
    match.activate(longbow);
    match.face("N");
    expect(match.state).toBe(before);
    expect(match.view().message).toBe("Can't turn (rule 3.7).");
  });

  it("practice: Start over keeps the last choice, and only in the same lesson", () => {
    const run = new PracticeRun(FIRST_GAME);
    run.choose(["knight", "assassin", "scout", "cleric"]);
    const again = startRun(FIRST_GAME, {}, run);
    const chosen = (started: Run) => (started instanceof PracticeRun ? started.chosen : null);
    expect(chosen(again)).toEqual(["knight", "assassin", "scout", "cleric"]);
    expect([again.phase, again.match]).toEqual(["team", null]);
    expect(chosen(startRun({ ...FIRST_GAME }, {}, run))).toEqual([]);
    expect(startRun(MOVING, {}, run)).toBeInstanceOf(LessonRun);
  });
});
