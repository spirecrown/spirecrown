// The desktop app's downloads as the site lists them in /download/downloads.json, the site's
// address, and the apps' id. It imports nothing, so the home page that reads the list stays small, and Node runs
// server/scripts/publish-downloads.ts on it as it is.

/** The site: it serves the downloads and updates, runs the game server, and opens shared links. */
export const SITE = "https://spirecrown.com";

/** The apps' bundle id and package name: `identifier` in crates/spirecrown-app/tauri.conf.json. */
export const APP_ID = "com.spirecrown.game";

/** Each system's download of the desktop app, found in a release by the end of its file's name. */
export const PLATFORMS = {
  macos: ".dmg",
  windows: "-setup.exe",
  "linux-appimage": ".AppImage",
  "linux-deb": ".deb",
  "linux-rpm": ".rpm",
} as const;

export type Platform = keyof typeof PLATFORMS;

export function isPlatform(name: string): name is Platform {
  return Object.hasOwn(PLATFORMS, name);
}

/** A file of a release, by name, with its size in bytes. */
export interface Asset {
  name: string;
  size: number;
}

/** The current version, the day it was released (`2026-12-20`), and each system's file. */
export interface Downloads {
  version: string;
  date: string;
  files: Record<Platform, Asset>;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function isAsset(value: unknown): value is Asset {
  const asset = value as Partial<Asset> | null | undefined;
  return typeof asset?.name === "string" && Number.isSafeInteger(asset.size);
}

/**
 * The list of downloads in this text, or null for anything else, a missing system included. The
 * site writes it, so it is checked as far as the page reads it.
 */
export function parseDownloads(text: string): Downloads | null {
  let data: Partial<Downloads> | null;
  try {
    data = JSON.parse(text) as Partial<Downloads> | null;
  } catch {
    return null;
  }
  const files: Partial<Record<Platform, unknown>> = data?.files ?? {};
  const whole =
    typeof data?.version === "string" &&
    DAY.test(String(data.date)) &&
    (Object.keys(PLATFORMS) as Platform[]).every((platform) => isAsset(files[platform]));
  return whole ? (data as Downloads) : null;
}
