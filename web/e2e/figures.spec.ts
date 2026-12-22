import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { noViolations } from "./axe";
import { board } from "./setup";

/** How many of the element's pixels are within 8 of `rgb` on each channel. */
async function pixelsNear(page: Page, element: Locator, rgb: number[]): Promise<number> {
  const png = await element.screenshot();
  return page.evaluate(
    async ({ data, rgb }) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)]));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d");
      if (!context) return 0;
      context.drawImage(bitmap, 0, 0);
      const { data: pixels } = context.getImageData(0, 0, bitmap.width, bitmap.height);
      let count = 0;
      for (let at = 0; at < pixels.length; at += 4) {
        if (rgb.every((value, channel) => Math.abs((pixels[at + channel] ?? 0) - value) <= 8)) {
          count += 1;
        }
      }
      return count;
    },
    { data: [...png], rgb },
  );
}

test("figures: every unit on the board draws its figure", async ({ page }) => {
  await board(page);
  const boxes = await page
    .locator(".token use.figure")
    .evaluateAll((uses) =>
      uses
        .map((use) => (use as SVGGraphicsElement).getBBox())
        .map(({ width, height }) => [width, height]),
    );
  expect(boxes.length).toBeGreaterThan(0);
  expect(boxes).toHaveLength(await page.locator(".token").count());
  for (const [width, height] of boxes) {
    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);
  }
});

test("figures: the trim takes the side's color", async ({ page }) => {
  // Two players at one screen: a computer's move would redraw a token under the screenshot.
  await page.goto("/play?opponent=human&start");
  await expect(page.locator(".token.side-south").first()).toBeVisible();
  // A constructed sheet, since the CSP refuses a style tag.
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(".base { display: none; }");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
  const blue = [0, 114, 178];
  const vermillion = [213, 94, 0];
  const north = page.locator(".token.side-north").first();
  const south = page.locator(".token.side-south").first();
  expect(await pixelsNear(page, north, blue)).toBeGreaterThanOrEqual(10);
  expect(await pixelsNear(page, north, vermillion)).toBe(0);
  expect(await pixelsNear(page, south, vermillion)).toBeGreaterThanOrEqual(10);
  expect(await pixelsNear(page, south, blue)).toBe(0);
});

test("figures: the board has no axe-core violations with figures and with two-letter marks, in light and in dark", async ({
  page,
}) => {
  for (const look of ["figures", "letters"]) {
    for (const colorScheme of ["light", "dark"] as const) {
      await test.step(`${look}, ${colorScheme}`, async () => {
        await page.emulateMedia({ colorScheme });
        await board(page);
        await page.getByRole("button", { name: "Settings" }).click();
        await page.locator(`dialog.settings input[name="look"][value="${look}"]`).check();
        await page.keyboard.press("Escape");
        await noViolations(page);
      });
    }
  }
});
