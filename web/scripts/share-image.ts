// Draws the card a chat app or a social site shows for a link to the site, public/spirecrown-share.png:
// the mark, the name, and the tagline beside the home page's picture of the board, drawn in
// Chrome from the site's own CSS and fonts. Run it after the picture is redrawn.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const WEB = new URL("../", import.meta.url);
const ORIGIN = "https://card.spirecrown.test";
const OUT = "public/spirecrown-share.png";

const showcase = await readFile(new URL("src/showcase.html", WEB), "utf8");
const card = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <link rel="stylesheet" href="/src/style.css" />
    <link rel="stylesheet" href="/src/board.css" />
    <style>
      body {
        grid-template-columns: 400px minmax(0, 1fr);
        grid-template-rows: none;
        align-items: center;
        gap: 40px;
        padding: 0 56px 0 48px;
      }
      .name {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 14px;
      }
      .name .mark {
        width: 160px;
        animation: none;
      }
      .name p {
        margin: 0;
      }
      .name .wordmark {
        font-size: 56px;
      }
      .name .tagline {
        font-size: 28px;
      }
      .name .pitch {
        font-size: 24px;
      }
      .showcase {
        padding: 0;
      }
      .showcase figcaption {
        display: none;
      }
    </style>
  </head>
  <body>
    <div class="name">
      <img class="mark" src="/spirecrown-mark.svg" width="512" height="512" alt="" />
      <p class="wordmark">Spirecrown</p>
      <p class="tagline">Ruse. Rise. Reign.</p>
      <p class="pitch">Turn-based tactics in your browser</p>
    </div>
    <figure class="showcase">${showcase}</figure>
  </body>
</html>`;

console.log("Opening Chrome.");
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
    deviceScaleFactor: 1,
    colorScheme: "dark",
  });

  console.log("Drawing the card.");
  // The card page, the stylesheets from src, and everything else from public, as the site serves them.
  await page.route(`${ORIGIN}/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/") return route.fulfill({ contentType: "text/html", body: card });
    const folder = pathname.startsWith("/src/") ? "." : "public";
    return route.fulfill({ path: fileURLToPath(new URL(`${folder}${pathname}`, WEB)) });
  });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));

  const png = await page.screenshot();
  await writeFile(new URL(OUT, WEB), png);
  console.log(`Wrote ${OUT}, 1200 by 630, ${Math.round(png.length / 1024)} KB.`);
} finally {
  await browser.close();
}
