import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { preset } from "./setup";

/**
 * Collects into `found` what the page reports breaking the CSP or the Permissions-Policy, and
 * every error it logs but the missing list of downloads.
 */
async function watch(page: Page, found: string[]): Promise<void> {
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      console.error(
        `CSP ${event.violatedDirective} ${event.blockedURI} ${event.sourceFile}:${event.lineNumber}`,
      );
    });
  });
  page.on("console", (message) => {
    const text = message.text();
    // No release is published here, so the home page's list of downloads answers 404.
    if (message.location().url.endsWith("/download/downloads.json")) return;
    if (
      message.type() === "error" ||
      text.includes("Content Security Policy") ||
      text.includes("Permissions-Policy")
    ) {
      found.push(`${page.url()}: ${text}`);
    }
  });
}

const turn = (page: Page) => page.locator(".panel .turn");

test("security headers: playing against the computer, online, and on every page breaks no part of the CSP or the Permissions-Policy", async ({
  browser,
  page,
}) => {
  test.setTimeout(120_000);
  const found: string[] = [];
  await watch(page, found);

  for (const path of [
    "/",
    "/privacy.html",
    "/terms.html",
    "/rules.html",
    "/units.html",
    "/learn.html",
    "/team.html",
  ]) {
    await page.goto(path);
  }
  await page.getByRole("button", { name: "Save to my teams" }).click();

  // The computer moves a unit, which the board animates. With North first, the computer is North
  // and its first turn moves a unit, the same one on every run. A unit's figure is drawn moving
  // only for its walk, 150 ms a tile, and a locator looks only every 500 ms, so the page notes the
  // first one itself.
  await preset(page, {}, 0.25);
  await page.addInitScript(() => {
    new MutationObserver((_records, observer) => {
      if (document.querySelector(".actor")) {
        Object.assign(window, { animated: true });
        observer.disconnect();
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/");
  await page.getByRole("link", { name: "Play now" }).click();
  const arrived = page.waitForFunction(() => "animated" in window, null, { timeout: 30_000 });
  await expect(turn(page)).toHaveText(/^(South to move|North \(computer\) is thinking)$/, {
    timeout: 30_000,
  });
  if ((await turn(page).textContent()) === "South to move") {
    await page.getByRole("button", { name: "End turn" }).click();
  }
  await arrived;

  await page.goto("/play.html");
  const dialog = page.locator("dialog#setup");
  await expect(dialog).toHaveAttribute("open");
  await dialog.getByLabel("A friend online").check();
  await dialog.getByRole("button", { name: "Start" }).click();
  const link = page.getByRole("textbox", { name: /link/i });
  await expect(link).toHaveValue(/room=/, { timeout: 30_000 });

  // The friend plays from a browser of their own: pages that share storage share the seat.
  const friend = await (await browser.newContext()).newPage();
  await watch(friend, found);
  await friend.goto(await link.inputValue());
  await friend.getByRole("button", { name: "Join" }).click();
  for (const each of [page, friend]) {
    await expect(turn(each)).toHaveText(/to move/, { timeout: 30_000 });
  }
  await friend.context().close();

  expect(found).toEqual([]);
});

test("security headers: the play page is cross-origin isolated", async ({ page }) => {
  await page.goto("/play.html");
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
});
