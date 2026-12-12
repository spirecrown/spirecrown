// What the browser tests of the play page share: its new-game dialog opens as the page loads,
// and its arenas pair players who each have a browser context of their own.
import { expect } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";

/**
 * Closes the new-game dialog by Escape once it has opened. It opens only when the rules have
 * loaded, after the page's load event, and leaves the rest of the page inert while it is open.
 */
export async function closeSetup(page: Page): Promise<void> {
  await expect(page.locator("dialog#setup")).toHaveAttribute("open");
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog#setup")).not.toHaveAttribute("open");
}

/** The play page with the new-game dialog closed by Escape, so the board is in front. */
export async function board(page: Page): Promise<void> {
  await page.goto("/play.html");
  await closeSetup(page);
}

export const quickGame = (page: Page) => page.getByRole("button", { name: "Quick game" });

/** The arenas, once the page has heard the lobby. */
export async function arenas(page: Page): Promise<void> {
  await page.goto("/play.html?arenas");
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
