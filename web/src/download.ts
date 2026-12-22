// The home page's download section, which stays hidden until the list of downloads loads: before
// the first release, offline, or without JavaScript, the page offers no link to a file that isn't
// there. Once the list loads, each link gives its file's size, and the visitor's system, if it is
// one the app runs on, gets the main link.
import { parseDownloads } from "@spirecrown/protocol/downloads";
import type { Downloads, Platform } from "@spirecrown/protocol/downloads";
import { lazily } from "@spirecrown/protocol/lazily";

/** A system the app runs on. */
export type System = "macos" | "windows" | "linux";

/** The main link for each system, and the download it points at. */
const MAIN: Record<System, { platform: Platform; text: string }> = {
  macos: { platform: "macos", text: "Download for Mac" },
  windows: { platform: "windows", text: "Download for Windows" },
  linux: { platform: "linux-appimage", text: "Download for Linux (AppImage)" },
};

/** What Chromium's `navigator.userAgentData.platform` names each system. */
const PLATFORM_NAMES: Record<string, System> = {
  macOS: "macos",
  Windows: "windows",
  Linux: "linux",
};

/** What the page reads of the browser's navigator. */
export interface Visitor {
  userAgent: string;
  maxTouchPoints: number;
  userAgentData?: { platform: string };
}

/**
 * The visitor's system, or null for a phone, a tablet, or anything the app doesn't run on. An iPad
 * says "Macintosh" in its user agent, so a Mac with a touch screen counts as an iPad.
 */
export function platformOf(visitor: Visitor): System | null {
  const named = visitor.userAgentData?.platform;
  if (named) return PLATFORM_NAMES[named] ?? null;
  const agent = visitor.userAgent;
  if (/Android|CrOS|iPhone|iPad/.test(agent)) return null;
  if (agent.includes("Macintosh")) return visitor.maxTouchPoints > 1 ? null : "macos";
  if (agent.includes("Windows")) return "windows";
  if (agent.includes("Linux")) return "linux";
  return null;
}

/** A file's size in decimal megabytes, to one place: "7.6 MB". */
export function sizeText(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

const dayFormat = lazily(
  () =>
    new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }),
);

/** The version line: "Version 0.1.0, released 20 December 2026." */
export function releasedText({ version, date }: Downloads): string {
  return `Version ${version}, released ${dayFormat().format(new Date(`${date}T00:00:00Z`))}.`;
}

/** Shows the section with each file's size and the version, and the main link for the system. */
export function showDownload(doc: Document, system: System | null, downloads: Downloads): void {
  const section = doc.querySelector<HTMLElement>(".download");
  if (!section) return;
  for (const span of section.querySelectorAll<HTMLElement>("[data-size]")) {
    const file = downloads.files[span.dataset["size"] as Platform];
    span.textContent = file ? `, ${sizeText(file.size)}` : "";
  }
  const version = section.querySelector(".download-version");
  if (version) version.textContent = releasedText(downloads);
  const main = section.querySelector<HTMLElement>(".download-main");
  const link = main?.querySelector("a");
  if (main && link && system) {
    link.href = `/download/${MAIN[system].platform}`;
    link.textContent = MAIN[system].text;
    main.hidden = false;
  }
  section.hidden = false;
}

/** The list of downloads from the site, or null on any failure or any shape it doesn't expect. */
export async function loadDownloads(fetcher: typeof fetch = fetch): Promise<Downloads | null> {
  try {
    const response = await fetcher("/download/downloads.json");
    if (response.ok) return parseDownloads(await response.text());
    // An unread body holds its request open in the browser.
    await response.body?.cancel();
    return null;
  } catch {
    return null;
  }
}
