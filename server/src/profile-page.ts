// A player's profile page, /@/<name>: the built profile.html with its head naming the player,
// since a link preview's crawler runs no script, as a game's page is served. The page's own script
// loads the profile from the API.
import { INDEXED_GAMES, profilePath } from "@spirecrown/protocol";
import { builtPage, withHead, withStatus } from "./page-head";
import { describe, profileOf } from "./profiles";
import { withinLimit } from "./requests";
import { headed, methodNotAllowed } from "./status";

/** The site's 180-pixel icon, which a profile's link preview shows, as lichess's show its logo. */
const ICON = { path: "/apple-touch-icon.png", type: "image/png", width: 180, height: 180 };

/**
 * `GET /@/<name>`: the built profile.html, named for the player as their name is spelled, or as it
 * is with 404 for no profile, and with 429 past ARCHIVE_LIMIT. Search engines may list it only
 * while the account is open and has INDEXED_GAMES games.
 */
export async function profilePage(request: Request, env: Env, name: string): Promise<Response> {
  const url = new URL(request.url);
  const page = await builtPage(env, url, "/profile");
  if (!(await withinLimit(env.ARCHIVE_LIMIT, request))) return withStatus(page, 429);
  const profile = await profileOf(env.DB, name, Date.now());
  if (!profile) return withStatus(page, 404);
  const { path, ...image } = ICON;
  return withHead(withStatus(page, 200), {
    title: profile.name,
    description: describe(profile),
    url: `${url.origin}${profilePath(profile.name)}`,
    type: "profile",
    image: { url: `${url.origin}${path}`, ...image },
    imageAlt: "The Spirecrown mark",
    card: "summary",
    extra: [["property", "profile:username", profile.name]],
    indexable: profile.kind === "open" && profile.totals.games >= INDEXED_GAMES,
  });
}

/** `GET` or `HEAD /@/<name>`, a player's profile page. */
export async function serveProfile(request: Request, env: Env, name: string): Promise<Response> {
  const refused = methodNotAllowed(request);
  if (refused) return refused;
  return headed(request, await profilePage(request, env, name));
}
