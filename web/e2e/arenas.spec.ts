import { expect, test } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { noViolations } from "./axe";

const quickGame = (page: Page) => page.getByRole("button", { name: "Quick game" });

/** The arenas, once the page has heard the lobby. */
async function arenas(page: Page): Promise<void> {
  await page.goto("/play.html?arenas");
  await expect(page.locator("#arenas .connection")).toHaveText("Connected");
}

/** A player in a browser context of their own, so that two keep separate seats, in the arenas. */
async function player(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await arenas(page);
  return page;
}

/** Both players are in the game the lobby made for them; then they leave. */
async function playing(...pages: Page[]): Promise<void> {
  for (const page of pages) {
    await expect(page.locator('main[data-screen="playing"]')).toBeVisible({ timeout: 30_000 });
  }
  for (const page of pages) await page.context().close();
}

test("arenas: the page has no axe-core violations, and none with the player's arena open", async ({
  page,
}) => {
  await arenas(page);
  await noViolations(page);
  await quickGame(page).click();
  await expect(page.getByRole("heading", { name: "Your arena is open" })).toBeFocused();
  await noViolations(page);
});

// Arenas plan, "two browsers find each other": by sitting at an arena, and by Quick game in both.
test("arenas: two browser contexts find each other both ways", async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  await quickGame(host).click();
  await guest.getByRole("button", { name: "Sit: Standard turns. Casual." }).click();
  await playing(host, guest);

  const first = await player(browser);
  const second = await player(browser);
  await quickGame(first).click();
  await expect(first.getByRole("heading", { name: "Your arena is open" })).toBeVisible();
  await quickGame(second).click();
  await playing(first, second);
});
