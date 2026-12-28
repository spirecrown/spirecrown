// Deadlines as the device tells the time (web/src/clock.ts). The test names the test of the daily
// games plan it is; the zone is given, so that it reads the same on every machine.
import { describe, expect, it } from "vitest";
import { byClock } from "../src/clock";

describe("clock", () => {
  // Plan, test 32. The device's language decides between "14:32" and "2:32 PM".
  it("clock: a deadline today is a time, and another day names the weekday", () => {
    const now = Date.UTC(2026, 11, 10, 9);
    const thursday = Date.UTC(2026, 11, 10, 14, 32);
    const friday = Date.UTC(2026, 11, 11, 14, 32);
    const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });

    const today = byClock(thursday, now, "UTC");
    expect(today).toMatch(/14:32|2:32/);
    expect(today).not.toContain(weekday.format(thursday));

    const tomorrow = byClock(friday, now, "UTC");
    expect(tomorrow.startsWith(weekday.format(friday))).toBe(true);
    expect(tomorrow).toMatch(/14:32|2:32/);
  });
});
