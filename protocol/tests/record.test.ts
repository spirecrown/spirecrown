import { describe, expect, it } from "vitest";
import { createGame, DEFAULT_TEAM } from "@spirecrown/engine";
import { newSeed, playedBy, recordedRoll, replay } from "../src/index";
import { DUEL, opening, playLocal, setupOf } from "./helpers";

const SEED = newSeed((bytes) => new Uint8Array(bytes).fill(7));

describe("the record", () => {
  it("replay of a recorded local game reaches the same state as playing it", () => {
    const setup = setupOf(DUEL, DUEL, "south");
    const { record, state } = playLocal(setup, SEED, 150);
    expect(record.some((entry) => entry.rolls.length > 0)).toBe(true);
    expect(replay(setup, record)).toEqual(state);
  });

  it("replay shows `step` each command's before-state, entry and result", () => {
    const setup = setupOf(DUEL, DUEL);
    const { record } = playLocal(setup, SEED, 20);
    const seen: unknown[] = [];
    let expected = createGame(setup);
    replay(setup, record, (before, entry, applied) => {
      expect(before).toEqual(expected);
      seen.push(entry);
      expected = applied.state;
    });
    expect(seen).toEqual(record);
  });

  it("replay refuses a record with a draw its command did not use", () => {
    const setup = setupOf(DUEL, DUEL);
    const { record } = playLocal(setup, SEED, 20);
    const changed = structuredClone(record);
    const entry = changed.find((each) => each.rolls.length > 0);
    if (!entry) throw new Error("no entry with draws");
    entry.rolls.push(50);
    expect(() => replay(setup, changed)).toThrowError();
  });

  it("recordedRoll returns the rolls in order and throws when they are used up", () => {
    const roll = recordedRoll([12, 34]);
    expect([roll(), roll()]).toEqual([12, 34]);
    expect(() => roll()).toThrowError();
  });

  // Replays plan, test 4: "on a fresh default game with North to move: `timeout` → `"clock"`;
  // `{ type: "surrender", side: "south" }` → `"south"`; a move and `pass` → `"north"`."
  it("record: playedBy names the clock for a timeout, the surrendering side for a surrender, and the side to move otherwise", () => {
    const state = createGame(setupOf(DEFAULT_TEAM, DEFAULT_TEAM));
    expect(state.toMove).toBe("north");
    expect(playedBy(state, { type: "timeout" })).toBe("clock");
    expect(playedBy(state, { type: "surrender", side: "south" })).toBe("south");
    expect(playedBy(state, opening("north"))).toBe("north");
    expect(playedBy(state, { type: "pass" })).toBe("north");
  });
});
