import { describe, expect, it } from "vitest";
import { STATS, UNIT_NAMES } from "../src/names";
import { Builder } from "../src/roster";
import { createRosterTable } from "../src/roster-table";
import { CODE_TYPES } from "../src/team-code";
import { builtPage, words } from "./dom-helpers";

const doc = builtPage("team.html");

function attr(selector: string, name: string): string | null | undefined {
  return doc.querySelector(selector)?.getAttribute(name);
}

describe("team.html", () => {
  it("team.html: the document has lang, a title naming Spirecrown, a description, and a viewport", () => {
    expect(doc.documentElement.getAttribute("lang")).toBe("en");
    expect(doc.title).toMatch(/Spirecrown/);
    expect(attr('meta[name="description"]', "content")?.trim()).toBeTruthy();
    expect(attr('meta[name="viewport"]', "content")).toBeTruthy();
  });

  // Plan: /team.html is a third Vite entry with noindex.
  it("team.html: the page asks search engines not to index it", () => {
    expect(attr('meta[name="robots"]', "content")).toBe("noindex");
  });

  it("team.html: a noscript line says Spirecrown needs JavaScript to build a team", () => {
    const text = words(doc.querySelector("noscript"));
    expect(text).toContain("Spirecrown needs JavaScript to build a team.");
  });

  it("team.html: the header links home and to /play.html", () => {
    expect(doc.querySelector('header a[href="/"]')).not.toBeNull();
    expect(doc.querySelector('header a[href="/play.html"]')).not.toBeNull();
  });

  // How-to-play plan: the header nav gains How to play after Play. The unit guide: then Units.
  // Arenas plan: Arenas after Play. The tutorial: Learn after Play.
  it("team.html: the header links to Play, Learn, Arenas, How to play, Units, and the account, in that order", () => {
    const links = [...doc.querySelectorAll("header nav a")].map((link) => [
      link.textContent?.trim(),
      link.getAttribute("href"),
    ]);
    expect(links).toEqual([
      ["Play", "/play.html"],
      ["Learn", "/learn.html"],
      ["Arenas", "/play.html?arenas"],
      ["How to play", "/rules.html"],
      ["Units", "/units.html"],
      ["Sign in", "/account.html"],
    ]);
  });

  // Plan: team.html loads /src/start.ts, with data-page; start.ts imports the page's own module.
  it("team.html: the page loads start.ts alone, and names itself team in data-page", () => {
    const scripts = [...doc.querySelectorAll('script[type="module"]')];
    expect(scripts.map((s) => s.getAttribute("src"))).toEqual(["/src/start.ts"]);
    expect(doc.querySelectorAll("[data-page]")).toHaveLength(1);
    expect(attr("[data-page]", "data-page")).toBe("team");
  });

  // Plan: the loading line beside the <noscript>; start.ts shows "Loading the game…" in it
  // (role="status"), so without JavaScript only the noscript line shows, as today.
  it("team.html: a status line for start.ts sits beside the noscript line, empty until start.ts fills it", () => {
    const line = doc.querySelector('[role="status"]');
    expect(line).not.toBeNull();
    expect(line?.parentElement).toBe(doc.querySelector("noscript")?.parentElement);
    expect(line?.textContent?.trim()).toBe("");
  });
});

describe("team page: the roster", () => {
  const roster = createRosterTable(doc, new Builder([]), () => undefined);

  // The unit guide: the roster names its columns as the panel and How to play do.
  it("team page: the roster's columns are the STATS names, then Placed and Guide", () => {
    const headings = [...roster.element.querySelectorAll("thead th")].map((th) => th.textContent);
    expect(headings).toEqual(["Unit", ...STATS.map(({ name }) => name), "Placed", "Guide"]);
    const mire = roster.element.querySelector('button[data-type="mud-golem"]')?.closest("tr");
    expect(
      [...(mire?.querySelectorAll("td") ?? [])].map((td) => td.textContent).slice(0, 6),
    ).toEqual(["60", "20", "0", "0%", "5, by teleport", "2"]);
  });

  it("team page: each roster row links to its unit's entry, with the unit's name for screen readers", () => {
    const links = [...roster.element.querySelectorAll("tbody tr td:last-child a")];
    expect(links.map((link) => link.getAttribute("data-unit"))).toEqual(CODE_TYPES);
    expect(links[0]?.getAttribute("href")).toBe("/units.html#vanguard");
    for (const link of links) {
      const type = link.getAttribute("data-unit") as keyof typeof UNIT_NAMES;
      expect(link.textContent).toBe(`About the ${UNIT_NAMES[type].name}`);
      expect(link.querySelector(".visually-hidden")?.textContent).toBe(
        ` the ${UNIT_NAMES[type].name}`,
      );
    }
  });
});
