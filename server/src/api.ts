// The API's routes that go through routes.ts's pipeline: the accounts', the reports', the
// moderators', the sync's, the archive's, the profiles', and the leaderboard's.
import { ACCOUNT_ROUTES } from "./accounts";
import { ARCHIVE_ROUTES } from "./archive";
import { DAILY_ROUTES } from "./daily";
import { LEADERBOARD_ROUTES } from "./leaderboard";
import { MOD_ROUTES } from "./moderation";
import { PROFILE_ROUTES } from "./profiles";
import { REPORT_ROUTES } from "./reports";
import { methodsOf, postsOf, routeAnswer } from "./routes";
import { PUSH_ROUTES } from "./subscriptions";
import { SYNC_ROUTES } from "./sync";
import { TOURNAMENT_ROUTES } from "./tournaments";

/** Every route, by its method and path pattern. */
export const ROUTES = {
  ...ACCOUNT_ROUTES,
  ...REPORT_ROUTES,
  ...MOD_ROUTES,
  ...SYNC_ROUTES,
  ...ARCHIVE_ROUTES,
  ...PROFILE_ROUTES,
  ...LEADERBOARD_ROUTES,
  ...PUSH_ROUTES,
  ...DAILY_ROUTES,
  ...TOURNAMENT_ROUTES,
};

/** The routes that POST, by path, for the Worker's POSTS, which checks their Origin. */
export const API_POSTS = postsOf(ROUTES);

/** The methods other than `POST` that a route answers at this path. */
export function apiMethods(pathname: string): string[] {
  return methodsOf(ROUTES, pathname);
}

/**
 * The answer to a route that doesn't POST, or null for any other request: a `GET`, or a `DELETE`,
 * which only an allowed Origin may send (403).
 */
export function apiRoute(request: Request, env: Env): Promise<Response> | Response | null {
  return routeAnswer(ROUTES, request, env);
}
