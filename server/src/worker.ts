import {
  CLOSE,
  isRoomId,
  isTournamentId,
  parseErrorReport,
  parseGameCount,
  parseRoomOptions,
  profileName,
  PROTOCOL_VERSION,
  REPORT_BYTES,
} from "@spirecrown/protocol";
import { sweep } from "./accounts";
import { API_POSTS, apiMethods, apiRoute } from "./api";
import { serveAppLinks } from "./app-links";
import { browserOf } from "./browser";
import { countIn, languageFor } from "./counts";
import { serveDownload } from "./downloads";
import { serveGame } from "./game-page";
import { refreshLeaderboard } from "./leaderboard";
import { BODY_BYTES, LEADERBOARD_CRON, SWEEP_CRON } from "./limits";
import { lobbyStub } from "./lobby-object";
import { logError, logReport } from "./log";
import { profilePage } from "./profile-page";
import { allowedOrigin, jsonBody, withinLimit } from "./requests";
import type { Origin } from "./requests";
import { ACCOUNT_HEADER } from "./room-object";
import { isWatching, newRoom, tournamentStub } from "./rooms";
import { sessionOf } from "./sessions";
import { refuseUpgrade } from "./sockets";
import { readOnly, status } from "./status";
import { tournamentPage } from "./tournament-page";
import { scheduleWeekly } from "./tournaments";

export { LobbyObject } from "./lobby-object";
export { PictureObject } from "./picture-object";
export { RoomObject } from "./room-object";
export { TournamentObject } from "./tournament-object";

const ROOM_PATH = /^\/api\/rooms\/([^/]+)$/;
/** A game's page, /g/<id>, and its picture, /g/<id>.png. */
const GAME_PATH = /^\/g\/([^/.]+)(\.png)?$/;
/** A tournament's page, /t/<id>, and its socket. */
const TOURNAMENT_PAGE = /^\/t\/([^/]+)$/;
const TOURNAMENT_SOCKET = /^\/api\/tournaments\/([^/]+)\/socket$/;

/** Each Cron Trigger's job, by the expression that fired. */
const JOBS: Record<string, (env: Env, now: number) => Promise<unknown>> = {
  [SWEEP_CRON]: (env, now) => Promise.all([sweep(env.DB, now), scheduleWeekly(env, now)]),
  [LEADERBOARD_CRON]: (env, now) => refreshLeaderboard(env.DB, now),
};

/** The headers every answer of the Worker carries; `_headers` gives the site's files theirs. */
const WORKER_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
};

/**
 * The response, with the CORS headers that let a page on another allowed origin, such as the
 * desktop app's, read it: it must see every answer, a 429 included, to tell the player what
 * happened. A page on the Worker's own origin, or on one that isn't allowed, gets none.
 */
function withCors(response: Response, origin: Origin | null): Response {
  if (!origin || origin.own) return response;
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin.origin);
  headers.append("Vary", "Origin");
  return new Response(response.body, { status: response.status, headers });
}

/**
 * `OPTIONS` on a path of POSTS or of an API route: the preflight a page on another origin sends
 * before posting JSON, or before sending an app's bearer token. Only an allowed origin is told it
 * may use the path's `methods`.
 */
function preflight(request: Request, env: Env, methods: string[]): Response {
  const origin = allowedOrigin(request, env);
  if (!origin) return status(403);
  const response = new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Methods": methods.join(", "),
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      // Chromium's cap; WebKit caps it lower by itself.
      "Access-Control-Max-Age": "7200",
    },
  });
  return withCors(response, origin);
}

function isUpgrade(request: Request): boolean {
  return request.headers.get("Upgrade")?.toLowerCase() === "websocket";
}

/** 403 for a request from an origin that isn't allowed, 426 for one that isn't an upgrade. */
function refusedSocket(request: Request, env: Env): Response | null {
  if (!allowedOrigin(request, env)) return status(403);
  if (!isUpgrade(request)) return status(426, "Expected a WebSocket upgrade.");
  return null;
}

/**
 * A POST's JSON body as text, or the answer refusing it: 429 past `limit`, 415 when it isn't
 * JSON, and 413 over `bytes`.
 */
async function posted(
  request: Request,
  limit: RateLimit,
  tooMany: string,
  bytes: number,
): Promise<string | Response> {
  if (!(await withinLimit(limit, request))) return status(429, tooMany);
  return jsonBody(request, bytes);
}

