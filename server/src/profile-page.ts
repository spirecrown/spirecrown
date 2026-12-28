// A player's profile page, /@/<name>: the built profile.html with its head naming the player,
// since a link preview's crawler runs no script, as a game's page is served. The page's own script
// loads the profile from the API.
import { INDEXED_GAMES, profilePath } from "@spirecrown/protocol";
import { iconImage, namedPage } from "./page-head";
import { describe, profileOf } from "./profiles";

/**
 * `GET /@/<name>`: the built profile.html, named for the player as their name is spelled, or as it
 * is with 404 for no profile, and with 429 past ARCHIVE_LIMIT. Search engines may list it only
 * while the account is open and has INDEXED_GAMES games.
 */
export function profilePage(request: Request, env: Env, name: string): Promise<Response> {
  return namedPage(
    request,
    env,
    "/profile",
    () => profileOf(env.DB, name, Date.now()),
    (profile, origin) => ({
      title: profile.name,
      description: describe(profile),
      url: `${origin}${profilePath(profile.name)}`,
      type: "profile",
      ...iconImage(origin),
      extra: [["property", "profile:username", profile.name]],
      indexable: profile.kind === "open" && profile.totals.games >= INDEXED_GAMES,
    }),
  );
}
