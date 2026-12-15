import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { noViolations } from "./axe";
import { open, preset, tile } from "./setup";

const result = (page: Page) => page.locator("dialog.result");
const summary = (page: Page) => result(page).locator("section.game-summary");

/**
 * A game for two players at one screen, played to its result with nothing animated, South to move
 * first, and every block draw 90. South's Vanguard walks from f9 to f6 and South ends its turn.
 * North's walks from f3 to f5 and attacks f6: its chance to hit is 20%, and a draw of 90 is no
 * block, so it hits for 17. Then North holds "Hold to surrender".
 */
async function played(page: Page): Promise<void> {
  await preset(page, { motion: "off" }, 0.9);
  await open(page);
  const setup = page.locator("dialog#setup");
  await setup.locator('input[name="opponent"][value="human"]').check();
  await setup.getByRole("button", { name: "Start" }).click();
  await expect(setup).not.toHaveAttribute("open");
  await tile(page, "f9").click();
  await tile(page, "f6").click();
  await page.getByRole("button", { name: "End turn" }).click();
  await tile(page, "f3").click();
  await tile(page, "f5").click();
  await page.keyboard.press("a");
  await tile(page, "f6").click();
  await tile(page, "f6").click();
  await page.getByRole("button", { name: "Hold to surrender" }).hover();
  await page.mouse.down();
  await page.waitForTimeout(1200);
  await page.mouse.up();
  await expect(result(page)).toHaveAttribute("open");
}

// Game-summary plan, test 36: "the dialog reads "South wins"; the summary's rows read Attacks made
// 1 and 0, Damage dealt 17 and 0, Expected damage 3.4 and 0.0, Damage taken 0 and 17, Units lost 0
// and 0, Blocks made 0 and 0, Expected blocks 0.0 and 0.8, with no "Damage to own units" row; the
// lines are [...]; the chart has both panels."
test("game summary: the result dialog sums up the game just played", async ({ page }) => {
  await played(page);
  await expect(result(page).getByRole("heading", { name: "South wins" })).toBeVisible();
  await expect(summary(page).getByRole("heading", { name: "Game summary" })).toBeVisible();

  const measures = summary(page)
    .locator("tr")
    .filter({ has: page.locator("td") });
  await expect(measures).toHaveText(
    [
      "Attacks made 1 0",
      "Damage dealt 17 0",
      "Expected damage 3.4 0.0",
      "Damage taken 0 17",
      "Units lost 0 0",
      "Blocks made 0 0",
      "Expected blocks 0.0 0.8",
    ],
    { useInnerText: true },
  );
  await expect(summary(page).getByRole("listitem")).toHaveText([
    "North dealt 17 damage, more than the 3.4 expected from its chances to hit.",
    "North never had a chance to block an attack.",
    "South made no attack.",
    "South blocked 0 attacks, fewer than the 0.8 expected from its chances to block.",
  ]);

  const chart = summary(page).getByRole("img", {
    name: "Chart of each side's damage dealt and blocks made against what was expected; the numbers are in the table above.",
  });
  await expect(chart).toBeVisible();
  for (const title of ["Damage dealt", "Blocks made"]) {
    await expect(chart.getByText(title, { exact: true })).toBeVisible();
  }
  await expect(chart.getByText("17 (3.4 expected)")).toBeVisible();
  await expect(chart.getByText("0 (0.8 expected)")).toBeVisible();
});

// Game-summary plan, test 37: "at 320 by 568, the dialog's `scrollWidth` is at most its
// `clientWidth` (WCAG 1.4.10); with the focus on "Play again", pressing ArrowDown (up to 20 times)
// brings the chart's caption into view (`toBeInViewport`)."
test("game summary: on a small screen the summary reflows and is reached from the keyboard", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await played(page);
  const { scrollWidth, clientWidth } = await result(page).evaluate((dialog) => ({
    scrollWidth: dialog.scrollWidth,
    clientWidth: dialog.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  // The review's check that the chart's text is not shrunk: the svg is drawn no narrower than its
  // viewBox, so its 12px text is at least 12 pixels high.
  const drawn = await summary(page).locator("figure svg").boundingBox();
  expect(drawn?.width).toBeGreaterThanOrEqual(200);

  await expect(page.getByRole("button", { name: "Play again" })).toBeFocused();
  const caption = summary(page).locator("figcaption");
  await expect(caption).not.toBeInViewport();
  // The caption ends the dialog, so scrolling on never carries it out of view again.
  for (let presses = 0; presses < 20; presses += 1) await page.keyboard.press("ArrowDown");
  await expect(caption).toBeInViewport();
  await expect(page.getByRole("button", { name: "Play again" })).toBeFocused();
});

// Game-summary plan, test 38: "with `WCAG_22_AA`, scoped to `dialog.result`."
test("game summary: the summary has no axe-core violations, in light and in dark", async ({
  page,
}) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await played(page);
    await expect(summary(page).locator("figcaption")).toBeVisible();
    await noViolations(page, "dialog.result");
  }
});
