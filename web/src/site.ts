// Where the pages run: on the site, or inside the desktop or phone apps, which serve the same pages
// from their own origin. Online play and shared links always go through the site, which a friend
// without the app can open. It also gives the play page's address, which invites and
// notifications open.
import { SITE } from "@spirecrown/protocol/downloads";

/** A page's address: `location`, or a URL standing in for it. */
type Where = Pick<Location, "protocol" | "hostname" | "origin">;

/** What `shell` reads of the browser. */
type Device = Pick<Navigator, "userAgent" | "maxTouchPoints">;

/** The site in a browser, the desktop app, or one of the phone apps. */
export type Shell = "site" | "desktop" | "ios" | "android";

/**
 * Where the page runs. The apps serve it from `tauri://localhost` on macOS, Linux, and iOS, and
 * from `http://tauri.localhost` on Windows and Android; it reads the scheme and host rather than
 * the origin, which the URL standard leaves opaque for a custom scheme. An iPad reports a Mac's
 * user agent, but a Mac has no touch points; a Linux computer may have them, but never says
 * "iPhone" or "Macintosh". Android's WebView always says "Android", which Windows never does.
 */
export function shell(where: Omit<Where, "origin"> = location, device: Device = navigator): Shell {
  if (where.protocol === "tauri:") {
    const apple = /iPhone|iPad|Macintosh/.test(device.userAgent);
    return apple && device.maxTouchPoints > 0 ? "ios" : "desktop";
  }
  if (where.hostname === "tauri.localhost") {
    return device.userAgent.includes("Android") ? "android" : "desktop";
  }
  return "site";
}

/** Whether the page runs in one of the phone apps. */
export function onPhone(where: Shell = shell()): boolean {
  return where === "ios" || where === "android";
}

/** Whether the page runs in one of the apps. */
export function inApp(
  where: Omit<Where, "origin"> = location,
  device: Device = navigator,
): boolean {
  return shell(where, device) !== "site";
}

/**
 * The origin that online play and shared links use: the site's in the app, the page's own
 * elsewhere. The phones' end-to-end builds set VITE_SITE to the local server instead.
 */
export function siteOrigin(where: Where = location): string {
  return inApp(where) ? (import.meta.env.VITE_SITE ?? SITE) : where.origin;
}

/** The play page's path, with the room under `name`. */
export function playPath(name: "room" | "watch", room: string): string {
  return `/play?${name}=${room}`;
}

/** A finished game's page in the archive. */
export function gamePath(game: string): string {
  return `/g/${game}`;
}

/** The path of the page at `url`, without the `.html` the play page's address once ended in. */
export function cleanPath(url: URL): string {
  return url.pathname.replace(/\.html$/, "");
}

/**
 * The full address of the site's page at `path`, on `siteOrigin`: in the app, the link leaves for
 * the site, which serves pages the app has none of, and a friend without the app can open.
 */
export function siteAddress(path: string, where: Where = location): string {
  return new URL(path, siteOrigin(where)).href;
}
