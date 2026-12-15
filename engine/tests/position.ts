// The positions and steps the fixtures are written in (fixtures/README.md), for the tests that
// replay them.
import { apply, createGame, unitIn } from "../src/index";
import type { Command, GameState, Placement, Side, UnitState } from "../src/index";

/** A position: a game as createGame makes it, then edited. */
export interface Setup {
  north: Placement[];
  south: Placement[];
  first: Side;
  patch?: Record<string, Partial<UnitState>>;
  clearWaits?: boolean;
}

export interface Step {
  command: Command;
  rolls?: number[];
}

/** The waits are cleared first, so that a patch can still set one. */
export function position(setup: Setup): GameState {
  const { north, south, first } = setup;
  const state = createGame({ north, south, first });
  if (setup.clearWaits) for (const unit of state.units) unit.wait = 0;
  for (const [id, fields] of Object.entries(setup.patch ?? {})) {
    const unit = unitIn(state, id);
    if (!unit) throw new Error(`the patch names ${id}, which is not on the board`);
    Object.assign(unit, fields);
  }
  return state;
}

/**
 * Applies a step, which must draw exactly the numbers it lists, in their order. What crosses to
 * the engine and back is added to `crossed`, when it is given.
 */
export function take(state: GameState, step: Step, crossed?: unknown[]): GameState {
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
