import { describe, expect, it } from "vitest";
import { apply } from "../src/index";
import type { GameState, Result } from "../src/index";
import {
  arena,
  attack,
  expectRefused,
  move,
  NORTH_SPARE,
  pass,
  patched,
  play,
  shrubTiles,
  SOUTH_SPARE,
  special,
  unit,
} from "./helpers";

const NO_CONTACT: Result = { kind: "draw", by: "no-contact" };

/** Whole turns in which the side to move walks n1 or s1 one tile sideways and passes. */
function shuffle(state: GameState, turns: number): GameState {
  let current = state;
  for (let turn = 0; turn < turns; turn++) {
    const id = current.toMove === "north" ? "n1" : "s1";
    const { x, y } = unit(current, id);
    current = play(current, move(id, x === 5 ? 6 : 5, y), pass);
  }
  return current;
}

function passes(state: GameState, turns: number): GameState {
  return play(state, ...Array.from({ length: turns }, () => pass));
}

/** North's knight n1 behind south's last mobile unit s1, with a south ward s2 looking on. */
function lastStand(): GameState {
  return arena(
    [["knight", 5, 4]],
    [
      ["knight", 5, 5, { facing: "S", hp: 1 }],
      ["lightning-ward", 2, 8],
    ],
  );
}

describe("8. how a game ends", () => {
  it("8.1: a player wins when every mobile unit of the opponent is destroyed", () => {
    const { state, events } = apply(lastStand(), attack("n1", 5, 5));
    const result: Result = { kind: "win", winner: "north", by: "units" };
    expect(state.result).toEqual(result);
    expect(events).toContainEqual({ type: "result", result });
  });

  it("8.1: a player wins when every mobile unit of the opponent is paralyzed", () => {
    const state = arena(
      [["frost-golem", 5, 4]],
      [
        ["knight", 5, 6],
        ["barrier-ward", 2, 8],
      ],
    );
    const after = play(state, attack("n1", 5, 6));
    expect(after.result).toEqual({ kind: "win", winner: "north", by: "units" });
  });

  it("8.1: a player wins when the opponent's mobile units are each destroyed or paralyzed", () => {
    const state = arena(
      [
        ["frost-golem", 5, 4],
        ["knight", 8, 4],
      ],
      [
        ["knight", 5, 6],
        ["knight", 8, 5, { facing: "S", hp: 1 }],
      ],
    );
    const held = play(state, attack("n1", 5, 6), pass);
    expect(held).toMatchObject({ toMove: "north", result: null });
    expect(play(held, attack("n2", 8, 5)).result).toEqual({
      kind: "win",
      winner: "north",
      by: "units",
    });
  });

  it("8.1: no command is taken once the game has ended", () => {
    const over = play(lastStand(), attack("n1", 5, 5));
    expectRefused(() => apply(over, pass), "8.1");
    expectRefused(() => apply(over, move("n1", 5, 3)), "8.1");
    expectRefused(() => apply(over, { type: "surrender", side: "south" }), "8.1");
  });

  it("8.2: the check is made after every command, and the loser's units leave the board", () => {
    const over = play(lastStand(), attack("n1", 5, 5));
    expect(over.result).not.toBeNull();
    expect(over.units.map((each) => each.id)).toEqual(["n1"]);
  });

  it("8.3: the game is a draw when the last mobile units of both teams fall together", () => {
    const state = arena([["assassin", 5, 4, { hp: 4 }]], [["knight", 5, 5]]);
    expect(play(state, special("n1")).result).toEqual({ kind: "draw", by: "units" });
  });

  // The fire does 15 to the Pyromancer itself and 15 × 75 / 100 = 11.25, so 11, to the knight.
  it("8.3: a unit that destroys itself and the last enemy draws the game", () => {
    const state = arena(
      [["pyromancer", 5, 4, { hp: 15 }]],
      [["knight", 5, 5, { hp: 11 }]],
      "south",
    );
    expect(play(state, pass, attack("n1", 5, 4)).result).toEqual({ kind: "draw", by: "units" });
  });

  it("8.4: the game is a draw when both players pass 3 times each in a row", () => {
    const state = arena([["knight", 5, 1]], [["knight", 5, 9]]);
    expect(passes(state, 5).result).toBeNull();
    expect(passes(state, 6).result).toEqual({ kind: "draw", by: "passes" });
  });

  it("8.4: a turn with a move in it breaks the run of passes", () => {
    const state = arena([["knight", 5, 1]], [["knight", 5, 9]]);
    const sixth = play(passes(state, 5), move("s1", 6, 9), pass);
    expect(sixth).toMatchObject({ turn: 7, result: null });
  });

  it("8.5: the game is a draw after 30 turns in a row with no contact", () => {
    const state = arena([["knight", 5, 1]], [["knight", 5, 9]]);
    expect(shuffle(state, 29).result).toBeNull();
    expect(shuffle(state, 30).result).toEqual(NO_CONTACT);
  });

  it("8.5: contact starts the count of 30 turns again", () => {
    const state = arena(
      [
        ["knight", 5, 1],
        ["knight", 5, 4],
      ],
      [
        ["knight", 5, 9],
        ["knight", 5, 5, { facing: "S" }],
      ],
    );
    const second = play(state, attack("n2", 5, 5), pass);
    expect(unit(second, "s2").hp).toBe(33);
    expect(shuffle(second, 29).result).toBeNull();
    expect(shuffle(second, 30).result).toEqual(NO_CONTACT);
  });

  it("8.6: an attack on one's own unit is not contact", () => {
    const state = arena(
      [
        ["knight", 5, 1],
        ["knight", 5, 4],
        ["cleric", 5, 5],
      ],
      [["knight", 5, 9]],
    );
    const second = play(state, attack("n2", 5, 5), pass);
    expect(unit(second, "n3").hp).toBe(2);
    expect(shuffle(second, 28).result).toBeNull();
    expect(shuffle(second, 29).result).toEqual(NO_CONTACT);
  });

  it("8.6: an attack on a Shrub is not contact", () => {
    const state = arena(
      [
        ["knight", 5, 1],
        ["knight", 5, 3],
      ],
      [
        ["knight", 5, 9],
        ["furgon", 5, 6],
      ],
      "south",
    );
    const third = play(state, attack("s2", 5, 5), pass, attack("n2", 5, 4), pass);
    expect(shrubTiles(third)).toHaveLength(3);
    expect(shuffle(third, 27).result).toBeNull();
    expect(shuffle(third, 28).result).toEqual(NO_CONTACT);
  });

  it("8.7: a player who surrenders loses, and every unit of that player is destroyed", () => {
    const state = arena([["knight", 5, 1]], [["knight", 5, 9]]);
    const { state: after, events } = apply(state, { type: "surrender", side: "north" });
    const result: Result = { kind: "win", winner: "south", by: "surrender" };
    expect(after.result).toEqual(result);
    expect(after.units.map((each) => each.id)).toEqual(["s1"]);
    expect(events).toContainEqual({ type: "result", result });
  });

  it("8.7: a player may surrender on the other player's turn", () => {
    const state = arena([["knight", 5, 1]], [["knight", 5, 9]]);
    const after = play(state, { type: "surrender", side: "south" });
    expect(after.result).toEqual({ kind: "win", winner: "north", by: "surrender" });
  });
});

describe("what counts as contact", () => {
  it("8.6: a caster that moves and casts the same focus again makes contact", () => {
    const state = arena([["enchantress", 5, 4], NORTH_SPARE], [["knight", 5, 6], SOUTH_SPARE]);
    const held = play(state, attack("n1", 5, 4), pass);
    const ready = patched(held, { n1: { wait: 0 } });
    const moved = play(ready, move("n1", 6, 5), attack("n1", 6, 5));
    expect(moved.quietTurns).toBe(0);
  });

  it("8.6: a knight's attack on a ward that is not focusing is not contact", () => {
    const state = arena([["knight", 5, 4], NORTH_SPARE], [["lightning-ward", 5, 5], SOUTH_SPARE]);
    // The knight could still move, so it passes to end its turn.
    expect(play(state, attack("n1", 5, 5), pass).quietTurns).toBe(1);
  });
});
