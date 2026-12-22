import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  DRAWN_ON_THE_CPU,
  LOADS,
  interactions,
  medianLoad,
  recordInteractions,
  slowCpu,
  slowInteractions,
  slowest,
} from "./interactions";
import type { Interaction } from "./interactions";
import { answerCounts } from "./setup";

// Never retried, as CI retries the other browser tests: a slow first run that passes on the retry
// is only marked flaky, which passes CI, and a slow run is what this test is here to catch.
test.describe.configure({ retries: 0 });
test.use(DRAWN_ON_THE_CPU);

const CELL = '[role="gridcell"]';
const turn = (page: Page) => page.locator(".panel .turn");

/**
 * Plays `count` commands at one screen, a turn at a time: the side to move selects its units in
 * grid order until one can move, moves it to the last tile it can reach, and ends the turn.
 * Returns the number of clicks made.
 */
async function playCommands(page: Page, count: number): Promise<number> {
  let clicks = 0;
  for (let played = 0; played < count; played += 2) {
    const side = (await turn(page).textContent())?.split(" ")[0] ?? "";
    const units = page.locator(`${CELL}[aria-label*=": ${side} "]:not([aria-label*="waiting"])`);
    const moves = page.locator(`${CELL}.is-move`);
    for (const unit of await units.all()) {
      await unit.click();
      clicks += 1;
      if ((await moves.count()) > 0) break;
    }
    await moves.last().click();
    await page.getByRole("button", { name: "End turn" }).click();
    clicks += 2;
    await expect(turn(page)).not.toHaveText(`${side} to move`);
  }
  return clicks;
}

/** Opens a new game at one screen and waits until it is a side's turn. */
async function openGame(page: Page): Promise<void> {
  await answerCounts(page);
  await page.goto("/play?opponent=human&start");
  await expect(turn(page)).toHaveText(/^(North|South) to move$/, { timeout: 30_000 });
}

test("interaction time: ten commands at one screen each answer within 200 ms on a phone's CPU, on the median of three loads", async ({
  browser,
}) => {
  test.setTimeout(LOADS * 30_000);
  // Each load in a context of its own, which Playwright gives the config's options, so that each
  // is a first visit to the site, as each Lighthouse run is: a page loaded again in the same context
  // starts with its code compiled and cached, and answers its first tap in half the time or less.
  const loads: Interaction[][] = [];
  for (let load = 0; load < LOADS; load += 1) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await recordInteractions(page);
    await openGame(page);
    await slowCpu(page);
    const clicks = await playCommands(page, 10);
    expect(await page.locator("#log li").count()).toBeGreaterThanOrEqual(10);

    // An interaction is reported only after the frame that follows it is shown, so the last ones
    // can arrive after the turn line has changed.
    await expect
      .poll(async () => (await interactions(page)).length, { timeout: 5_000 })
      .toBe(clicks);
    loads.push(await interactions(page));
    await context.close();
  }
  test.info().annotations.push({
    type: "slowest interaction",
    description: `slowest of each load: ${loads.map((load) => `${slowest(load)} ms`).join(", ")}`,
  });
  expect(
    slowInteractions(medianLoad(loads)),
    "Interactions over 200 ms on a phone's CPU, on the median load",
  ).toEqual([]);
});

test("interaction time: a click that takes 300 ms is recorded at 300 ms or more", async ({
  page,
}) => {
  await recordInteractions(page);
  await openGame(page);
  await page.evaluate(() => {
    document.addEventListener(
      "click",
      () => {
        const end = performance.now() + 300;
        while (performance.now() < end);
      },
      { capture: true },
    );
  });
  await page.locator(CELL).first().click();
  await expect
    .poll(async () => (await interactions(page)).some(({ duration }) => duration >= 300), {
      timeout: 5_000,
    })
    .toBe(true);
});
