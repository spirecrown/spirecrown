// The accessibility check every browser test of a page uses: axe-core at WCAG 2.2 AA.
import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** Waits for the page's fonts, which change how text wraps and so what is measured. */
export async function fontsReady(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

/** Expects axe-core to find no WCAG 2.2 AA violations on the page, or in the part `include` selects. */
export async function noViolations(page: Page, include?: string): Promise<void> {
  await fontsReady(page);
  const axe = new AxeBuilder({ page }).withTags(WCAG_22_AA);
  const results = await (include ? axe.include(include) : axe).analyze();
  expect(results.violations).toEqual([]);
}
