import { describe, expect, it } from "vitest";
import { checkDice, commitTo, newSeed, rollAt } from "../src/index";
import { DUEL, playLocal, setupOf } from "./helpers";

const SEED = newSeed((bytes) => new Uint8Array(bytes).fill(7));
const OTHER_SEED = newSeed((bytes) => new Uint8Array(bytes).fill(8));

describe("the dice", () => {
  it("rollAt gives the same number for the same seed and index, within [0, 100)", () => {
    for (let index = 0; index < 1000; index++) {
      const roll = rollAt(SEED, index);
      expect(rollAt(SEED, index)).toBe(roll);
      expect(roll).toBeGreaterThanOrEqual(0);
      expect(roll).toBeLessThan(100);
    }
  });

  // Ten thousand fair draws put a bucket's count at 1000 give or take 30 (one standard
  // deviation), so a tolerance of 5% would fail about two seeds in three; 10% is 3.3 deviations.
  it("rollAt's draws fall evenly across ten buckets", () => {
    const buckets = new Array<number>(10).fill(0);
    for (let index = 0; index < 10_000; index++) {
      const bucket = Math.floor(rollAt(SEED, index) / 10);
      buckets[bucket] = (buckets[bucket] ?? 0) + 1;
    }
    for (const count of buckets) expect(Math.abs(count - 1000)).toBeLessThanOrEqual(100);
  });

  it("checkDice accepts a true record, and refuses one changed roll and a wrong commitment", () => {
    const { record } = playLocal(setupOf(DUEL, DUEL), SEED, 150);
    const drawing = record.findIndex((entry) => entry.rolls.length > 0);
    expect(drawing).toBeGreaterThanOrEqual(0);
    expect(checkDice(SEED, commitTo(SEED), record)).toBe(true);

    const changed = structuredClone(record);
    const entry = changed[drawing];
    if (!entry) throw new Error("no entry");
    entry.rolls[0] = ((entry.rolls[0] ?? 0) + 50) % 100;
    expect(checkDice(SEED, commitTo(SEED), changed)).toBe(false);

    expect(checkDice(SEED, commitTo(OTHER_SEED), record)).toBe(false);
  });
});
