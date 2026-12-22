import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { minified } from "../scripts/public-scripts";
import { createSettings } from "../src/settings";
import { builtHtml, builtPage, read } from "./dom-helpers";

const SCRIPT = read("public/appearance.js");

const DARK = 'meta[name="theme-color"][content="#2a1452"]';
const LIGHT = 'meta[name="theme-color"][content="#f6f1e7"]';

/**
 * The home page in a window whose reduced-motion query the test sets and changes, with `stored`
 * run on it first, as a page's storage would hold it before the script runs, then `script`.
 */
function page(
  reduce: boolean,
  stored: (window: JSDOM["window"]) => void = () => undefined,
  script = SCRIPT,
) {
  const dom = new JSDOM(builtHtml("index.html"), {
    runScripts: "outside-only",
    url: "https://spirecrown.test/",
  });
  const { window } = dom;
  const query = { matches: reduce, listeners: [] as (() => void)[] };
  window.matchMedia = ((media: string) => ({
    media,
    get matches() {
      return query.matches;
    },
    addEventListener: (_type: string, listener: () => void) => query.listeners.push(listener),
  })) as unknown as typeof window.matchMedia;
  stored(window);
  window.eval(script);
  const root = window.document.documentElement;
  const media = (selector: string) =>
    window.document.querySelector(selector)?.getAttribute("media");
  const reduceMotion = (on: boolean) => {
    query.matches = on;
    for (const listener of query.listeners) listener();
  };
  const announce = (detail: object) =>
    window.dispatchEvent(new window.CustomEvent("spirecrown:settings", { detail }));
  return { window, root, media, reduceMotion, announce };
}

const storing = (value: string) => (window: JSDOM["window"]) =>
  window.localStorage.setItem("spirecrown.settings", value);

describe("appearance: the scheme and motion before the first paint", () => {
  it("appearance: a stored light scheme marks the page and its theme color before anything else runs", () => {
    const { root, media } = page(false, storing('{"scheme":"light"}'));
    expect(root.dataset["scheme"]).toBe("light");
    expect(media(LIGHT)).toBe("all");
    expect(media(DARK)).toBe("not all");
  });

  it("appearance: matching the device leaves the scheme to the device", () => {
    const { root, media } = page(false);
    expect(root.hasAttribute("data-scheme")).toBe(false);
    expect(media(DARK)).toBe("(prefers-color-scheme: dark)");
    expect(media(LIGHT)).toBe("(prefers-color-scheme: light)");
  });

  it("appearance: motion matches the device until a choice is made", () => {
    const device = page(true);
    expect(device.root.dataset["motion"]).toBe("off");
    device.reduceMotion(false);
    expect(device.root.dataset["motion"]).toBe("normal");

    const chosen = page(true, storing('{"motion":"fast"}'));
    expect(chosen.root.dataset["motion"]).toBe("fast");
    chosen.reduceMotion(false);
    expect(chosen.root.dataset["motion"]).toBe("fast");
  });

  it("appearance: a settings event re-applies, and back to the device restores the media", () => {
    const { root, media, announce } = page(false);
    announce({ scheme: "dark", motion: "off" });
    expect(root.dataset["scheme"]).toBe("dark");
    expect(root.dataset["motion"]).toBe("off");
    expect(media(DARK)).toBe("all");
    expect(media(LIGHT)).toBe("not all");
    announce({ scheme: "device", motion: "device" });
    expect(root.hasAttribute("data-scheme")).toBe(false);
    expect(media(DARK)).toBe("(prefers-color-scheme: dark)");
    expect(media(LIGHT)).toBe("(prefers-color-scheme: light)");
  });

  // Review: a page kept by the back/forward cache, or open in another tab, stayed in its old
  // scheme after a change made on another page, while its Settings dialog showed the new one.
  it("appearance: a change made on another page is applied when this page shows again", () => {
    const { window, root } = page(false);
    const elsewhere = (value: string) => window.localStorage.setItem("spirecrown.settings", value);

    elsewhere('{"scheme":"light","motion":"off"}');
    window.dispatchEvent(new window.PageTransitionEvent("pageshow", { persisted: false }));
    expect(root.hasAttribute("data-scheme")).toBe(false);
    window.dispatchEvent(new window.PageTransitionEvent("pageshow", { persisted: true }));
    expect(root.dataset["scheme"]).toBe("light");
    expect(root.dataset["motion"]).toBe("off");

    elsewhere('{"scheme":"dark"}');
    window.dispatchEvent(new window.StorageEvent("storage", { key: "spirecrown.teams" }));
    expect(root.dataset["scheme"]).toBe("light");
    window.dispatchEvent(new window.StorageEvent("storage", { key: "spirecrown.settings" }));
    expect(root.dataset["scheme"]).toBe("dark");
    expect(root.dataset["motion"]).toBe("normal");
  });

  // The build serves the script minified, by scripts/public-scripts.ts.
  it("appearance: the script as the build serves it, minified, marks the page as the one in public/ does", async () => {
    const served = await minified("appearance.js", SCRIPT);
    expect(served.length).toBeLessThan(SCRIPT.length / 2);
    const marks = (script: string, reduce: boolean, stored: string) => {
      const { root, media, announce } = page(reduce, storing(stored), script);
      const first = [root.dataset["scheme"], root.dataset["motion"], media(DARK), media(LIGHT)];
      announce({ scheme: "dark", motion: "fast" });
      return [...first, root.dataset["scheme"], root.dataset["motion"], media(DARK)];
    };
    for (const [reduce, stored] of [
      [false, '{"scheme":"light"}'],
      [true, "null"],
      [true, '{"scheme":"device","motion":"normal"}'],
    ] as const) {
      expect(marks(served, reduce, stored), stored).toEqual(marks(SCRIPT, reduce, stored));
    }
  });

  it("appearance: unreadable storage applies the defaults", () => {
    const { root } = page(true, (window) => {
      window.localStorage.getItem = () => {
        throw new Error("SecurityError: site data is blocked");
      };
    });
    expect(root.hasAttribute("data-scheme")).toBe(false);
    expect(root.dataset["motion"]).toBe("off");
  });

  it("appearance: it reads what the settings module writes", () => {
    const { root } = page(false, (window) =>
      createSettings(window.localStorage, window as unknown as typeof globalThis.window).set(
        "scheme",
        "light",
      ),
    );
    expect(root.dataset["scheme"]).toBe("light");
  });

  // The head partial puts it on every page, so a chosen scheme holds across the whole site.
  it("appearance: every page loads it in the head, after the theme colors and before any module", () => {
    for (const file of [
      "index.html",
      "play.html",
      "team.html",
      "games.html",
      "rules.html",
      "privacy.html",
      "terms.html",
    ]) {
      const doc = builtPage(file);
      const scripts = doc.querySelectorAll('script[src="/appearance.js"]');
      expect(scripts, file).toHaveLength(1);
      const [script] = scripts;
      if (!script) continue;
      for (const name of ["type", "defer", "async"])
        expect(script.hasAttribute(name), file).toBe(false);
      expect(script.parentElement, file).toBe(doc.head);
      const elements = [...doc.querySelectorAll("*")];
      const at = elements.indexOf(script);
      for (const meta of doc.querySelectorAll('meta[name="theme-color"]')) {
        expect(elements.indexOf(meta), file).toBeLessThan(at);
      }
      for (const module of doc.querySelectorAll('script[type="module"]')) {
        expect(elements.indexOf(module), file).toBeGreaterThan(at);
      }
    }
  });
});
