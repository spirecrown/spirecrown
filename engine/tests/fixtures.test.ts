import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { effects } from "../src/index";
import type { Command, Effects, GameState, Result, Side, UnitState } from "../src/index";
import type { Setup } from "./helpers";
import { expectRefused, has, playRolls, position, unit } from "./helpers";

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
}

/** One case of fixtures/*.json. fixtures/README.md describes the format. */
interface Fixture {
  name: string;
  rules: string[];
  setup: Setup;
  steps: Step[];
  expect: Expected;
}

const folder = new URL("../../fixtures/", import.meta.url);
const files = readdirSync(folder)
  .filter((file) => file.endsWith(".json"))
  .sort();

function load(file: string): Fixture[] {
  return JSON.parse(readFileSync(new URL(file, folder), "utf8")) as Fixture[];
}

function take(state: GameState, step: Step): GameState {
  return playRolls(state, step.command, ...(step.rolls ?? []));
}

/** The value as JSON carries it, which is how the fixtures state what they expect. */
function asJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function check(state: GameState, expected: Expected): void {
  for (const [id, fields] of Object.entries(expected.units ?? {})) {
    if (fields === null) expect(has(state, id), `${id} is gone`).toBe(false);
    else expect(asJson(unit(state, id)), id).toMatchObject(fields);
  }
  for (const [id, fields] of Object.entries(expected.effects ?? {})) {
    expect(asJson(effects(state, id)), id).toMatchObject(fields);
  }
  if ("toMove" in expected) expect(state.toMove).toBe(expected.toMove);
  if ("result" in expected) expect(state.result).toEqual(expected.result);
}

function run(fixture: Fixture): void {
  const steps = [...fixture.steps];
  const refused = fixture.expect.error === undefined ? undefined : steps.pop();
  const state = steps.reduce(take, position(fixture.setup));
  if (refused) expectRefused(() => take(state, refused), fixture.expect.error);
  else check(state, fixture.expect);
}

describe.each(files)("fixtures/%s", (file) => {
  for (const fixture of load(file)) {
    it(`${fixture.rules.join(", ")}: ${fixture.name}`, () => {
      run(fixture);
    });
  }
});
