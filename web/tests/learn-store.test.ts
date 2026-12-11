import { describe, expect, it } from "vitest";
import { LEARN_KEY, loadLearning, markDone, markOffered } from "../src/learn-store";
import { memory } from "./helpers";

describe("learn store", () => {
  it("learn store: progress is read back, and malformed or unreadable storage reads as nothing done and not offered", () => {
    const storage = memory();
    expect(loadLearning(storage)).toEqual({ offered: false, done: [] });
    markOffered(storage);
    markDone(storage, "moving");
    markDone(storage, "blocking");
    expect(loadLearning(storage)).toEqual({ offered: true, done: ["moving", "blocking"] });
    expect(JSON.parse(storage.getItem(LEARN_KEY) ?? "")).toEqual({
      offered: true,
      done: ["moving", "blocking"],
    });

    const nothing = { offered: false, done: [] };
    for (const stored of ["{", "null", "7", '"moving"', '{"offered":"yes","done":"moving"}']) {
      const broken = memory();
      broken.setItem(LEARN_KEY, stored);
      expect(loadLearning(broken), stored).toEqual(nothing);
    }
    const mixed = memory();
    mixed.setItem(LEARN_KEY, '{"offered":true,"done":["moving",3,null]}');
    expect(loadLearning(mixed)).toEqual({ offered: true, done: ["moving"] });

    const blocked = {
      getItem: (): string | null => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadLearning(blocked)).toEqual(nothing);
    expect(() => markDone(blocked, "moving")).not.toThrow();
  });

  it("learn store: a lesson marked done twice is listed once", () => {
    const storage = memory();
    markDone(storage, "moving");
    markDone(storage, "moving");
    expect(loadLearning(storage)).toEqual({ offered: false, done: ["moving"] });
  });
});
