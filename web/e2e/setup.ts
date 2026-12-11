// What the browser tests of the play page share: its new-game dialog opens as the page loads.
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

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
