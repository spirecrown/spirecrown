import { abilities, apply } from "@spirecrown/engine";
import type { GameState } from "@spirecrown/engine";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Match } from "../src/match";
import { DEFAULT_TEAM, KNIGHT, newMatch } from "./helpers";

// The engine as it is, with `abilities` and `apply` watched, so that a test can see which of them
// the match asks.
vi.mock("@spirecrown/engine", async (importOriginal) => {
  const engine = await importOriginal<typeof import("@spirecrown/engine")>();
  return { ...engine, abilities: vi.fn(engine.abilities), apply: vi.fn(engine.apply) };
});

/** The four things the view says the selected unit can do, under the engine's names for them. */
function offered(match: Match) {
  const view = match.view();
  return {
    move: view.canMove,
    attack: view.canAttack,
    special: view.canSpecial,
    face: view.canFace,
  };
}

function tileOf(state: GameState, id: string) {
  const unit = state.units.find((each) => each.id === id);
  if (!unit) throw new Error(`no unit ${id}`);
  return { x: unit.x, y: unit.y };
}

describe("match: what a unit can do comes from the engine", () => {
  beforeEach(() => {
    vi.mocked(abilities).mockClear();
    vi.mocked(apply).mockClear();
  });

  // Plan: match.ts: `abilities` comes from the engine; the private trial-apply version goes.
  it("match: selecting a unit and drawing its view asks the engine's abilities, and tries no command", () => {
    const { match } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM);
    match.activate(tileOf(match.state, "n7"));
    expect(match.view().selected).toBe("n7");
    expect(abilities).toHaveBeenCalledWith(match.state, "n7");
    expect(apply).not.toHaveBeenCalled();
  });

  // Plan: match: the existing tests pass with the engine's abilities.
  it("match: canMove, canAttack, canSpecial, and canFace are the engine's abilities, for every unit on the board", () => {
    const ids = newMatch(DEFAULT_TEAM, DEFAULT_TEAM).match.state.units.map((unit) => unit.id);
    for (const id of ids) {
      const { match } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM);
      match.activate(tileOf(match.state, id));
      expect(match.view().selected, id).toBe(id);
      expect(offered(match), id).toEqual(abilities(match.state, id));
    }
  });

  // Plan: match: the existing tests pass with the engine's abilities.
  it("match: once the unit has moved, the view still offers what the engine's abilities say", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    match.activate(tileOf(match.state, "n1"));
    match.activate({ x: 5, y: 5 });
    expect(match.state.acted).toMatchObject({ unit: "n1", moved: true });
    expect(offered(match)).toEqual(abilities(match.state, "n1"));
    expect(offered(match)).toMatchObject({ move: false, attack: true });
  });
});
