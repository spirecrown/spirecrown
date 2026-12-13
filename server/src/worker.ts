import {
  CLOSE,
  isRoomId,
  parseErrorReport,
  parseGameCount,
  parseRoomOptions,
  PROTOCOL_VERSION,
  REPORT_BYTES,
} from "@spirecrown/protocol";
import { serveAppLinks } from "./app-links";
import { browserOf } from "./browser";
import { countIn, languageFor } from "./counts";
import { serveDownload } from "./downloads";
import { addressOf, BODY_BYTES } from "./limits";
import { lobbyStub } from "./lobby-object";
import { logError, logReport } from "./log";
import { isWatching, newRoom } from "./rooms";
import { refuseUpgrade } from "./sockets";
import { status } from "./status";

export { LobbyObject } from "./lobby-object";
export { RoomObject } from "./room-object";

const ROOM_PATH = /^\/api\/rooms\/([^/]+)$/;

/** The headers every answer of the Worker carries; `_headers` gives the site's files theirs. */
const WORKER_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
};

/** A request's Origin, and whether it is this Worker's own. */
interface Origin {
  origin: string;
  own: boolean;
}

/**
 * The request's Origin, if it is this Worker's own, whatever port it was served on, or one ORIGINS
 * names; null otherwise, and for a request with no Origin.
 */
function allowedOrigin(request: Request, env: Env): Origin | null {
  const origin = request.headers.get("Origin");
  const allowed = env.ORIGINS.split(",")
    .map((each) => each.trim())
    .filter((each) => each !== "");
  if (origin === null) return null;
  const own = origin === new URL(request.url).origin;
  return own || allowed.includes(origin) ? { origin, own } : null;
}

/**
 * The response, with the CORS headers that let a page on another allowed origin, such as the
 * desktop app's, read it: it must see every answer, a 429 included, to tell the player what
 * happened. A page on the Worker's own origin needs none.
 */
function withCors(response: Response, { origin, own }: Origin): Response {
  if (own) return response;
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  headers.append("Vary", "Origin");
  return new Response(response.body, { status: response.status, headers });
}

/**
 * `OPTIONS` on a path of POSTS: the preflight a page on another origin sends before posting JSON.
 * Only an allowed origin is told it may.
 */
function preflight(request: Request, env: Env): Response {
  const origin = allowedOrigin(request, env);
  if (!origin) return status(403);
  const response = new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Methods": "POST",
      "Access-Control-Allow-Headers": "Content-Type",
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

/** Whether the client's address is still within `limit`, a rate-limiting binding. */
async function withinLimit(limit: RateLimit, request: Request): Promise<boolean> {
  const { success } = await limit.limit({ key: addressOf(request) });
  return success;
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
  const type = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") return status(415, "Expected application/json.");
  if (Number(request.headers.get("Content-Length") ?? 0) > bytes) return status(413);
  const body = await request.text();
  if (new TextEncoder().encode(body).byteLength > bytes) return status(413);
  return body;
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
 * `GET /api/rooms/:room`: the room's WebSocket, for an allowed Origin only; with `?watch`, a
 * spectator's, or 429 past WATCH_LIMIT.
 */
async function connect(request: Request, env: Env, room: string): Promise<Response> {
  if (!isRoomId(room)) return status(400, "That is not a room id.");
  const refused = refusedSocket(request, env);
  if (refused) return refused;
  if (isWatching(request) && !(await withinLimit(env.WATCH_LIMIT, request))) {
    return status(429, "Too many spectator connections; try again in a minute.");
  }
  return env.ROOMS.getByName(room).fetch(request);
}

/** `GET /api/lobby`: the lobby's WebSocket, for an allowed Origin, or 429 past LOBBY_LIMIT. */
async function lobby(request: Request, env: Env): Promise<Response> {
  const refused = refusedSocket(request, env);
  if (refused) return refused;
  if (!(await withinLimit(env.LOBBY_LIMIT, request))) {
    return status(429, "Too many lobby connections; try again in a minute.");
  }
  return lobbyStub(env).fetch(request);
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
 * app links do. A WebSocket's `101` passes as it is: a copy would lose its socket.
 */
function secured(response: Response): Response {
  if (response.webSocket) return response;
  const answer = new Response(response.body, response);
  for (const [name, value] of Object.entries(WORKER_HEADERS)) answer.headers.set(name, value);
  if (!answer.headers.has("Cache-Control")) answer.headers.set("Cache-Control", "no-store");
  return answer;
}

/** The Worker's answer to a request, by its method and path. */
function route(request: Request, env: Env): Promise<Response> | Response {
  const url = new URL(request.url);
  const { pathname } = url;
  if (pathname.startsWith("/download/")) return serveDownload(request, env);
  if (pathname.startsWith("/.well-known/")) return serveAppLinks(request, env);
  // Every API route serves one version of the protocol; a preflight is answered whatever its
  // version, so that the page can read the refusal.
  const api = pathname.startsWith("/api/");
  if (api && request.method !== "OPTIONS" && apiVersion(url) !== PROTOCOL_VERSION) {
    const refused = outdated(request, env);
    if (refused) return refused;
  }
  const answer = POSTS[pathname];
  if (answer && request.method === "POST") return post(request, env, answer);
  if (answer && request.method === "OPTIONS") return preflight(request, env);
  if (pathname === "/api/lobby" && request.method === "GET") return lobby(request, env);
  const room = ROOM_PATH.exec(pathname)?.[1];
  if (room !== undefined && request.method === "GET") return connect(request, env, room);
  return status(404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return secured(await route(request, env));
    } catch (error) {
      logError("worker", error);
      return secured(status(500));
    }
  },
} satisfies ExportedHandler<Env>;
