// The words daily games add to those the server and the pages share (protocol/src/words.ts and
// archive.ts). Each test names the test of the daily games plan it is.
import { describe, expect, it } from "vitest";
import type { Result } from "@spirecrown/engine";
import { gameFacts } from "../src/archive";
import { timeLeftText } from "../src/words";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("words", () => {
  // Plan, test 6. The time is rounded down to the minute.
  it("words: time left reads in days and hours, then hours and minutes", () => {
    const texts: [number, string][] = [
      [DAY + 3 * HOUR + 59 * MINUTE, "1 day 3 hours"],
      [2 * DAY, "2 days"],
      [5 * HOUR + 12 * MINUTE + 59 * SECOND, "5 hours 12 minutes"],
      [HOUR, "1 hour"],
      [12 * MINUTE, "12 minutes"],
      [30 * SECOND, "less than a minute"],
    ];
    for (const [ms, text] of texts) expect(timeLeftText(ms)).toBe(text);
  });

  // Plan, test 7.
  it("archive words: a daily game's facts name its turn time", () => {
    const result: Result = { kind: "win", winner: "north", by: "surrender" };
    const game = { result, endedAt: Date.UTC(2026, 11, 10, 12), turns: 42 };
    expect(gameFacts({ ...game, turnTime: "day" })).toBe(
      "North wins: South surrendered. Played on 10 December 2026 over 42 turns, with One-day turns.",
    );
    expect(gameFacts({ ...game, turnTime: "three-days" })).toMatch(/, with Three-day turns\.$/);
  });
});
