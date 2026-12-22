// The CPU slowdown that brings this machine to the same phone on every run, for Lighthouse CI and
// the browser tests. The budgets were set with Lighthouse's default slowdown, four times, on CI's
// runners, but those vary: one slowed four times is a slower phone than another slowed four times,
// and its pages failed timing budgets that a faster runner passed. So the slowdown follows the
// machine's own speed, as Lighthouse's throttling guide says it should
// (github.com/GoogleChrome/lighthouse/blob/main/docs/throttling.md).
import { pageFunctions } from "lighthouse/core/lib/page-functions.js";

/**
 * The BenchmarkIndex of CI's typical runner, on which four times is the phone the budgets were
 * set on: the median of the twelve CI runs from December 14 to 19, 2026, that reported one, which
 * ran from 2,273 to 4,234. The four of them that failed a timing budget were four of the five
 * slowest. Lighthouse's own calculator puts four times at 1,533, a slower phone than these
 * budgets were set on.
 */
const TYPICAL_RUNNER = 2918;

/**
 * Gives the CPU slowdown for a machine with this BenchmarkIndex: four times at the typical
 * runner's, and in proportion to it elsewhere, since Lighthouse multiplies the time each task took
 * by the slowdown, and that time is in inverse proportion to the machine's speed. A machine
 * slower than the phone isn't slowed. It is rounded to a tenth.
 */
export function phoneSlowdown(benchmarkIndex: number): number {
  return Math.max(1, Math.round((40 * benchmarkIndex) / TYPICAL_RUNNER) / 10);
}

/**
 * Measures this machine's BenchmarkIndex with Lighthouse's own benchmark, in the installed Google
 * Chrome, and gives the slowdown for it, saying both. Each run is in a fresh page, as each of
 * Lighthouse's is, and the index is the median of three, since one is thrown off by a moment's
 * load on the machine. Call it with nothing else running.
 */
export async function measureSlowdown(): Promise<number> {
  // Loaded here, so that the unit tests, which load this file, don't load Playwright's test runner.
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const runs: number[] = [];
    for (let run = 0; run < 3; run++) {
      const page = await browser.newPage();
      runs.push(await page.evaluate(pageFunctions.computeBenchmarkIndex));
      await page.close();
    }
    const index = runs.sort((a, b) => a - b)[1] ?? 0;
    const slowdown = phoneSlowdown(index);
    console.log(
      `This machine's benchmark index is ${index}, so its CPU is slowed ${slowdown} times.`,
    );
    return slowdown;
  } finally {
    await browser.close();
  }
}
