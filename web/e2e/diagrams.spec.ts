// The diagrams of How to play and the unit guide, in a browser that lays them out.
import { expect, test } from "@playwright/test";

const PAGES = [
  { path: "/rules", diagrams: 7 },
  { path: "/units", diagrams: 36 },
];

// Review: a picture far off screen isn't painted until it is scrolled near, and a box that skipped
// its own picture read as if nothing overflowed it, so a phone's keyboard could reach two of 36.
for (const { path, diagrams } of PAGES) {
  test(`diagrams: every one on ${path} is a tab stop on a phone, where it scrolls sideways, and none on a wide screen`, async ({
    page,
  }) => {
    const stops = page.locator('.diagram[tabindex="0"]');
    await page.setViewportSize({ width: 412, height: 823 });
    await page.goto(path);
    await expect(page.locator(".diagram svg")).toHaveCount(diagrams);
    await expect(stops).toHaveCount(diagrams);
    await page.setViewportSize({ width: 1350, height: 940 });
    await expect(stops).toHaveCount(0);
  });
}
