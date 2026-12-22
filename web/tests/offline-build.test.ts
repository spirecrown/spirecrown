// The build's side of offline play: the list of files the service worker keeps, its budget, and
// the manifest and pictures that make the site installable.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { CACHE, keptBy, offlineEntry, offlineFiles, overBudget } from "../scripts/offline";
import { pagePath } from "../scripts/pages";
import { builtPage, words } from "./dom-helpers";

const WEB = `${import.meta.dirname}/..`;
const PUBLIC = `${WEB}/public`;

interface Picture {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

const manifest = JSON.parse(readFileSync(`${PUBLIC}/manifest.webmanifest`, "utf8")) as Record<
  string,
  unknown
> & { icons: Picture[]; screenshots: Picture[] };

/** The width and height a PNG says it is, from its IHDR chunk. */
function pngSize(file: string): string {
  const bytes = readFileSync(file);
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

describe("offline: the build", () => {
  it("pages: pagePath gives / for index.html and /name for the rest", () => {
    expect(pagePath("index.html")).toBe("/");
    expect(pagePath("play.html")).toBe("/play");
    expect(pagePath("privacy.html")).toBe("/privacy");
  });

  it("offline: an entry's key, integrity, and paths come from its name and bytes", () => {
    const bytes = new TextEncoder().encode("<p>a</p>");
    const digest = createHash("sha256").update(bytes).digest();
    expect(offlineEntry("play.html", bytes)).toEqual({
      paths: ["/play", "/play.html"],
      key: `/play?v=${digest.toString("hex").slice(0, 16)}`,
      integrity: `sha256-${digest.toString("base64")}`,
      bytes: 8,
    });
    expect(offlineEntry("index.html", bytes).paths).toEqual(["/", "/index.html"]);
    expect(offlineEntry("assets/a-1.js", bytes).paths).toEqual(["/assets/a-1.js"]);
  });

  // Review: a stored response keeps the headers it was served with, so a deploy that changed only
  // _headers, as the Content Security Policy, never reached a device that had the files.
  it("offline: a change to the site's headers gives every file a new key, with the same integrity", () => {
    const bytes = new TextEncoder().encode("<p>a</p>");
    const plain = offlineEntry("play.html", bytes);
    const before = offlineEntry("play.html", bytes, "/*\n  A: 1\n");
    const after = offlineEntry("play.html", bytes, "/*\n  A: 2\n");
    expect(new Set([plain.key, before.key, after.key]).size).toBe(3);
    expect(after.key).toMatch(/^\/play\?v=[0-9a-f]{16}$/);
    expect(after.integrity).toBe(plain.integrity);

    const dist = mkdtempSync(join(tmpdir(), "dist-"));
    writeFileSync(join(dist, "play.html"), bytes);
    writeFileSync(join(dist, "_headers"), "/*\n  A: 2\n");
    expect(offlineFiles(dist)[0]?.key).toBe(after.key);
  });

  // Review: the smoke test listed the files in web/dist, where a deploy also keeps the live
  // build's, so it counted and fetched files the service worker doesn't keep.
  it("offline: keptBy lists what a built sw.js fetches and stores as it installs", async () => {
    const worker = `
      self.addEventListener("install", (event) => event.waitUntil((async () => {
        const cache = await self.caches.open("spirecrown.files");
        const response = await self.fetch("/play", { integrity: "sha256-a" });
        await cache.put(new URL("/play?v=1", self.location.origin).href, response);
      })()));`;
    expect(await keptBy(worker)).toEqual([
      { path: "/play", key: "/play?v=1", integrity: "sha256-a" },
    ]);
  });

  it("offline: offlineFiles lists every file but the skipped ones, sorted", () => {
    const dist = mkdtempSync(join(tmpdir(), "dist-"));
    for (const file of [
      "index.html",
      "play.html",
      "assets/a-1.js",
      "_headers",
      "robots.txt",
      "screenshots/x.png",
      "fonts/OFL.txt",
      "fonts/f.woff2",
      "sw.js",
    ]) {
      mkdirSync(dirname(join(dist, file)), { recursive: true });
      writeFileSync(join(dist, file), file);
    }
    expect(offlineFiles(dist).map(({ paths }) => paths[0])).toEqual([
      "/",
      "/assets/a-1.js",
      "/fonts/f.woff2",
      "/play",
    ]);
  });

  it("offline: the cache name is a storage key the privacy policy lists", () => {
    expect(CACHE).toBe("spirecrown.files");
    const rows = [...builtPage("privacy.html").querySelectorAll("tbody tr")];
    const row = rows.find((each) => words(each.querySelector("th code")) === CACHE);
    expect(words(row?.querySelector("td"))).toBe("Cache storage");
  });

  it("offline: the manifest meets Chrome's install criteria", () => {
    expect(manifest["name"]).toBe("Spirecrown");
    expect(manifest["start_url"]).toBe("/play");
    expect(manifest["display"]).toBe("standalone");
    expect(manifest).not.toHaveProperty("prefer_related_applications");
    const pngs = (purpose: string) =>
      manifest.icons
        .filter((icon) => icon.type === "image/png" && icon.purpose === purpose)
        .map((icon) => icon.sizes);
    for (const purpose of ["any", "maskable"]) {
      expect(pngs(purpose), purpose).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    }
    for (const { src } of [...manifest.icons, ...manifest.screenshots]) {
      expect(existsSync(`${PUBLIC}${src}`), src).toBe(true);
    }
  });

  it("offline: each PNG in the manifest is the size it says", () => {
    const pictures = [...manifest.icons, ...manifest.screenshots].filter(
      ({ type }) => type === "image/png",
    );
    expect(pictures.length).toBeGreaterThan(0);
    for (const { src, sizes } of pictures) expect(pngSize(`${PUBLIC}${src}`), src).toBe(sizes);
    expect(pngSize(`${PUBLIC}/apple-touch-icon.png`)).toBe("180x180");
  });

  // The manifest is linked by offline.ts once the worker serves the page, so that a first visit
  // doesn't download it.
  it("offline: every page's head names the Home Screen title, and none links the manifest", () => {
    const pages = readdirSync(WEB).filter((file) => file.endsWith(".html"));
    expect(pages).toContain("index.html");
    for (const page of pages) {
      const doc = builtPage(page);
      expect(doc.querySelector('link[rel="manifest"]'), page).toBeNull();
      expect(
        doc.querySelector('meta[name="apple-mobile-web-app-title"]')?.getAttribute("content"),
        page,
      ).toBe("Spirecrown");
    }
  });

  it("offline: the build refuses an offline copy over its budget", () => {
    expect(overBudget(101, 100)).toBe(
      "The offline copy is 101 bytes, over its budget of 100 (web/scripts/offline.ts, OFFLINE_BUDGET).",
    );
    expect(overBudget(100, 100)).toBeNull();
  });
});
