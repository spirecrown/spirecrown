// The pipeline every API route goes through, the accounts', the reports', the moderators', the
// sync's, and the archive's alike, so that none can skip a check: the route's rate limit, the
// body, the session, what the route needs of it, and SYNC_LIMIT. A problem answers `{ problem }`
// with its status, but a body that isn't JSON or is too big, and a POST from an origin that isn't
// allowed, are refused as the Worker's other POSTs are.
import type { AccountProblem } from "@spirecrown/protocol";
import { ACCOUNT_BYTES } from "./limits";
import { relyingParty } from "./passkeys";
import type { RelyingParty } from "./passkeys";
import { allowedOrigin, jsonBody, withinLimit } from "./requests";
import { clearedCookie, sessionOf } from "./sessions";
import type { Signed } from "./sessions";

/** What a route has to work with. `signed` and `rp` are there only for routes that ask for them. */
export interface Context {
  request: Request;
  env: Env;
  db: D1Database;
  url: URL;
  now: number;
  body: string;
  /** The path's parameters, such as `id` for `/api/mod/accounts/:id`, decoded. */
  params: Record<string, string>;
  readonly signed: Signed;
  readonly rp: RelyingParty;
}

export interface Route {
  /**
   * The limit it is counted against by address: AUTH_LIMIT for the ceremonies, the name check,
   * recovery, the app token, a new name, a report, and the data download, and ARCHIVE_LIMIT for
   * reading saved games and the leaderboard.
   */
  limited?: "AUTH_LIMIT" | "ARCHIVE_LIMIT";
  /**
   * A session; a fresh one, which proved itself in the last FRESH_MS; or a moderator's, verified
   * by its user in the last MOD_VERIFIED_MS.
   */
  needs?: "session" | "fresh" | "moderator";
  /** A closed account may use it: reading why, signing out, confirming, and deleting. */
  forClosed?: true;
  /** A WebAuthn ceremony, which needs the page's relying party. */
  ceremony?: true;
  /** A body larger than ACCOUNT_BYTES: a sync's. */
  bytes?: number;
  /** Counted against SYNC_LIMIT by the session's account. */
  perAccount?: true;
  handle(context: Context): Promise<Response>;
}

/** A Worker's answer to a request on one path, as the POSTS table holds it. */
type Handler = (request: Request, env: Env) => Promise<Response>;

export function answer(data: unknown, status = 200, cookie?: string): Response {
  return Response.json(data, { status, headers: cookie ? { "Set-Cookie": cookie } : {} });
}

export function problem(status: number, refused: AccountProblem, more: object = {}): Response {
  return Response.json({ problem: refused, ...more }, { status });
}

export function done(cookie?: string): Response {
  return new Response(null, { status: 204, headers: cookie ? { "Set-Cookie": cookie } : {} });
}

export const malformed = () => problem(400, "malformed");

/** Whether the account is listed in `moderators`. */
export async function isModerator(db: D1Database, accountId: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 FROM moderators WHERE account_id = ?")
    .bind(accountId)
    .first();
  return row !== null;
}

/**
 * The parameters of a path that matches a key's pattern, or null: a `:name` segment matches any
 * one segment of the path, not empty, and is decoded. A segment that doesn't decode is malformed.
 */
function match(pattern: string, path: string): Record<string, string> | "malformed" | null {
  const parts = pattern.split("/");
  const segments = path.split("/");
  if (parts.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (const [index, part] of parts.entries()) {
    const segment = segments[index] ?? "";
    if (part.startsWith(":") && segment !== "") params[part.slice(1)] = segment;
    else if (part !== segment) return null;
  }
  try {
    return Object.fromEntries(
      Object.entries(params).map(([name, value]) => [name, decodeURIComponent(value)]),
    );
  } catch {
    return "malformed";
  }
}

/** Each route's method and path pattern, from its key, such as `GET /api/mod/accounts/:id`. */
function keysOf(routes: Record<string, Route>): [string, string, Route][] {
  return Object.entries(routes).map(([key, route]) => {
    const [method = "", pattern = ""] = key.split(" ");
    return [method, pattern, route];
  });
}

/**
 * Answers one of these routes. Each checks, in order: a ceremony's relying party, its rate limit,
 * the content type and size of a `POST`'s body, the session, what the route needs of it, and
 * SYNC_LIMIT. Deny by default: a route that needs a session refuses a closed account unless it is
 * marked `forClosed`.
 */
async function serve(
  request: Request,
  env: Env,
  route: Route,
  params: Record<string, string>,
): Promise<Response> {
  const now = Date.now();
  const url = new URL(request.url);
  const rp = relyingParty(request, env);
  if (route.ceremony && !rp) return problem(403, "origin");
  if (route.limited && !(await withinLimit(env[route.limited], request))) {
    return problem(429, "rate");
  }
  const body =
    request.method === "POST" ? await jsonBody(request, route.bytes ?? ACCOUNT_BYTES) : "";
  if (body instanceof Response) return body;
  const db = env.DB;
  const signed = route.needs ? await sessionOf(db, request, now) : null;
  if (route.needs && !signed) return answer({ problem: "signed-out" }, 401, clearedCookie(url));
  if (signed?.closed && !route.forClosed) return problem(403, "closed");
  if (route.needs === "fresh" && !signed?.fresh) return problem(403, "confirm");
  if (route.needs === "moderator" && signed) {
    if (!(await isModerator(db, signed.account.id))) return problem(403, "not-moderator");
    if (!signed.verifiedByUser) return problem(403, "verify");
  }
  if (
    route.perAccount &&
    signed &&
    !(await withinLimit(env.SYNC_LIMIT, request, signed.account.id))
  )
    return problem(429, "rate");
  return route.handle({
    request,
    env,
    db,
    url,
    now,
    body,
    params,
    get signed() {
      if (!signed) throw new Error(`${request.method} ${url.pathname} asked for no session.`);
      return signed;
    },
    get rp() {
      if (!rp) throw new Error(`${request.method} ${url.pathname} is no ceremony.`);
      return rp;
    },
  });
}

/** The routes that POST, by path, for the Worker's POSTS, which checks their Origin. */
export function postsOf(routes: Record<string, Route>): Record<string, Handler> {
  return Object.fromEntries(
    keysOf(routes)
      .filter(([method]) => method === "POST")
      .map(([, path, route]) => [
        path,
        (request: Request, env: Env) => serve(request, env, route, {}),
      ]),
  );
}

/** The methods other than `POST` that these routes answer at this path. */
export function methodsOf(routes: Record<string, Route>, pathname: string): string[] {
  return keysOf(routes)
    .filter(([method, pattern]) => method !== "POST" && match(pattern, pathname) !== null)
    .map(([method]) => method);
}

/**
 * The answer to one of these routes that doesn't POST, or null for any other request: a `GET`, or
 * a `DELETE`, which only an allowed Origin may send (403).
 */
export function routeAnswer(
  routes: Record<string, Route>,
  request: Request,
  env: Env,
): Promise<Response> | Response | null {
  const { pathname } = new URL(request.url);
  const { method } = request;
  for (const [keyMethod, pattern, route] of keysOf(routes)) {
    const params = keyMethod === method && method !== "POST" ? match(pattern, pathname) : null;
    if (params !== null) {
      if (method !== "GET" && !allowedOrigin(request, env)) return problem(403, "origin");
      return params === "malformed" ? malformed() : serve(request, env, route, params);
    }
  }
  return null;
}
