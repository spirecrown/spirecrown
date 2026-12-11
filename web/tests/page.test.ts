import { existsSync, readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DOWNLOADS } from "../../server/tests/release";

let cached: Document | undefined;

function page(): Document {
  if (!cached) {
    const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    cached = new JSDOM(html).window.document;
  }
  return cached;
}

let loaded: Promise<{ dom: JSDOM; main: typeof import("../src/main") }> | undefined;

/** index.html with main.ts loaded into it, once: main.ts runs as it is imported. */
function loadMain() {
  loaded ??= (async () => {
    const dom = new JSDOM(page().documentElement.outerHTML);
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.document = dom.window.document;
    globalThis.location = dom.window.location;
    return { dom, main: await import("../src/main") };
  })();
  return loaded;
}

function bodyText(): string {
  return page().body.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function attr(selector: string, name: string): string | null | undefined {
  return page().querySelector(selector)?.getAttribute(name);
}

describe("index.html", () => {
  it("1: the document has lang, title, viewport, description, color-scheme, and theme-colors", () => {
    const doc = page();
    expect(doc.documentElement.getAttribute("lang")).toBe("en");
    expect(doc.title).toBe("Spirecrown");
    expect(attr('meta[name="viewport"]', "content")).toBeTruthy();

    const description = attr('meta[name="description"]', "content") ?? "";
    expect(description).toMatch(/Spirecrown/);
    expect(description).toMatch(/turn-based tactics/i);
    expect(description).toMatch(/browser/i);

    expect(attr('meta[name="color-scheme"]', "content")).toBe("dark light");

    const themeColors = [...doc.querySelectorAll('meta[name="theme-color"]')];
    expect(themeColors.length).toBeGreaterThanOrEqual(2);
    const media = themeColors.map((meta) => meta.getAttribute("media") ?? "");
    expect(media.some((m) => /prefers-color-scheme:\s*dark/.test(m))).toBe(true);
    expect(media.some((m) => /prefers-color-scheme:\s*light/.test(m))).toBe(true);
    for (const meta of themeColors) expect(meta.getAttribute("content")).toBeTruthy();
  });

  it("2: the tab icon is the SVG favicon, with an apple-touch-icon", () => {
    expect(attr('link[rel="icon"]', "href")).toBe("/favicon.svg");
    expect(attr('link[rel="icon"]', "type")).toBe("image/svg+xml");
    expect(attr('link[rel="apple-touch-icon"]', "href")).toBe("/apple-touch-icon.png");
  });

  it("3: the logo is a picture with a light source and an img with a descriptive alt", () => {
    const picture = page().querySelector("picture");
    expect(picture).not.toBeNull();
    const source = picture?.querySelector("source");
    expect(source?.getAttribute("srcset")).toBe("/spirecrown-mark-light.svg");
    expect(source?.getAttribute("media")).toBe("(prefers-color-scheme: light)");
    const img = picture?.querySelector("img");
    expect(img?.getAttribute("src")).toBe("/spirecrown-mark.svg");
    const alt = img?.getAttribute("alt") ?? "";
    expect(alt.trim()).not.toBe("");
    expect(alt).toMatch(/spire/i);
    expect(alt).toMatch(/board/i);
    expect(alt).toMatch(/crown/i);
  });

  it("4: exactly one h1, whose text is Spirecrown", () => {
    const headings = page().querySelectorAll("h1");
    expect(headings.length).toBe(1);
    expect(headings[0]?.textContent?.trim()).toBe("Spirecrown");
  });

  it("5: the tagline is exactly Ruse. Rise. Reign.", () => {
    expect(bodyText()).toContain("Ruse. Rise. Reign.");
  });

  it("6: one sentence on the game mentions tactics and ten units", () => {
    const paragraphs = [...page().querySelectorAll("p")]
      .map((p) => p.textContent?.replace(/\s+/g, " ").trim() ?? "")
      .filter((text) => /tactics|ten units/i.test(text));
    const text = paragraphs.join(" ");
    expect(text).toMatch(/tactics/i);
    expect(text).toMatch(/ten units/i);
    const sentences = text.split(/[.!?](?:\s|$)/).filter((s) => s.trim() !== "");
    expect(sentences.length).toBe(1);
  });

  it("7: the status is In development", () => {
    expect(bodyText()).toContain("In development");
  });

  it("8: the footer has ©, a data-year element, and Spirecrown", () => {
    const footer = page().querySelector("footer");
    expect(footer).not.toBeNull();
    const text = footer?.textContent ?? "";
    expect(text).toContain("©");
    expect(text).toContain("Spirecrown");
    expect(footer?.querySelector("[data-year]")).not.toBeNull();
  });

  it("9: the page never mentions Tactics Arena", () => {
    const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    expect(html.toLowerCase()).not.toContain("tactics arena");
  });

  it("12: the page loads main.ts, which writes the UTC year into [data-year]", async () => {
    const doc = page();
    const scripts = [...doc.querySelectorAll('script[type="module"]')];
    expect(scripts.some((s) => /src\/main\.ts$/.test(s.getAttribute("src") ?? ""))).toBe(true);

    const { dom } = await loadMain();
    dom.window.document.dispatchEvent(new dom.window.Event("DOMContentLoaded"));
    dom.window.dispatchEvent(new dom.window.Event("load"));

    const year = dom.window.document.querySelector("[data-year]")?.textContent?.trim();
    expect(year).toBe(String(new Date().getUTCFullYear()));
  });

  it("14: in the desktop app, the home page goes to the board; on the site it stays", async () => {
    const { enterApp } = (await loadMain()).main;
    const went: string[] = [];
    enterApp(new URL("tauri://localhost/"), (url) => went.push(url));
    expect(went).toEqual(["/play.html"]);
    enterApp(new URL("https://spirecrown.com/"), (url) => went.push(url));
    expect(went).toEqual(["/play.html"]);
  });
});

/** Runs main.ts afresh on index.html at this address, with this fetch, and gives the document. */
async function runMain(address: string, fetcher: typeof fetch): Promise<Document> {
  vi.resetModules();
  const dom = new JSDOM(page().documentElement.outerHTML);
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("location", Object.assign(new URL(address), { replace: vi.fn() }));
  vi.stubGlobal("fetch", fetcher);
  await import("../src/main");
  return dom.window.document;
}

// The app-release plan: the section stays hidden until the list of downloads loads.
describe("index.html: the download section", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("the download section is hidden until the downloads load", () => {
    const section = page().querySelector("section.download");
    expect(section?.hasAttribute("hidden")).toBe(true);
    const labelledBy = section?.getAttribute("aria-labelledby") ?? "";
    expect(page().getElementById(labelledBy)?.tagName).toBe("H2");
    expect(page().getElementById(labelledBy)?.textContent).toBe("Download Spirecrown");
    const links = [...(section?.querySelectorAll(".download-list a") ?? [])];
    const texts = links.map((link) => link.textContent?.replace(/\s+/g, " ").trim());
    expect(links).toHaveLength(5);
    expect(new Set(texts).size).toBe(5);
    for (const link of links) expect(link.getAttribute("href")).toMatch(/^\/download\/[a-z-]+$/);
    expect(section?.querySelector(".download-main")?.hasAttribute("hidden")).toBe(true);
  });

  it("the download section has no script in the app", async () => {
    const fetcher = vi.fn<typeof fetch>();
    await runMain("tauri://localhost/", fetcher);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("on the site, main.ts shows the section once the downloads load", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(DOWNLOADS));
    const doc = await runMain("https://spirecrown.com/", fetcher);
    expect(fetcher).toHaveBeenCalledWith("/download/downloads.json");
    await vi.waitFor(() =>
      expect(doc.querySelector(".download")?.hasAttribute("hidden")).toBe(false),
    );
    expect(doc.querySelector(".download-version")?.textContent).toBe(
      "Version 0.1.0, released 20 December 2026.",
    );
  });
});