/** `POST /api/rooms`: a new room with the options in the body, or 429 past the creation limit. */
async function create(request: Request, env: Env): Promise<Response> {
  const tooMany = "Too many new rooms; try again in a minute.";
  const body = await posted(request, env.CREATE_LIMIT, tooMany, BODY_BYTES);
  if (body instanceof Response) return body;
  const options = parseRoomOptions(body);
  if (!options) return status(400, "The body is not a room's options.");
  const room = await newRoom(env, options);
  return room ? Response.json({ room }, { status: 201 }) : status(500);
}

/** `POST /api/errors`: one error report from a page, written to the log; 204. */
async function report(request: Request, env: Env): Promise<Response> {
  const tooMany = "Too many error reports; try again in a minute.";
  const body = await posted(request, env.REPORT_LIMIT, tooMany, REPORT_BYTES);
  if (body instanceof Response) return body;
  const parsed = parseErrorReport(body);
  if (!parsed) return status(400, "The body is not an error report.");
  logReport(parsed, browserOf(request.headers.get("User-Agent")));
  return status(204);
}

/**
 * `POST /api/counts`: a game at a page's own screen or a lesson started or ended, counted unless
 * the browser objects; 204 either way.
 */
async function count(request: Request, env: Env): Promise<Response> {
  const tooMany = "Too many game counts; try again in a minute.";
  const body = await posted(request, env.COUNT_LIMIT, tooMany, BODY_BYTES);
  if (body instanceof Response) return body;
  const game = parseGameCount(body);
  if (!game) return status(400, "The body is not a game count.");
  const language = languageFor(request.headers);
  if (language !== null) countIn(env, { ...game, language });
  return status(204);
}

/** The API's POSTs, by path. */
const POSTS: Record<string, (request: Request, env: Env) => Promise<Response>> = {
  "/api/rooms": create,
  "/api/errors": report,
  "/api/counts": count,
  ...API_POSTS,
};

/**
 * A POST to the API, for an allowed origin only (403). A page on another allowed origin gets CORS
 * headers on every answer.
 */
async function post(
  request: Request,
  env: Env,
  answer: (request: Request, env: Env) => Promise<Response>,
): Promise<Response> {
  const origin = allowedOrigin(request, env);
  if (!origin) return status(403);
  return withCors(await answer(request, env), origin);
}

/**
 * An API route's answer to a `GET` or a `DELETE`, which a page on another allowed origin, such
 * as an app's with its bearer token, may read.
 */
async function readable(
  request: Request,
  env: Env,
  answer: Promise<Response> | Response,
): Promise<Response> {
  return withCors(await answer, allowedOrigin(request, env));
}

/**
 * The request with its signed-in account in ACCOUNT_HEADER, with its rating and its mute's end
 * while a moderator has it muted, which only this sets: whatever the client sent there is
 * replaced, or removed for a guest or when `signedIn` is false. An expired or unknown session, or
 * a closed account, counts as a guest.
 */
async function withAccount(request: Request, env: Env, signedIn: boolean): Promise<Request> {
  const headers = new Headers(request.headers);
  const signed = signedIn ? await sessionOf(env.DB, request, Date.now()) : null;
  if (signed && !signed.closed) headers.set(ACCOUNT_HEADER, JSON.stringify(signed.account));
  else headers.delete(ACCOUNT_HEADER);
  return new Request(request, { headers });
}

/**
 * `GET /api/rooms/:room`: the room's WebSocket, for an allowed Origin only; with `?watch`, a
 * spectator's, or 429 past WATCH_LIMIT. A player's socket carries their signed-in account to the
 * room, a spectator's none.
 */
async function connect(request: Request, env: Env, room: string): Promise<Response> {
  if (!isRoomId(room)) return status(400, "That is not a room id.");
  const refused = refusedSocket(request, env);
  if (refused) return refused;
  const watching = isWatching(request);
  if (watching && !(await withinLimit(env.WATCH_LIMIT, request))) {
    return status(429, "Too many spectator connections; try again in a minute.");
  }
  return env.ROOMS.getByName(room).fetch(await withAccount(request, env, !watching));
}

/**
 * A WebSocket to `stub` that carries the signed-in account, for an allowed Origin, or 429 past
 * `limit` with `tooMany`: the lobby's, `GET /api/lobby`, past LOBBY_LIMIT, and a tournament's,
 * `GET /api/tournaments/:id/socket`, past TOURNAMENT_LIMIT.
 */
async function accountSocket(
  request: Request,
  env: Env,
  stub: Fetcher,
  limit: RateLimit,
  tooMany: string,
): Promise<Response> {
  const refused = refusedSocket(request, env);
  if (refused) return refused;
  if (!(await withinLimit(limit, request))) return status(429, tooMany);
  return stub.fetch(await withAccount(request, env, true));
}

