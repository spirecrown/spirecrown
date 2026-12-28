// Daily games' shared parts (protocol/src/daily.ts): the request that starts one, and the limit.
// Each test names the line of the daily games plan it checks.
import { describe, expect, it } from "vitest";
import { DAILY_GAMES, parseDailyRequest } from "../src/index";

describe("daily", () => {
  // Plan, test 3.
  it("daily: a daily request names a daily turn time and whether to use the arenas", () => {
    const request = { turnTime: "three-days", arena: true };
    expect(parseDailyRequest(JSON.stringify(request))).toEqual(request);

    const refused: [string, unknown][] = [
      ["a live turn time", { turnTime: "standard", arena: false }],
      ["no arena", { turnTime: "day" }],
      ["arena: yes", { turnTime: "day", arena: "yes" }],
      ["an extra key", { ...request, loud: true }],
    ];
    for (const [what, body] of refused) {
      expect(parseDailyRequest(JSON.stringify(body)), what).toBeNull();
    }
    expect(parseDailyRequest("not json")).toBeNull();
  });

  // Plan, "Protocol", protocol/src/daily.ts: the roadmap's number.
  it("daily: an account may be in 20 daily games at once", () => {
    expect(DAILY_GAMES).toBe(20);
  });
});
