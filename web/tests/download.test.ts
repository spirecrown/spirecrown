// @vitest-environment jsdom
//
// The home page's download section (web/src/download.ts), on index.html, with the release the
// server's tests publish.
import { describe, expect, it, vi } from "vitest";
import { loadDownloads, platformOf, releasedText, showDownload, sizeText } from "../src/download";
import type { Visitor } from "../src/download";
import { DOWNLOADS } from "../../server/tests/release";
import { isShown, showPage } from "./dom-helpers";

const AGENTS = {
  safari:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
  edge: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  firefoxUbuntu: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
  android:
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  chromeOs:
    "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
};

function visitor(userAgent: string, maxTouchPoints = 0, platform?: string): Visitor {
  return { userAgent, maxTouchPoints, ...(platform && { userAgentData: { platform } }) };
}

function text(selector: string): string {
  return document.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

describe("download: the visitor's system", () => {
  it("platformOf reads the system", () => {
    expect(platformOf(visitor(AGENTS.safari))).toBe("macos");
    expect(platformOf(visitor(AGENTS.safari, 5))).toBeNull();
    expect(platformOf(visitor(AGENTS.edge))).toBe("windows");
    expect(platformOf(visitor(AGENTS.firefoxUbuntu))).toBe("linux");
    expect(platformOf(visitor(AGENTS.android, 5))).toBeNull();
    expect(platformOf(visitor(AGENTS.chromeOs))).toBeNull();
    expect(platformOf(visitor(AGENTS.iphone, 5))).toBeNull();
    expect(platformOf(visitor(AGENTS.edge, 0, "macOS"))).toBe("macos");
    expect(platformOf(visitor(AGENTS.edge, 0, "Linux"))).toBe("linux");
    expect(platformOf(visitor(AGENTS.android, 5, "Android"))).toBeNull();
    expect(platformOf(visitor("Mozilla/5.0 (PlayStation 5)"))).toBeNull();
  });
});

describe("download: what the section says", () => {
  // Corrected from the plan, which gave 7,969,177 bytes as "7.6 MB": that is 7.6 MiB, and the
  // plan's decision is decimal megabytes, in which it is 8.0 MB.
  it("sizeText is in decimal megabytes", () => {
    expect(sizeText(7_600_000)).toBe("7.6 MB");
    expect(sizeText(7_969_177)).toBe("8.0 MB");
    expect(sizeText(120_000_000)).toBe("120.0 MB");
  });

  it("releasedText names the version and the day", () => {
    expect(releasedText(DOWNLOADS)).toBe("Version 0.1.0, released 20 December 2026.");
  });

  it("showDownload offers the visitor's system first", () => {
    showPage("index");
    showDownload(document, "windows", DOWNLOADS);
    expect(isShown(document.querySelector(".download"))).toBe(true);
    const main = document.querySelector(".download-main a");
    expect(isShown(main)).toBe(true);
    expect(main?.textContent).toBe("Download for Windows");
    expect(main?.getAttribute("href")).toBe("/download/windows");
    expect(text('.download-list a[href="/download/macos"]')).toBe(
      "Download for Mac (.dmg, 7.6 MB)",
    );
    expect(text(".download-version")).toBe("Version 0.1.0, released 20 December 2026.");

    showPage("index");
    showDownload(document, "linux", DOWNLOADS);
    expect(text(".download-main a")).toBe("Download for Linux (AppImage)");
    expect(document.querySelector(".download-main a")?.getAttribute("href")).toBe(
      "/download/linux-appimage",
    );
  });

  it("showDownload hides the main link on a phone", () => {
    showPage("index");
    showDownload(document, null, DOWNLOADS);
    expect(isShown(document.querySelector(".download"))).toBe(true);
    expect(isShown(document.querySelector(".download-main"))).toBe(false);
  });
});

describe("download: the list of downloads", () => {
  type Fetch = (...call: Parameters<typeof fetch>) => Promise<Response>;

  it("loadDownloads gives null on any failure", async () => {
    const answers: (() => Promise<Response>)[] = [
      () => Promise.reject(new TypeError("offline")),
      async () => new Response("No such download.", { status: 404 }),
      async () => new Response("{not json", { status: 200 }),
      async () => {
        const files: Partial<typeof DOWNLOADS.files> = { ...DOWNLOADS.files };
        delete files["linux-rpm"];
        return Response.json({ ...DOWNLOADS, files });
      },
    ];
    for (const answer of answers) expect(await loadDownloads(vi.fn<Fetch>(answer))).toBeNull();

    const missing = new Response("No such download.", { status: 404 });
    expect(await loadDownloads(vi.fn<Fetch>(async () => missing))).toBeNull();
    expect(missing.bodyUsed).toBe(true);

    const good = vi.fn<Fetch>(async () => Response.json(DOWNLOADS));
    expect(await loadDownloads(good)).toEqual(DOWNLOADS);
    expect(good).toHaveBeenCalledWith("/download/downloads.json");
  });
});
