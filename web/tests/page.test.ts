import { existsSync, readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DOWNLOADS } from "../../server/tests/release";
import { builtPage, links, PAGES, read, words } from "./dom-helpers";

const ORIGIN = "https://spirecrown.com/";
const DESCRIPTION =
  "Turn-based tactics for the browser, one on one, ten units a side. Play free against the computer, a second player at the same screen, or a friend online.";

let cached: Document | undefined;

/** index.html as the build serves it, with the shared head, the picture of the board, and the footer. */
function page(): Document {
  cached ??= builtPage("index.html");
  return cached;
}

let loaded: Promise<{ dom: JSDOM; main: typeof import("../src/main") }> | undefined;

/** index.html with main.ts loaded into it, once: main.ts runs as it is imported. */
function loadMain() {
  loaded ??= (async () => {
    // On the site's origin, so the header's account link can read localStorage as main.ts does.
    const dom = new JSDOM(page().documentElement.outerHTML, { url: ORIGIN });
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.document = dom.window.document;
    globalThis.location = dom.window.location;
    vi.stubGlobal("localStorage", dom.window.localStorage);
    return { dom, main: await import("../src/main") };
  })();
  return loaded;
}

function bodyText(): string {
  return words(page().body);
}

function attr(selector: string, name: string): string | null | undefined {
  return page().querySelector(selector)?.getAttribute(name);
}

function jsonLd(): Record<string, unknown> {
  const script = page().querySelector('script[type="application/ld+json"]');
  return JSON.parse(script?.textContent ?? "null") as Record<string, unknown>;
}

