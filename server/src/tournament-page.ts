// A tournament's page, /t/<id>: the built tournament.html with its head naming the tournament, as a
// profile's page is served. The page's own script loads the tournament from the API.
import { tournamentFacts, tournamentPath, weekdayAndTime } from "@spirecrown/protocol";
import { iconImage, namedPage } from "./page-head";
import { tournamentInfo } from "./tournaments";

/**
 * `GET /t/<id>`: the built tournament.html, named for the tournament, or as it is with 404 for no
 * tournament, and with 429 past ARCHIVE_LIMIT. Search engines may list a listed one.
 */
export function tournamentPage(request: Request, env: Env, id: string): Promise<Response> {
  return namedPage(
    request,
    env,
    "/tournament",
    () => tournamentInfo(env.DB, id),
    (info, origin) => {
      const starts = info.status === "created" ? "Starts" : "Started";
      return {
        title: info.name,
        description: `${tournamentFacts(info)} ${starts} ${weekdayAndTime(info.startsAt, "UTC")} UTC.`,
        url: `${origin}${tournamentPath(info.id)}`,
        type: "website",
        ...iconImage(origin),
        indexable: info.listed,
      };
    },
  );
}
