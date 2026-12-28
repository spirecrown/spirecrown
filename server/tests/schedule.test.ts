// The Worker's Cron Triggers, in Node: the expressions limits.ts picks each scheduled run's job
// by, held equal to the ones wrangler.jsonc gives Cloudflare. It is the leaderboard plan's test 12.
import { describe, expect, it } from "vitest";
import { experimental_readRawConfig } from "wrangler";
import { LEADERBOARD_CRON, SWEEP_CRON } from "../src/limits";

describe("the schedule", () => {
  // Plan, test 12. A run whose expression is in neither place would do nothing, and say nothing.
  it("wrangler.jsonc's Cron Triggers are SWEEP_CRON and LEADERBOARD_CRON", () => {
    const { rawConfig } = experimental_readRawConfig({ config: "wrangler.jsonc" });
    expect(rawConfig.triggers?.crons).toEqual([SWEEP_CRON, LEADERBOARD_CRON]);
    expect(LEADERBOARD_CRON).toBe("*/10 * * * *");
  });
});
