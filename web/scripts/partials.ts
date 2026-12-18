import { readFileSync } from "node:fs";

/**
 * The partials, in the order they are filled: each before the partial it holds a marker for, so the
 * header comes before pages and the footer before contact.
 */
const PARTIALS = ["head", "header", "pages", "footer", "showcase", "contact"];

/** The partials every page has a marker for. */
const REQUIRED = ["head", "footer"];

/** A page with each `<!-- name -->` marker replaced by src/name.html. */
export function withPartials(html: string): string {
  let page = html;
  for (const name of PARTIALS) {
    const marker = `<!-- ${name} -->`;
    if (page.includes(marker)) {
      // From the folder: under jsdom, Vite rewrites `new URL(…, import.meta.url)` into a page address.
      const partial = readFileSync(`${import.meta.dirname}/../src/${name}.html`, "utf8").trim();
      page = page.replaceAll(marker, () => partial);
    } else if (REQUIRED.includes(name)) {
      throw new Error(`The page has no ${marker} marker`);
    }
  }
  return page;
}

/**
 * The page without the spaces that indent its lines. A browser collapses them with the line break
 * before them, so nothing drawn changes while no element that keeps whitespace holds a line break,
 * as tests/legal-pages.test.ts checks.
 */
export function withoutIndents(html: string): string {
  return html.replace(/\n[ \t]+/g, "\n");
}