function lobby(request: Request, env: Env): Promise<Response> {
  const tooMany = "Too many lobby connections; try again in a minute.";
  return accountSocket(request, env, lobbyStub(env), env.LOBBY_LIMIT, tooMany);
}

function tournament(request: Request, env: Env, id: string): Promise<Response> | Response {
  if (!isTournamentId(id)) return status(400, "That is not a tournament id.");
  const tooMany = "Too many tournament connections; try again in a minute.";
  return accountSocket(request, env, tournamentStub(env, id), env.TOURNAMENT_LIMIT, tooMany);
}

/** The protocol version an API request asks for, `?v=`, or null when it is missing or malformed. */
export function apiVersion(url: URL): number | null {
  const v = url.searchParams.get("v");
  return v !== null && /^\d+$/.test(v) ? Number(v) : null;
}

const OUTDATED = "This version of Spirecrown is out of date.";

/**
 * The answer to an allowed page that asks for another version of the protocol: a POST gets 410,
 * and a socket is opened and closed at once with CLOSE.outdated, since a page never sees the
 * status of a refused handshake. Anything else, and any other origin, is routed as usual.
 */
function outdated(request: Request, env: Env): Response | null {
  const origin = allowedOrigin(request, env);
  if (!origin) return null;
  if (request.method === "POST") return withCors(status(410, OUTDATED), origin);
  if (!isUpgrade(request)) return null;
  return refuseUpgrade(CLOSE.outdated, OUTDATED);
}

/**
 * The answer with the Worker's headers set, on a copy, since a room's answer has immutable headers,
 * and with `Cache-Control: no-store` unless it says how long it may be kept, as a download and the
 * app links do. A WebSocket's `101` passes as it is: a copy would lose its socket. A game's or a
 * profile's page, a page of the site served through ASSETS, keeps the headers `_headers` gives it.
 */
function secured(response: Response): Response {
  if (response.webSocket) return response;
  const answer = new Response(response.body, response);
  if (!answer.headers.has("Content-Security-Policy")) {
    for (const [name, value] of Object.entries(WORKER_HEADERS)) answer.headers.set(name, value);
  }
  if (!answer.headers.has("Cache-Control")) answer.headers.set("Cache-Control", "no-store");
  return answer;
}

/** The Worker's answer to a request, by its method and path. */
function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> | Response {
  const url = new URL(request.url);
  const { pathname } = url;
  if (pathname.startsWith("/download/")) return serveDownload(request, env);
  if (pathname.startsWith("/.well-known/")) return serveAppLinks(request, env);
  const game = GAME_PATH.exec(pathname);
  if (game?.[1] !== undefined) return serveGame(request, env, ctx, game[1], game[2] !== undefined);
  const profile = profileName(pathname);
  if (profile !== undefined) return readOnly(request, () => profilePage(request, env, profile));
  const page = TOURNAMENT_PAGE.exec(pathname)?.[1];
  if (page !== undefined) return readOnly(request, () => tournamentPage(request, env, page));
  // Every API route serves one version of the protocol; a preflight is answered whatever its
  // version, so that the page can read the refusal.
  const api = pathname.startsWith("/api/");
  if (api && request.method !== "OPTIONS" && apiVersion(url) !== PROTOCOL_VERSION) {
    const refused = outdated(request, env);
    if (refused) return refused;
  }
  const answer = POSTS[pathname];
  if (answer && request.method === "POST") return post(request, env, answer);
  const methods = [...(answer ? ["POST"] : []), ...apiMethods(pathname)];
  if (methods.length > 0 && request.method === "OPTIONS") return preflight(request, env, methods);
  const routed = apiRoute(request, env);
  if (routed) return readable(request, env, routed);
  if (pathname === "/api/lobby" && request.method === "GET") return lobby(request, env);
  const room = ROOM_PATH.exec(pathname)?.[1];
  if (room !== undefined && request.method === "GET") return connect(request, env, room);
  const socket = TOURNAMENT_SOCKET.exec(pathname)?.[1];
  if (socket !== undefined && request.method === "GET") return tournament(request, env, socket);
  return status(404);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return secured(await route(request, env, ctx));
    } catch (error) {
      logError("worker", error);
      return secured(status(500));
    }
  },

  /**
   * The Cron Triggers, each picked by its expression. Daily, expired sessions, challenges, app
   * codes, and guests' games are deleted, and old resolved reports, deleted teams, and log rows,
   * and the next Weekly Arena is made; every 10 minutes the leaderboard is remade. Any other
   * expression does nothing.
   */
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    await JOBS[controller.cron]?.(env, Date.now());
  },
} satisfies ExportedHandler<Env>;
