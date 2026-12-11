// @vitest-environment jsdom
//
// The lesson runner: a step is met by any command that meets its goal, or for select and aim by
// what the board shows; any other command is not played and gets the step's hint; North answers
// with its script; and a lesson plays the same way every time, untimed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { tileOf } from "../src/diagram";
import { loadLearning } from "../src/learn-store";
import { LessonRun } from "../src/lesson";
import type { Goal, Lesson } from "../src/lesson";
import { LESSONS } from "../src/lessons";
import { tileName } from "../src/notation";
import { memory } from "./helpers";
import {
  finishByGoals,
  goalOf,
  lesson,
  lessonPage,
  meet,
  replies,
  tileNow,
} from "./lesson-helpers";

const [MOVING, ATTACKING, BLOCKING] = ["moving", "attacking", "blocking"].map(lesson) as [
  Lesson,
  Lesson,
  Lesson,
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("lesson", () => {
  it("lesson: each lesson is finished by the commands its goals name, with North's replies, and no result", async () => {
    for (const each of LESSONS) {
      const run = new LessonRun(each);
      await finishByGoals(run);
      expect(run.phase, each.id).toBe("done");
      expect(run.step).toBe(each.steps.length);
      expect(run.hints).toBe(0);
      expect(run.match.state.result).toBeNull();
    }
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
    const aimAt: Lesson = {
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
    const rings = async (taught: Lesson) => {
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
