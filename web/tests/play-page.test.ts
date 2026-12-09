import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

function read(path: string): string {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

const html = read("../play.html");
const doc = new JSDOM(html).window.document;

function attr(selector: string, name: string): string | null | undefined {
  return doc.querySelector(selector)?.getAttribute(name);
}

describe("play.html", () => {
  it("play.html: the document has lang, a title naming Spirecrown, a description, and a viewport", () => {
    expect(doc.documentElement.getAttribute("lang")).toBe("en");
    expect(doc.title).toMatch(/Spirecrown/);
    expect(attr('meta[name="description"]', "content")?.trim()).toBeTruthy();
    expect(attr('meta[name="viewport"]', "content")).toBeTruthy();
    expect(attr('meta[name="color-scheme"]', "content")).toBe("dark light");
  });

  it("play.html: a noscript line says Spirecrown needs JavaScript to play", () => {
    const text = doc.querySelector("noscript")?.textContent?.replace(/\s+/g, " ").trim();
    expect(text).toContain("Spirecrown needs JavaScript to play.");
  });

  it("play.html: the header links home", () => {
    expect(doc.querySelector('header a[href="/"]')).not.toBeNull();
  });

  it("play.html: the page loads play.ts and play.css", () => {
    const scripts = [...doc.querySelectorAll('script[type="module"]')];
    expect(scripts.some((s) => /src\/play\.ts$/.test(s.getAttribute("src") ?? ""))).toBe(true);
    const styles = [...doc.querySelectorAll('link[rel="stylesheet"]')];
    expect(styles.some((s) => /src\/play\.css$/.test(s.getAttribute("href") ?? ""))).toBe(true);
  });

  // Plan: a new-game dialog asks for the opponent, the level, and the side.
  it("play.html: the new-game dialog asks for the opponent, the level, and the side by radio groups", () => {
    const groups = [...doc.querySelectorAll("dialog#setup form fieldset")].map((fieldset) => ({
      legend: fieldset.querySelector("legend")?.textContent,
      values: [...fieldset.querySelectorAll('input[type="radio"]')].map((input) =>
        input.getAttribute("value"),
      ),
    }));
    expect(groups).toEqual([
      { legend: "Opponent", values: ["computer", "human"] },
      { legend: "Level", values: ["easy", "normal", "hard"] },
      { legend: "Your side", values: ["north", "south", "random"] },
    ]);
    expect(
      doc.querySelector('dialog#setup form[method="dialog"] button[type="submit"]'),
    ).not.toBeNull();
  });

  it("play.html: the page never mentions Tactics Arena", () => {
    expect(html.toLowerCase()).not.toContain("tactics arena");
  });
});

describe("what changes, file by file", () => {
  it("web/package.json: the web package depends on the engine through the workspace", () => {
    const pkg = JSON.parse(read("../package.json")) as {
      dependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.["@spirecrown/engine"]).toBe("workspace:*");
  });

  it("web/vite.config.ts: the build has both index.html and play.html as entries", () => {
    const config = read("../vite.config.ts");
    expect(config).toMatch(/index\.html/);
    expect(config).toMatch(/play\.html/);
  });

  it("decisions: the page isn't linked from the home page", () => {
    expect(read("../index.html")).not.toMatch(/play\.html|\/play/);
  });
});
