import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { apply, createGame, effects, forecast, RuleError, turnTimeLimit } from "../src/index";
import type {
  Command,
  Effects,
  Forecast,
  GameState,
  Placement,
  Result,
  Side,
  Tile,
  UnitState,
} from "../src/index";

// The fixtures of fixtures/*.json, run through the WebAssembly. fixtures/README.md describes them.

/** A position: a game as createGame makes it, then edited. */
interface Setup {
  north: Placement[];
  south: Placement[];
  first: Side;
  patch?: Record<string, Partial<UnitState>>;
  clearWaits?: boolean;
}

interface Step {
  command: Command;
  rolls?: number[];
}

interface Expected {
  error?: string;
  units?: Record<string, Partial<UnitState> | null>;
  effects?: Record<string, Partial<Effects>>;
  toMove?: Side;
  result?: Result | null;
  turnTimeLimit?: number;
  forecast?: { unit: string; aimed: Tile; reached: Forecast[] };
}

/** One case of fixtures/*.json. */
interface Fixture {
  name: string;
  rules: string[];
  setup: Setup;
  steps: Step[];
  expect: Expected;
}

/**
 * The bench's median for one replay of every case with JSON strings across the boundary, in
 * milliseconds: its workload W1, "wasm in Node, JSON", on an Apple M4 Max.
 */
const BENCH_JSON_MS = 3.9;

/**
 * The median, on the same M4 Max, of a JSON round trip of every value one replay of every case
 * sends to the engine or gets back, in milliseconds. The same round trip timed in the test's run
 * scales the bench's figure to the machine it runs on, so that a slower CI runner is held to its
 * own speed, not the M4 Max's.
 */
const BENCH_MACHINE_ROUND_TRIP_MS = 2.3;

/**
 * Room for a machine whose WebAssembly is slower beside its JSON than the M4 Max's. That ratio
 * has been measured only on the M4 Max, and the CI runner is x86, so the scaled figure is taken
 * half again as large. The M4 Max replays in about half the limit without it; a crossing that
 * got three times as costly would still fail.
 */
const RUNNER_ALLOWANCE = 1.5;

const folder = new URL("../../fixtures/", import.meta.url);
const files = readdirSync(folder)
  .filter((file) => file.endsWith(".json"))
  .sort();

function load(file: string): Fixture[] {
  return JSON.parse(readFileSync(new URL(file, folder), "utf8")) as Fixture[];
}

function find(state: GameState, id: string): UnitState | undefined {
  return state.units.find((unit) => unit.id === id);
}

/** The waits are cleared first, so that a patch can still set one. */
function position(setup: Setup): GameState {
  const { north, south, first } = setup;
  const state = createGame({ north, south, first });
  if (setup.clearWaits) for (const unit of state.units) unit.wait = 0;
  for (const [id, fields] of Object.entries(setup.patch ?? {})) {
    const unit = find(state, id);
    if (!unit) throw new Error(`the patch names ${id}, which is not on the board`);
    Object.assign(unit, fields);
  }
  return state;
}

/**
 * Applies a step, which must draw exactly the numbers it lists, in their order. What crosses to
 * the engine and back is added to `crossed`, when it is given.
 */
function take(state: GameState, step: Step, crossed?: unknown[]): GameState {
  const left = [...(step.rolls ?? [])];
  const applied = apply(state, step.command, () => {
    const next = left.shift();
    if (next === undefined) throw new Error("the engine drew a number the step does not list");
    return next;
  });
  if (left.length > 0) throw new Error(`the engine left ${left.length} of the step's draws unused`);
  crossed?.push(state, step.command, applied);
  return applied.state;
}

/** What `work` threw, or undefined when it threw nothing. */
function thrownBy(work: () => unknown): unknown {
  try {
    work();
  } catch (error) {
    return error;
  }
  return undefined;
}

/**
 * Replays a case: the position its steps reach. When the case expects a refusal, its last step
 * is tried from there, or creating the game when it has no steps, and what that threw is
 * returned instead of the position.
 */
function replay(fixture: Fixture, crossed?: unknown[]): GameState | { thrown: unknown } {
  const steps = [...fixture.steps];
  if (fixture.expect.error !== undefined && steps.length === 0) {
    crossed?.push(fixture.setup);
    return { thrown: thrownBy(() => createGame(fixture.setup)) };
  }
  const last = fixture.expect.error === undefined ? undefined : steps.pop();
  let state = position(fixture.setup);
  crossed?.push(fixture.setup, state);
  for (const step of steps) state = take(state, step, crossed);
  return last ? { thrown: thrownBy(() => take(state, last, crossed)) } : state;
}

