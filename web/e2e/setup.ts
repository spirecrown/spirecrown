// What the browser tests of the play page share: its new-game dialog opens as the page loads,
// and its arenas pair players who each have a browser context of their own.
import { expect } from "@playwright/test";
import type { Browser, Locator, Page } from "@playwright/test";

/**
 * What a device already offered the lessons keeps, as most visits' devices do: the browser tests
 * start from it, so that the play page opens on what each test is about.
 */
export const OFFERED = { name: "spirecrown.learn", value: '{"offered":true,"done":[]}' };

/**
 * Closes the new-game dialog by Escape once it has opened. It opens only when the rules have
 * loaded, after the page's load event, and leaves the rest of the page inert while it is open.
 */
export async function closeSetup(page: Page): Promise<void> {
  const dialog = page.locator("dialog#setup");
  await expect(dialog).toHaveAttribute("open");
  // The dialog's own close listener starts and draws the game: waiting for the close event, and
  // not only for `open` to go, means nothing of it is still to be drawn once this returns.
  const closed = await dialog.evaluateHandle((element) => ({
    done: new Promise<void>((resolve) => {
      element.addEventListener("close", () => resolve(), { once: true });
    }),
  }));
  await page.keyboard.press("Escape");
  await closed.evaluate(({ done }) => done);
}

/**
 * For the page's next load: stores these settings, and fixes every number `Math.random` gives at
 * `random`, so that North moves first when it is below one half, and every block draw is 100 times
 * it.
 */
export async function preset(page: Page, settings: object, random: number): Promise<void> {
  await page.addInitScript(
    (fixed) => {
      localStorage.setItem("spirecrown.settings", JSON.stringify(fixed.settings));
      Math.random = () => fixed.random;
    },
    { settings, random },
  );
}

/**
 * Answers the page's game counts in the browser: the tests that call this aren't about them, and
 * every count the suite posts spends the one per-address limit the smoke test's count needs.
 */
export async function answerCounts(page: Page): Promise<void> {
  await page.route("**/api/counts*", (route) => route.fulfill({ status: 204 }));
}

/** The play page with its new-game dialog open, its game counts answered in the browser. */
export async function open(page: Page): Promise<void> {
  await answerCounts(page);
  await page.goto("/play");
}

/** The play page with the new-game dialog closed by Escape, so the board is in front. */
export async function board(page: Page): Promise<void> {
  await open(page);
  await closeSetup(page);
}

/** The board's tile with this name, such as "f3". */
export function tile(page: Page, name: string): Locator {
  return page.locator(`[role="gridcell"][data-tile="${name}"]`);
}

export const quickGame = (page: Page) => page.getByRole("button", { name: "Quick game" });

/** The arenas, once the page has heard the lobby. */
export async function arenas(page: Page): Promise<void> {
  await page.goto("/play?arenas");
  await expect(page.locator("#arenas .connection")).toHaveText("Connected");
}

/** A player in a browser context of their own, so that two keep separate seats, in the arenas. */
export async function player(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await arenas(page);
  return page;
}

/** Waits until every page is in the game the lobby made. */
export async function paired(...pages: Page[]): Promise<void> {
  for (const page of pages) {
    await expect(page.locator('main[data-screen="playing"]')).toBeVisible({ timeout: 30_000 });
  }
}
