import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { noViolations } from "./axe";
import { board, preset } from "./setup";

/** Stores Animation as `motion` for the page's next load, with North to move first. */
async function animated(page: Page, motion: "normal" | "fast" | "off"): Promise<void> {
  await preset(page, { motion }, 0.25);
}

const tile = (page: Page, name: string) => page.locator(`[role="gridcell"][data-tile="${name}"]`);

/** North's middle Vanguard walks two tiles, from f3 to f5. */
async function walk(page: Page): Promise<void> {
  await tile(page, "f3").click();
  await tile(page, "f5").click();
}

/** North's Flamecaster on d2 throws fire at d5, aimed and then confirmed. */
async function fire(page: Page): Promise<void> {
  await tile(page, "d2").click();
  await page.keyboard.press("a");
  await tile(page, "d5").click();
  await tile(page, "d5").click();
}

/** The center of an element's box on screen. */
async function center(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`${selector} is not drawn`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test("animation: a unit walks tile by tile", async ({ page }) => {
  await animated(page, "normal");
  await board(page);
  const [start, first] = [
    await center(page, '[data-tile="f3"] polygon.tile'),
    await center(page, '[data-tile="f4"] polygon.tile'),
  ];
  await walk(page);
  await page.waitForTimeout(75);
  const walker = await center(page, ".actor");
  const between = (value: number, a: number, b: number) =>
    value >= Math.min(a, b) - 8 && value <= Math.max(a, b) + 8;
  expect(between(walker.x, start.x, first.x)).toBe(true);
  await page.waitForTimeout(525);
  await expect(page.locator(".actor")).toHaveCount(0);
  await expect(tile(page, "f5").locator(".piece > .token")).toBeVisible();
});

test("animation: Off shows the end state in the next frame", async ({ page }) => {
  await animated(page, "off");
  await board(page);
  await walk(page);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(tile(page, "f5").locator(".piece > .token")).toBeVisible();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await expect(page.locator(".actor")).toHaveCount(0);
});

test("animation: input answers within 200 ms while the board animates, on a slowed CPU", async ({
  page,
}) => {
  await animated(page, "normal");
  await board(page);
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setCPUThrottlingRate", { rate: 6 });
  await page.evaluate(() => {
    const seen: { name: string; duration: number }[] = [];
    Object.assign(window, { seen });
    // An event is reported once the frame after it is drawn, so the Escape that closed the
    // new-game dialog can come in late, timed to the game's first drawing on the slowed CPU. Only
    // the input from here on is this test's.
    const since = performance.now();
    new PerformanceObserver((list) => {
      for (const { name, duration, startTime } of list.getEntries()) {
        if (startTime >= since) seen.push({ name, duration });
      }
    }).observe({
      type: "event",
      durationThreshold: 16,
      buffered: false,
    } as PerformanceObserverInit);
  });
  await fire(page);
  await page.waitForTimeout(100);
  await tile(page, "f3").click();
  await page.waitForTimeout(1000);
  const seen = await page.evaluate(
    () => (window as unknown as { seen: { name: string; duration: number }[] }).seen,
  );
  for (const { name, duration } of seen) expect(duration, name).toBeLessThan(200);
  await client.send("Emulation.setCPUThrottlingRate", { rate: 1 });
});

test("animation: the board has no axe-core violations while it animates", async ({ page }) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await animated(page, "normal");
    await board(page);
    await fire(page);
    await page.waitForTimeout(100);
    await noViolations(page);
  }
});

// Review: the rose was ordered for the next player while the board still showed the last one's
// side.
test("animation: at one screen the rose turns with the board, once the animation ends", async ({
  page,
}) => {
  await animated(page, "normal");
  await page.goto("/play.html?opponent=human&start");
  const grid = page.locator('[role="grid"]');
  const corner = () => page.locator(".rose button").first().getAttribute("aria-label");
  const before = await corner();
  await page.getByRole("button", { name: "End turn" }).click();
  await expect(grid).toHaveAttribute("aria-label", "Board, seen from North's side");
  expect(await corner()).toBe(before);
  await expect(grid).toHaveAttribute("aria-label", "Board, seen from South's side");
  expect(await corner()).not.toBe(before);
});

test("animation: the computer waits for the animation", async ({ page }) => {
  await animated(page, "normal");
  await page.goto("/play.html");
  const setup = page.locator("dialog#setup");
  await setup.locator('input[name="opponent"][value="computer"]').check();
  await setup.getByRole("button", { name: "Start" }).click();
  await expect(setup).not.toHaveAttribute("open");
  const endTurn = page.getByRole("button", { name: "End turn" });
  await expect(endTurn).toHaveAttribute("aria-disabled", "false", { timeout: 10_000 });
  const lines = page.locator("#log li");
  const before = await lines.count();
  const passed = Date.now();
  await endTurn.click();
  await expect(lines).toHaveCount(before + 1);
  await expect.poll(() => lines.count(), { timeout: 10_000 }).toBeGreaterThan(before + 1);
  // The pass's notice lasts 900 ms at Normal, longer than the least pause of 700 ms.
  expect(Date.now() - passed).toBeGreaterThanOrEqual(900);
});