function check(state: GameState, expected: Expected): void {
  for (const [id, fields] of Object.entries(expected.units ?? {})) {
    if (fields === null) expect(find(state, id), `${id} is gone`).toBeUndefined();
    else expect(find(state, id), id).toMatchObject(fields);
  }
  for (const [id, fields] of Object.entries(expected.effects ?? {})) {
    expect(effects(state, id), id).toMatchObject(fields);
  }
  if ("toMove" in expected) expect(state.toMove).toBe(expected.toMove);
  if ("result" in expected) expect(state.result).toEqual(expected.result);
  if ("turnTimeLimit" in expected) expect(turnTimeLimit(state)).toBe(expected.turnTimeLimit);
  if (expected.forecast) {
    const { unit, aimed, reached } = expected.forecast;
    expect(forecast(state, unit, aimed)).toEqual(reached);
  }
}

function run(fixture: Fixture): void {
  const replayed = replay(fixture);
  if ("thrown" in replayed) {
    expect(replayed.thrown).toBeInstanceOf(RuleError);
    expect(replayed.thrown).toMatchObject({ rule: fixture.expect.error });
  } else {
    check(replayed, fixture.expect);
  }
}

// Plan: all 131 fixture cases pass, through the WebAssembly.
describe.each(files)("fixtures/%s", (file) => {
  for (const fixture of load(file)) {
    it(`${fixture.rules.join(", ")}: ${fixture.name}`, () => {
      run(fixture);
    });
  }
});

describe("the fixtures, all together", () => {
  // Plan: all 131 fixture cases pass. A folder read wrongly would pass none.
  it("fixtures: the folder holds the 131 cases, or more", () => {
    expect(files.flatMap(load).length).toBeGreaterThanOrEqual(131);
  });

  // Plan: a case that expects a wrong time limit, a wrong forecast, or a refusal for the wrong
  // rule fails, so the three new checks are checks.
  it("fixtures: a case whose turnTimeLimit, forecast, or setup refusal is wrong fails", () => {
    const reached = [{ unit: "s1", chance: 21, damage: 17, heal: 0 }];
    const wrong: [string, string, Expected][] = [
      [
        "turn.json",
        "a unit lost shortens the limit: two against one gives 80 seconds",
        { turnTimeLimit: 81 },
      ],
      [
        "blocking.json",
        "before an attack the game gives its chance to hit and its damage",
        { forecast: { unit: "n1", aimed: { x: 5, y: 5 }, reached } },
      ],
      ["team.json", "a fourth Knight is refused", { error: "2.3" }],
    ];
    for (const [file, name, changed] of wrong) {
      const fixture = load(file).find((each) => each.name === name);
      if (!fixture) throw new Error(`fixtures/${file} has no case "${name}"`);
      expect(() => run({ ...fixture, expect: { ...fixture.expect, ...changed } }), name).toThrow();
    }
  });

  // Plan: through the boundary, a fixture replay costs no more than 2 times the bench's JSON
  // figure, with serde-wasm-bindgen. The figure was measured on another machine, so it is scaled
  // by how this machine's speed at JSON compares, with room for a runner that differs.
  it("fixtures: one replay of every case costs no more than 2 times the bench's JSON figure, scaled to this machine with room for the runner", () => {
    const cases = files.flatMap(load);
    const crossed: unknown[] = [];
    for (const fixture of cases) replay(fixture, crossed);
    // As the bench measured: passes to warm up, then the median of the measured runs.
    const median = (work: () => void): number => {
      for (let _v = 0; _v < 20; _v++) work();
      const times = Array.from({ length: 200 }, () => {
        const start = performance.now();
        work();
        return performance.now() - start;
      });
      return times.sort((a, b) => a - b)[100] ?? Infinity;
    };
    const replayed = median(() => {
      for (const fixture of cases) replay(fixture);
    });
    const roundTrip = median(() => {
      for (const value of crossed) JSON.parse(JSON.stringify(value));
    });
    const scale = (roundTrip / BENCH_MACHINE_ROUND_TRIP_MS) * RUNNER_ALLOWANCE;
    expect(replayed).toBeLessThanOrEqual(2 * BENCH_JSON_MS * scale);
  });
});
