import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { noViolations } from "./axe";
import { board, preset } from "./setup";

const tile = (page: Page, name: string) => page.locator(`[role="gridcell"][data-tile="${name}"]`);
const why = (page: Page) => page.locator("#panel details.why");
const summary = (page: Page) => why(page).locator("summary");

/**
 * The working of the plan's first example, a North Vanguard aiming at the North Vanguard on e3 from
 * its side, with North to move first and nothing animated. A click on a friend that can still be
 * commanded chooses it, so the Vanguard on f3 first walks round to d3; a friend in reach is aimed
 * at once the unit has moved.
 */
async function aimed(page: Page): Promise<void> {
  await preset(page, { motion: "off" }, 0.25);
  await board(page);
  await tile(page, "f3").click();
  await tile(page, "d3").click();
  await tile(page, "e3").click();
  await expect(page.getByRole("button", { name: "Attack e3" })).toBeVisible();
}

// Aim-explainer plan, test 34: "Tab from the "Attack e3" button reaches the "Why?" summary in the
// panel's order, after "Hold to surrender"; Enter opens it (`details.why` has `open`, and "Halved
// from the side: 40." is visible); Space closes it; Escape with the focus on it cancels the aim
// and leaves the focus on "Attack"."
test("aim explainer: Why? opens and closes from the keyboard", async ({ page }) => {
  await aimed(page);
  await page.getByRole("button", { name: "Attack e3" }).focus();
  const surrender = page.getByRole("button", { name: "Hold to surrender" });
  const onSurrender = () => surrender.evaluate((button) => button === document.activeElement);
  // Past the buttons between them, however many can be pressed now.
  for (let tabs = 0; tabs < 12 && !(await onSurrender()); tabs += 1) {
    await page.keyboard.press("Tab");
  }
  await expect(surrender).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(summary(page)).toBeFocused();
  await expect(summary(page)).toHaveText("Why?");
  await expect(why(page)).not.toHaveAttribute("open");

  await page.keyboard.press("Enter");
  await expect(why(page)).toHaveAttribute("open");
  await expect(why(page).getByText("Halved from the side: 40.")).toBeVisible();
  await expect(summary(page)).toBeFocused();

  await page.keyboard.press("Space");
  await expect(why(page)).not.toHaveAttribute("open");

  await page.keyboard.press("Escape");
  await expect(why(page)).toBeHidden();
  await expect(page.getByRole("button", { name: "Attack", exact: true })).toBeFocused();
});

// Aim-explainer plan, test 35.
test("aim explainer: the open working has no axe-core violations, in light and in dark", async ({
  page,
}) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await aimed(page);
    await summary(page).click();
    await expect(why(page).getByText("Damage if it hits: 17.")).toBeVisible();
    await noViolations(page);
  }
});

// Aim-explainer plan, test 36: "at a 320 by 640 viewport, open,
// `document.documentElement.scrollWidth` is at most 320 and every working line is inside the panel
// (WCAG 1.4.10)."
test("aim explainer: the open working reflows at 320 pixels", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await aimed(page);
  await summary(page).click();
  await expect(why(page)).toHaveAttribute("open");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  const panel = await page.locator("#panel").boundingBox();
  if (!panel) throw new Error("the panel is not drawn");
  const lines = why(page).locator("ol.working li");
  expect(await lines.count()).toBe(9);
  for (const line of await lines.all()) {
    const box = await line.boundingBox();
    if (!box) throw new Error("a working line is not drawn");
    expect(box.x).toBeGreaterThanOrEqual(panel.x);
    expect(box.x + box.width).toBeLessThanOrEqual(panel.x + panel.width);
  }
});