describe("public files", () => {
  it("10: the marks, icons, font, and font license are in web/public", () => {
    const files = [
      "spirecrown-mark.svg",
      "spirecrown-mark-light.svg",
      "favicon.svg",
      "apple-touch-icon.png",
      "fonts/cormorant-sc-600-latin.woff2",
      "fonts/OFL.txt",
    ];
    for (const file of files) {
      expect(existsSync(new URL(`../public/${file}`, import.meta.url)), file).toBe(true);
    }
    const license = readFileSync(new URL("../public/fonts/OFL.txt", import.meta.url), "utf8");
    expect(license).toMatch(/Open Font License/i);
  });

  it("13: the marks and the favicon draw without masks, which Safari can skip", () => {
    for (const file of ["spirecrown-mark.svg", "spirecrown-mark-light.svg", "favicon.svg"]) {
      const svg = readFileSync(new URL(`../public/${file}`, import.meta.url), "utf8");
      expect(svg, file).not.toMatch(/<mask|mask=/);
    }
  });
});

describe("style.css", () => {
  it("11: declares the Cormorant SC @font-face and a light color-scheme media block", () => {
    const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
    const faces = css.match(/@font-face\s*\{[^}]*\}/g) ?? [];
    const cormorant = faces.find((face) => /font-family:\s*["']?Cormorant SC["']?/.test(face));
    expect(cormorant).toBeDefined();
    expect(cormorant).toMatch(/url\(\s*["']?\/fonts\/cormorant-sc-600-latin\.woff2["']?\s*\)/);
    expect(css).toMatch(/@media\s*\(\s*prefers-color-scheme:\s*light\s*\)/);
  });
});

describe("the phone apps", () => {
  const read = (name: string) =>
    new JSDOM(readFileSync(new URL(`../${name}`, import.meta.url), "utf8")).window.document;

  it("the three pages draw under the system bars", () => {
    for (const name of ["index.html", "play.html", "team.html"]) {
      const viewport = read(name).querySelector('meta[name="viewport"]')?.getAttribute("content");
      expect(viewport?.split(/,\s*/), name).toContain("viewport-fit=cover");
    }
    const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
    for (const side of ["top", "right", "bottom", "left"]) {
      expect(css).toContain(`env(safe-area-inset-${side})`);
    }
  });

  it("play.html has the turn switch, hidden", () => {
    const doc = read("play.html");
    const notify = doc.querySelector("#online .notify");
    const toggle = notify?.querySelector("button.notify-toggle");
    const words = (element: Element | null | undefined) =>
      element?.textContent?.replace(/\s+/g, " ").trim();
    expect(notify?.hasAttribute("hidden")).toBe(true);
    expect(notify?.previousElementSibling?.id).toBe("opponent");
    expect(toggle?.getAttribute("type")).toBe("button");
    expect(toggle?.getAttribute("aria-pressed")).toBe("false");
    expect(toggle?.getAttribute("aria-describedby")).toBe("notify-hint");
    expect(words(toggle)).toBe("Notify me on my turn");
    expect(words(doc.getElementById("notify-hint"))).toBe(
      "While Spirecrown is in the background, you get a notification when your turn starts, and another with 30 seconds left if you haven't moved.",
    );
    expect(notify?.querySelector(".notify-status")?.getAttribute("role")).toBe("status");
    const settings = notify?.querySelector("button.notify-settings");
    expect(words(settings)).toBe("Open Settings");
    expect(settings?.hasAttribute("hidden")).toBe(true);
  });
});
