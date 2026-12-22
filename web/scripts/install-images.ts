// Draws the pictures the web app manifest names, in Chrome, from the site's own marks and pages:
// the install icons, the full-bleed icon iOS puts on the Home Screen, and the two screenshots an
// install sheet shows. Run it after `pnpm build` whenever the mark or the board's look changes.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import type { Browser } from "@playwright/test";

const WEB = new URL("../", import.meta.url);
const ORIGIN = "https://install.spirecrown.test";
const PURPLE = "#2a1452";
/** The mark's width in a maskable icon: it fits the mask's safe circle at 56.6% or less. */
const MASKABLE_MARK = 0.56;

const page = (body: string, background: string) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <style>
      html, body { margin: 0; height: 100%; background: ${background}; }
      body { display: grid; place-items: center; }
      img { display: block; }
    </style>
  </head>
  <body>${body}</body>
</html>`;

/** Writes `png` to public/`file` and says so. */
async function save(file: string, png: Buffer, size: string): Promise<void> {
  const out = new URL(`public/${file}`, WEB);
  await mkdir(new URL(".", out), { recursive: true });
  await writeFile(out, png);
  console.log(`Wrote public/${file}, ${size}, ${Math.round(png.length / 1024)} KB.`);
}

/** Draws `html` as a square of `size` pixels, with its own background or none. */
async function icon(browser: Browser, html: string, size: number, clear: boolean): Promise<Buffer> {
  const tab = await browser.newPage({ viewport: { width: size, height: size } });
  await tab.route(`${ORIGIN}/`, (route) => route.fulfill({ contentType: "text/html", body: html }));
  await tab.route(`${ORIGIN}/*.svg`, (route) => {
    const { pathname } = new URL(route.request().url());
    return route.fulfill({ path: fileURLToPath(new URL(`public${pathname}`, WEB)) });
  });
  await tab.goto(`${ORIGIN}/`);
  await tab.locator("img").evaluate((img: HTMLImageElement) => img.decode());
  const png = await tab.screenshot({ omitBackground: clear });
  await tab.close();
  return png;
}

console.log("Opening Chrome.");
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const size of [192, 512]) {
    const any = page(`<img src="/favicon.svg" width="${size}" height="${size}" alt="" />`, "none");
    await save(
      `icons/icon-${size}.png`,
      await icon(browser, any, size, true),
      `${size} by ${size}`,
    );
  }
  for (const [file, size] of [
    ["icons/maskable-192.png", 192],
    ["icons/maskable-512.png", 512],
    ["apple-touch-icon.png", 180],
  ] as const) {
    const mark = Math.round(size * MASKABLE_MARK);
    const full = page(
      `<img src="/spirecrown-mark.svg" width="${mark}" height="${mark}" alt="" />`,
      PURPLE,
    );
    await save(file, await icon(browser, full, size, false), `${size} by ${size}`);
  }

  // A game at one screen, from the built site, which `pnpm build` wrote to dist.
  const dist = new URL("dist/", WEB);
  for (const [file, width, height, scale] of [
    ["screenshots/play-narrow.png", 412, 823, 2],
    ["screenshots/play-wide.png", 1280, 800, 1],
  ] as const) {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: scale,
      colorScheme: "dark",
      serviceWorkers: "block",
    });
    const tab = await context.newPage();
    await tab.route(`${ORIGIN}/**`, async (route) => {
      const { pathname } = new URL(route.request().url());
      // The game's count and error reports go nowhere.
      if (pathname.startsWith("/api/")) return route.fulfill({ status: 204 });
      const name = pathname === "/" ? "index.html" : pathname.slice(1);
      const path = fileURLToPath(new URL(name.includes(".") ? name : `${name}.html`, dist));
      if (name.endsWith(".wasm")) {
        return route.fulfill({ contentType: "application/wasm", body: await readFile(path) });
      }
      return route.fulfill({ path });
    });
    await tab.goto(`${ORIGIN}/play?opponent=human&start`);
    // A first visit is offered the lessons before its game.
    await tab.locator("#welcome .skip").click();
    await tab.locator(".board").waitFor();
    await tab.evaluate(() => document.fonts.ready.then(() => undefined));
    await save(file, await tab.screenshot(), `${width * scale} by ${height * scale}`);
    await context.close();
  }
} finally {
  await browser.close();
}
