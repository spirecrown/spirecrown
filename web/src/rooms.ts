// Making a room online, and reading a friend's invite link: what the new-game dialog needs before
// any game online. The online game's own code is in online.ts, which the play page loads only
// when it goes online.
import { isRoomId } from "@spirecrown/protocol";
import type { RoomOptions } from "@spirecrown/protocol";
import { SITE } from "@spirecrown/protocol/downloads";
import { apiAddress } from "./address";
import { jsonPost } from "./post";
import { shell, siteOrigin } from "./site";
import type { Shell } from "./site";

/**
 * How an app is brought up to date: the desktop app offers the update as it opens, and the phone
 * apps update only through their store.
 */
export function updateAdvice(where: Exclude<Shell, "site">): string {
  switch (where) {
    case "desktop":
      return "Quit Spirecrown and open it again to install the update.";
    case "ios":
      return "Update Spirecrown in the App Store, then open it again.";
    case "android":
      return "Update Spirecrown in Google Play, then open it again.";
  }
}

/** What starting an online game says when the server no longer serves this page's version. */
export function outdatedText(where: Shell = shell()): string {
  return where === "site"
    ? "Spirecrown has been updated. Reload the page to play online."
    : `This copy of Spirecrown is too old to play online. ${updateAdvice(where)}`;
}

/** Why createRoom failed when the server no longer serves this page's version. */
export class Outdated extends Error {}

/**
 * The room an invite link names, on the site's origin, the one this page plays online through, or
 * this page's own, or a bare room id; null for anything else.
 */
export function roomFromLink(
  text: string,
  where: Pick<Location, "protocol" | "hostname" | "origin"> = location,
): string | null {
  const trimmed = text.trim();
  if (isRoomId(trimmed)) return trimmed;
  let link: URL;
  try {
    link = new URL(trimmed);
  } catch {
    return null;
  }
  const origins = [SITE, siteOrigin(where), where.origin];
  const room = link.searchParams.get("room");
  // Invites sent before the play page's clean address ended in .html.
  const play = link.pathname.replace(/\.html$/, "") === "/play";
  return origins.includes(link.origin) && play && room && isRoomId(room) ? room : null;
}

/**
 * Creates a room on the site with these options and gives its id. It rejects with an Error whose
 * message is for the player when the server can't be reached or refuses, an Outdated one when it
 * no longer serves this page's version.
 */
export async function createRoom(
  options: RoomOptions,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  let response: Response;
  try {
    response = await fetcher(apiAddress("/api/rooms"), jsonPost(options));
  } catch {
    throw new Error("The server couldn't be reached. Check your connection and try again.");
  }
  if (response.status === 410) throw new Outdated(outdatedText());
  if (response.status === 429) {
    throw new Error("Too many games were started from here in the last minute. Try again soon.");
  }
  const { room } = (response.status === 201 ? await response.json() : {}) as { room?: unknown };
  if (typeof room !== "string" || !isRoomId(room)) {
    throw new Error("The server couldn't start a game online. Try again in a moment.");
  }
  return room;
}