describe("index.html", () => {
  // Storefront plan: the title and description change; the rest is as it was.
  it("1: the document has lang, the title, a viewport, the description, color-scheme, and theme-colors", () => {
    const doc = page();
    expect(doc.documentElement.getAttribute("lang")).toBe("en");
    expect(doc.title).toBe("Spirecrown: turn-based tactics in your browser");
    expect(attr('meta[name="viewport"]', "content")).toBeTruthy();
    expect(attr('meta[name="description"]', "content")).toBe(DESCRIPTION);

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

  // Settings: a <picture> fetched the device's logo before a chosen scheme could be marked, so the
  // stylesheet draws the logo, and e2e/settings.spec.ts checks that only one file is fetched.
  it("3: the logo is an image with a descriptive name, drawn from a file per scheme", () => {
    const mark = page().querySelector(".hero .mark");
    expect(mark?.getAttribute("role")).toBe("img");
    const css = read("src/style.css");
    expect(css).toContain('url("/spirecrown-mark.svg")');
    expect(css).toContain('url("/spirecrown-mark-light.svg")');
    const alt = mark?.getAttribute("aria-label") ?? "";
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
      .map(words)
      .filter((text) => /tactics|ten units/i.test(text));
    const text = paragraphs.join(" ");
    expect(text).toMatch(/tactics/i);
    expect(text).toMatch(/ten units/i);
    const sentences = text.split(/[.!?](?:\s|$)/).filter((s) => s.trim() !== "");
    expect(sentences.length).toBe(1);
  });

  // Storefront plan: "In development" goes; the game is playable end to end.
  it("7: the page says the game is free, with no account and nothing to install, and no longer says In development", () => {
    expect(bodyText()).toContain("Free, with no account and nothing to install.");
    expect(bodyText()).not.toContain("In development");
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
    expect(read("index.html").toLowerCase()).not.toContain("tactics arena");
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

  // Storefront plan: Play now starts a game at once, against the computer at its gentlest level, as South.
  it("14: Play now is a link to a game against the computer on Beginner as South, with its note below", () => {
    const links = page().querySelectorAll("a.play-now");
    expect(links).toHaveLength(1);
    const link = links[0];
    expect(words(link)).toBe("Play now");
    expect(link?.getAttribute("href")).toBe(
      "/play?opponent=computer&level=beginner&side=south&start",
    );
    expect(words(link?.closest("p")?.nextElementSibling)).toBe(
      "Starts a game against the computer on Beginner.",
    );
  });

  // Storefront plan: each way to play opens the new-game dialog with its opponent chosen.
  it("15: Ways to play is an h2 over three links, one per opponent", () => {
    const heading = [...page().querySelectorAll("h2")].find((h2) => words(h2) === "Ways to play");
    expect(heading).toBeDefined();
    const section = page().querySelector(`[aria-labelledby="${heading?.id}"]`);
    expect(section?.contains(heading ?? null)).toBe(true);
    const items = [...(section?.querySelectorAll("ul > li") ?? [])];
    expect(
      items.map((item) => {
        const link = item.querySelector("a");
        return [words(link), link?.getAttribute("href"), words(item)];
      }),
    ).toEqual([
      [
        "Against the computer",
        "/play?opponent=computer",
        "Against the computer, at Beginner, Easy, Normal, or Hard, as North or South.",
      ],
      [
        "Two players at one screen",
        "/play?opponent=human",
        "Two players at one screen, taking turns.",
      ],
      [
        "A friend online",
        "/play?opponent=online",
        "A friend online: send a link, and the game starts when they join.",
      ],
    ]);
  });

  // Storefront plan: the home page gets the game pages' nav (WCAG 3.2.3, Consistent Navigation).
  it("16: Build a team links to the team builder, and the header's Pages nav links Play, Teams, Leaderboard, and the account", () => {
    const build = [...page().querySelectorAll("a")].find((a) => words(a) === "Build a team");
    expect(build?.getAttribute("href")).toBe("/team");
    expect(links(page().querySelectorAll('header nav[aria-label="Pages"] a'))).toEqual([
      ["Play", "/play"],
      ["Teams", "/team"],
      ["Leaderboard", "/leaderboard"],
      ["Sign in", "/account"],
    ]);
  });

  it("17: the canonical link, og:url, and the JSON-LD url are all https://spirecrown.com/", () => {
    expect(attr('link[rel="canonical"]', "href")).toBe(ORIGIN);
    expect(attr('meta[property="og:url"]', "content")).toBe(ORIGIN);
    expect(jsonLd()["url"]).toBe(ORIGIN);
  });

  it("18: the Open Graph tags describe the page and its 1200 by 630 PNG", () => {
    const og = (name: string) => attr(`meta[property="og:${name}"]`, "content");
    expect(og("type")).toBe("website");
    expect(og("site_name")).toBe("Spirecrown");
    expect(og("title")).toBe("Spirecrown");
    expect(og("description")).toBe(attr('meta[name="description"]', "content"));
    expect(og("image")).toBe("https://spirecrown.com/spirecrown-share.png");
    expect(og("image:type")).toBe("image/png");
    expect(og("image:width")).toBe("1200");
    expect(og("image:height")).toBe("630");
    expect(og("image:alt")?.trim()).toBeTruthy();
    const path = new URL(og("image") ?? "").pathname;
    expect(existsSync(new URL(`../public${path}`, import.meta.url))).toBe(true);
  });

  it("19: the X card is summary_large_image, with the same alt as og:image:alt, and no other twitter tags", () => {
    const twitter = [...page().querySelectorAll('meta[name^="twitter:"]')];
    expect(twitter.map((meta) => meta.getAttribute("name"))).toEqual([
      "twitter:card",
      "twitter:image:alt",
    ]);
    expect(attr('meta[name="twitter:card"]', "content")).toBe("summary_large_image");
    expect(attr('meta[name="twitter:image:alt"]', "content")).toBe(
      attr('meta[property="og:image:alt"]', "content"),
    );
  });

  it("20: the JSON-LD is one VideoGame matching the page", () => {
    expect(page().querySelectorAll('script[type="application/ld+json"]')).toHaveLength(1);
    const data = jsonLd();
    expect(data).toEqual({
      "@context": "https://schema.org",
      "@type": "VideoGame",
      name: "Spirecrown",
      description: attr('meta[name="description"]', "content"),
      url: ORIGIN,
      image: attr('meta[property="og:image"]', "content"),
      genre: ["Strategy", "Turn-based tactics"],
      gamePlatform: "Web browser",
      playMode: ["SinglePlayer", "MultiPlayer"],
      numberOfPlayers: { "@type": "QuantitativeValue", minValue: 1, maxValue: 2 },
      applicationCategory: "GameApplication",
      operatingSystem: "Any",
      inLanguage: "en",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: 0, priceCurrency: "USD" },
      accessibilityControl: ["fullKeyboardControl", "fullMouseControl"],
      accessibilityAPI: "ARIA",
    });
    expect(data).not.toHaveProperty("aggregateRating");
    expect(data).not.toHaveProperty("review");
  });

  // Storefront plan: static files can't import a constant, so this keeps the origin one value.
  it("21: every absolute address in the page, robots.txt, and sitemap.xml is on https://spirecrown.com", () => {
    const sources = [page().head.outerHTML, read("public/robots.txt"), read("public/sitemap.xml")];
    const allowed = ["https://schema.org", "http://www.sitemaps.org/schemas/sitemap/0.9"];
    const addresses = sources.flatMap((source) => source.match(/https?:\/\/[^\s"'<>]+/g) ?? []);
    expect(addresses.length).toBeGreaterThan(0);
    for (const address of addresses.filter((each) => !allowed.includes(each))) {
      expect(address.startsWith(ORIGIN), address).toBe(true);
    }
  });

  // Storefront plan: a picture must not put 109 focusable cells in front of a keyboard.
  it("22: the built page shows the board in a figure as one image, with nothing in it to focus", () => {
    const figure = page().querySelector("figure.showcase");
    const svgs = figure?.querySelectorAll("svg") ?? [];
    expect(svgs).toHaveLength(1);
    const svg = svgs[0];
    expect(svg?.getAttribute("role")).toBe("img");
    expect(svg?.getAttribute("aria-label")).toBe("A Spirecrown board in the middle of a game");
    expect(svg?.getAttribute("focusable")).toBe("false");
    const caption = svg?.nextElementSibling;
    expect(caption?.tagName).toBe("FIGCAPTION");
    expect(words(caption)).toMatch(
      /^Turn \d+: (North|South) .+ aims at [a-k]\d+\. Striped tiles are where it can aim, and hatched tiles are what the attack reaches\.$/,
    );
    for (const element of svg?.querySelectorAll("*") ?? []) {
      const names = element.getAttributeNames();
      expect(names.filter((name) => /^(tabindex|role|data-tile|aria-.*)$/.test(name))).toEqual([]);
      expect(element.classList.contains("focus-ring")).toBe(false);
    }
    expect(svg?.querySelector("title")).toBeNull();
  });

  // Review: a screen reader that jumps to the main landmark must not skip the board and the ways.
  it("24: the built page's body is the header, one main holding the hero, the picture, the ways, and the downloads, and the footer", () => {
    const { body } = page();
    expect([...body.children].map((element) => element.tagName)).toEqual([
      "HEADER",
      "MAIN",
      "FOOTER",
    ]);
    const main = body.querySelector("main.home-main");
    expect([...(main?.children ?? [])].map((element) => element.className)).toEqual([
      "hero",
      "showcase",
      "ways",
      "download",
    ]);
  });

  it("25: in the desktop app, the home page goes to the board; on the site it stays", async () => {
    const { enterApp } = (await loadMain()).main;
    const went: string[] = [];
    enterApp(new URL("tauri://localhost/"), (url) => went.push(url));
    expect(went).toEqual(["/play"]);
    enterApp(new URL("https://spirecrown.com/"), (url) => went.push(url));
    expect(went).toEqual(["/play"]);
  });
});

/** Runs main.ts afresh on index.html at this address, with this fetch, and gives the document. */
async function runMain(address: string, fetcher: typeof fetch): Promise<Document> {
  vi.resetModules();
  const dom = new JSDOM(page().documentElement.outerHTML, { url: ORIGIN });
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("localStorage", dom.window.localStorage);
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
    const license = read("public/fonts/OFL.txt");
    expect(license).toMatch(/Open Font License/i);
  });

  it("robots.txt: allows the site, keeps crawlers out of /api/, and names the sitemap", () => {
    expect(read("public/robots.txt")).toBe(
      "User-agent: *\nDisallow: /api/\n\nSitemap: https://spirecrown.com/sitemap.xml\n",
    );
  });

  it("sitemap.xml: lists the home page, the rules, the unit guide, the lessons, the leaderboard, and the tournaments, at their canonical addresses, in the sitemaps namespace, with no lastmod", () => {
    const xml = new JSDOM(read("public/sitemap.xml"), { contentType: "application/xml" }).window
      .document;
    const root = xml.documentElement;
    expect(root.localName).toBe("urlset");
    expect(root.namespaceURI).toBe("http://www.sitemaps.org/schemas/sitemap/0.9");
    const urls = root.getElementsByTagName("url");
    const locs = [...urls].map((url) => url.getElementsByTagName("loc")[0]?.textContent?.trim());
    expect(locs).toEqual([
      ORIGIN,
      `${ORIGIN}rules`,
      `${ORIGIN}units`,
      `${ORIGIN}learn`,
      `${ORIGIN}leaderboard`,
      `${ORIGIN}tournaments`,
    ]);
    for (const name of ["lastmod", "priority", "changefreq"]) {
      expect(root.getElementsByTagName(name), name).toHaveLength(0);
    }
  });

  it("share image: spirecrown-share.png is a PNG of 1200 by 630 pixels, under 300 KB", () => {
    const png = readFileSync(new URL("../public/spirecrown-share.png", import.meta.url));
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
    expect(png.length).toBeLessThan(300 * 1024);
  });

  it("13: the marks and the favicon draw without masks, which Safari can skip", () => {
    for (const file of ["spirecrown-mark.svg", "spirecrown-mark-light.svg", "favicon.svg"]) {
      const svg = read(`public/${file}`);
      expect(svg, file).not.toMatch(/<mask|mask=/);
    }
  });
});

describe("style.css", () => {
  it("11: declares the Cormorant SC @font-face and both color schemes on :root", () => {
    const css = read("src/style.css");
    const faces = css.match(/@font-face\s*\{[^}]*\}/g) ?? [];
    const cormorant = faces.find((face) => /font-family:\s*["']?Cormorant SC["']?/.test(face));
    expect(cormorant).toBeDefined();
    expect(cormorant).toMatch(/url\(\s*["']?\/fonts\/cormorant-sc-600-latin\.woff2["']?\s*\)/);
    // Settings plan: the light block gives way to light-dark() under color-scheme: dark light.
    expect(css).toMatch(/:root\s*\{[^}]*color-scheme:\s*dark light;/);
  });

  // Settings plan: the logo rises only when data-motion allows it, at the pace Settings sets.
  it("14: the logo's rise runs only when data-motion allows it, at --pace", () => {
    const css = read("src/style.css");
    expect(css).not.toMatch(/prefers-reduced-motion/);
    expect(css).toMatch(
      /:root:is\(\[data-motion="normal"\], \[data-motion="fast"\]\) \{\s*\.mark \{\s*animation: rise calc\(900ms \* var\(--pace\)\) ease-out both;/,
    );
    expect(css).toMatch(/:root\s*\{[^}]*--pace: 1;/);
    expect(css).toMatch(/:root\[data-motion="fast"\] \{\s*--pace: 0\.5;\s*\}/);
  });

  // Offline review: in a dialog the update bar sat at the dialog's end, below Start and out of
  // sight, while a screen reader read its words.
  it("style.css: the update bar stays at the window's foot in a dialog, and a modal dialog ends above it", () => {
    const css = read("src/style.css");
    expect(css).not.toMatch(/dialog \.update\s*\{[^}]*position:\s*static/);
    expect(css).toMatch(/html\.has-update\s*\{[^}]*--update-room:\s*8\.5rem/);
    expect(css).toMatch(
      /\.has-update dialog:modal\s*\{\s*bottom:\s*var\(--update-room\);\s*max-height:\s*calc\(100% - var\(--update-room\)/,
    );
  });
});

describe("the phone apps", () => {
  it("every page draws under the system bars", () => {
    for (const name of PAGES) {
      const viewport = builtPage(name)
        .querySelector('meta[name="viewport"]')
        ?.getAttribute("content");
      expect(viewport?.split(/,\s*/), name).toContain("viewport-fit=cover");
      // Touch pass: Chrome on Android shrinks the page for the keyboard, and pinch zoom stays.
      expect(viewport?.split(/,\s*/), name).toContain("interactive-widget=resizes-content");
      expect(viewport, name).not.toMatch(/user-scalable|maximum-scale/);
    }
    const css = read("src/style.css");
    for (const side of ["top", "right", "bottom", "left"]) {
      expect(css).toContain(`env(safe-area-inset-${side})`);
    }
  });

  it("play.html has the turn switch, hidden", () => {
    const doc = builtPage("play.html");
    const notify = doc.querySelector("#online .notify");
    const toggle = notify?.querySelector("button.notify-toggle");
    expect(notify?.hasAttribute("hidden")).toBe(true);
    expect(notify?.previousElementSibling?.matches(".phrases")).toBe(true);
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
