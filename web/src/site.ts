// Where the pages run: on the site, or inside the desktop app, which serves the same pages from
// its own origin. Online play and shared links always go through the site, which a friend
// without the app can open.

/** The site, which runs the game server and opens every shared link. */
export const SITE = "https://spirecrown.com";

/** A page's address: `location`, or a URL standing in for it. */
type Where = Pick<Location, "protocol" | "hostname" | "origin">;

/**
 * Whether the page runs in the desktop app: `tauri://localhost` on macOS and Linux,
 * `http://tauri.localhost` on Windows. It reads the scheme and host rather than the origin, which
 * the URL standard leaves opaque for a custom scheme.
 */
export function inApp(where: Omit<Where, "origin"> = location): boolean {
  return where.protocol === "tauri:" || where.hostname === "tauri.localhost";
}

/** The origin that online play and shared links use: the site's in the app, the page's own elsewhere. */
export function siteOrigin(where: Where = location): string {
  return inApp(where) ? SITE : where.origin;
}
