// Links between pages go to the clean addresses (/play, not /play): the asset server answers
// an .html address with a redirect, a round trip before the page can start.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { builtPage } from "./dom-helpers";

const WEB = `${import.meta.dirname}/..`;
const files = (folder: string, ending: string) =>
  readdirSync(`${WEB}/${folder}`).filter((file) => file.endsWith(ending));

/** An .html address of any page web/ has, as "/play", so a page added later is covered. */
const PAGE_HTML = new RegExp(
  `/(${files("", ".html")
    .map((file) => file.replace(/\.html$/, ""))
    .join("|")})\\.html`,
  "g",
);

describe("links: pages are linked by their clean addresses", () => {
  it("links: no page links to a page of this site by its .html address", () => {
    const found = files("", ".html").flatMap((file) =>
      [...builtPage(file).querySelectorAll("a[href], link[href]")]
        .map((link) => link.getAttribute("href") ?? "")
        .filter((href) => href.startsWith("/"))
        .filter((href) => new URL(href, "https://spirecrown.com").pathname.endsWith(".html"))
        .map((href) => `${file}: ${href}`),
    );
    expect(found).toEqual([]);
  });

  it("links: no script builds a link to an .html address of this site", () => {
    const found = files("src", ".ts").filter((file) =>
      new RegExp(`["'\`]${PAGE_HTML.source}`).test(readFileSync(`${WEB}/src/${file}`, "utf8")),
    );
    expect(found).toEqual([]);
  });

  // Review: the page names were written out, so a script linking a page added later, such as
  // /rules, would have passed.
  it("links: the .html addresses checked are those of every page web/ has", () => {
    for (const page of files("", ".html")) {
      expect(`"/${page}"`.match(PAGE_HTML), page).toEqual([`/${page}`]);
    }
  });

  // Review: the unreleased entries still named /play and the rest while the site linked the
  // clean addresses.
  it("links: the changelog's unreleased entries name the pages by their clean addresses", () => {
    const changelog = readFileSync(`${WEB}/../CHANGELOG.md`, "utf8");
    const unreleased = changelog.split(/^## /m).find((part) => part.startsWith("Unreleased"));
    expect(unreleased).toBeDefined();
    expect(unreleased?.match(PAGE_HTML) ?? []).toEqual([]);
  });
});
