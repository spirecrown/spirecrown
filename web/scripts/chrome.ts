// Opens a page in Chrome as the site would serve it, for the scripts that draw pictures from the
// site's own CSS and fonts: share-image.ts, the card a link to the site shows, and
// picture-sprites.ts, the sprites a game's picture is put together from.
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import type { Page } from "@playwright/test";

/** The web package's folder. */
export const WEB = new URL("../", import.meta.url);
const ORIGIN = "https://draw.spirecrown.test";

/**
 * Opens `html` in Chrome, dark, in a window of `viewport` at one pixel a CSS pixel, with the
 * stylesheets from src and everything else from public, waits for its fonts, and returns what
 * `draw` makes of the page. Chrome is closed after, whether `draw` succeeds or not.
 */
export async function drawInChrome<T>(
  html: string,
  viewport: { width: number; height: number },
  draw: (page: Page) => Promise<T>,
): Promise<T> {
  console.log("Opening Chrome.");
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1, colorScheme: "dark" });
    await page.route(`${ORIGIN}/**`, (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/") return route.fulfill({ contentType: "text/html", body: html });
      const folder = pathname.startsWith("/src/") ? "." : "public";
      return route.fulfill({ path: fileURLToPath(new URL(`${folder}${pathname}`, WEB)) });
    });
    await page.goto(`${ORIGIN}/`);
    console.log("Waiting for the fonts.");
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    return await draw(page);
  } finally {
    await browser.close();
  }
}
