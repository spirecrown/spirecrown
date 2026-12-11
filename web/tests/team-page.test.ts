import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

const doc = new JSDOM(readFileSync(new URL("../team.html", import.meta.url), "utf8")).window
  .document;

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
    const text = doc.querySelector("noscript")?.textContent?.replace(/\s+/g, " ").trim();
    expect(text).toContain("Spirecrown needs JavaScript to build a team.");
  });

  it("team.html: the header links home and to /play.html", () => {
    expect(doc.querySelector('header a[href="/"]')).not.toBeNull();
    expect(doc.querySelector('header a[href="/play.html"]')).not.toBeNull();
  });

  // How-to-play plan: the header nav gains How to play after Play.
  it("team.html: the header links to Play and to How to play", () => {
    const links = [...doc.querySelectorAll("header nav a")].map((link) => [
      link.textContent?.trim(),
      link.getAttribute("href"),
    ]);
    expect(links).toEqual([
      ["Play", "/play.html"],
      ["How to play", "/rules.html"],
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
