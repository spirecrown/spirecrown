import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createGame, RuleError, tally } from "../src/index";
import type { Result, Summary, Totals } from "../src/index";
import { position, take } from "./position";
import type { Setup, Step } from "./position";

// The game summary through the WebAssembly. What `tally` counts is tested in
// crates/spirecrown-engine (tests/rules/summary.rs); these check that it crosses the binding.

/** crates/spirecrown-engine/tests/data/summary-game.json: a game whose summary is worked out by hand. */
interface HandChecked {
  setup: Setup;
  steps: Step[];
  expect: { summary: Summary; result: Result };
}

const KNIGHT = [{ type: "knight", x: 5, y: 4 } as const];

/** A side that did nothing the summary counts. */
const NOTHING: Totals = {
  attacks: 0,
  damageDealt: 0,
  expectedDamage: 0,
  damageTaken: 0,
  ownDamage: 0,
  unitsLost: 0,
  blocks: 0,
  expectedBlocks: 0,
};

describe("summary: tally through the binding", () => {
  // Game-summary plan, test 10: "reads the same JSON, plays it with the fixtures' `position` and
  // `take`, folds `tally` from null, and compares with `toEqual`." Each step is tallied with its
  // own draws, as the match tallies each command it applies.
  it("summary: the hand-checked game gives the hand calculation through the WebAssembly", () => {
    const file = new URL(
      "../../crates/spirecrown-engine/tests/data/summary-game.json",
      import.meta.url,
    );
    const game = JSON.parse(readFileSync(file, "utf8")) as HandChecked;
    let state = position(game.setup);
    let summary: Summary | null = null;
    for (const step of game.steps) {
      summary = tally(summary, state, step.command, step.rolls ?? []);
      state = take(state, step);
    }
    expect(summary).toEqual(game.expect.summary);
    expect(state.result).toEqual(game.expect.result);
  });

  // Game-summary plan, test 11: "`tally(null, state, …)` of a pass has every field of both sides
  // 0."
  it("summary: null starts a summary, and a pass adds nothing", () => {
    const state = createGame({ north: KNIGHT, south: KNIGHT, first: "north" });
    const summary = tally(null, state, { type: "pass" }, []);
    expect(summary).toStrictEqual({ north: NOTHING, south: NOTHING });
    // The summary given is added to, and a pass leaves it as it was.
    expect(tally(summary, state, { type: "pass" }, [])).toStrictEqual(summary);
  });

  it("summary: a command the state refuses, or one short of a draw, is not tallied", () => {
    const state = createGame({ north: KNIGHT, south: KNIGHT, first: "north" });
    const move = { type: "move", unit: "s1", to: { x: 5, y: 7 } } as const;
    expect(() => tally(null, state, move, [])).toThrow(RuleError);
    const close = position({
      north: KNIGHT,
      south: KNIGHT,
      first: "north",
      patch: { s1: { y: 5 } },
    });
    const strike = { type: "attack", unit: "n1", target: { x: 5, y: 5 } } as const;
    expect(() => tally(null, close, strike, [])).toThrow("no roll was given");
  });
});
