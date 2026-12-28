// Draws the card a chat app or a social site shows for a link to the site, public/spirecrown-share.png:
// the mark, the name, and the tagline beside the home page's picture of the board, drawn in
// Chrome from the site's own CSS and fonts. Run it after the picture is redrawn.
import { readFile, writeFile } from "node:fs/promises";
import { drawInChrome, WEB } from "./chrome.ts";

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

const png = await drawInChrome(card, { width: 1200, height: 630 }, (page) => {
  console.log("Drawing the card.");
  return page.screenshot();
});
await writeFile(new URL(OUT, WEB), png);
console.log(`Wrote ${OUT}, 1200 by 630, ${Math.round(png.length / 1024)} KB.`);
