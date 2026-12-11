import { CLOSE, isRoomId, parseRoomOptions, PROTOCOL_VERSION } from "@spirecrown/protocol";
import { serveAppLinks } from "./app-links";
import { serveDownload } from "./downloads";
import { addressOf, CREATE_BYTES } from "./limits";
import { lobbyStub } from "./lobby-object";
import { newRoom } from "./rooms";
import { status } from "./status";

export { LobbyObject } from "./lobby-object";
export { RoomObject } from "./room-object";

const ROOM_PATH = /^\/api\/rooms\/([^/]+)$/;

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
 * `OPTIONS /api/rooms`: the preflight a page on another origin sends before posting JSON. Only an
 * allowed origin is told it may.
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

/**
 * `POST /api/rooms`: a new room with the options in the body, or 429 past the creation limit. A
 * page on another allowed origin gets CORS headers on every answer.
 */
async function create(request: Request, env: Env): Promise<Response> {
  const origin = allowedOrigin(request, env);
  if (!origin) return status(403);
  return withCors(await createAllowed(request, env), origin);
}

/** `create` for an allowed origin. */
async function createAllowed(request: Request, env: Env): Promise<Response> {
  const { success } = await env.CREATE_LIMIT.limit({ key: addressOf(request) });
  if (!success) return status(429, "Too many new rooms; try again in a minute.");
  const type = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") return status(415, "Expected application/json.");
  if (Number(request.headers.get("Content-Length") ?? 0) > CREATE_BYTES) return status(413);
  const body = await request.text();
  if (new TextEncoder().encode(body).byteLength > CREATE_BYTES) return status(413);
  const options = parseRoomOptions(body);
  if (!options) return status(400, "The body is not a room's options.");
  const room = await newRoom(env, options);
  return room ? Response.json({ room }, { status: 201 }) : status(500);
}

/** `GET /api/rooms/:room`: the room's WebSocket, for an allowed Origin only. */
async function connect(request: Request, env: Env, room: string): Promise<Response> {
  if (!isRoomId(room)) return status(400, "That is not a room id.");
  return refusedSocket(request, env) ?? env.ROOMS.getByName(room).fetch(request);
}

/** `GET /api/lobby`: the lobby's WebSocket, for an allowed Origin, or 429 past LOBBY_LIMIT. */
async function lobby(request: Request, env: Env): Promise<Response> {
  const refused = refusedSocket(request, env);
  if (refused) return refused;
  const { success } = await env.LOBBY_LIMIT.limit({ key: addressOf(request) });
  if (!success) return status(429, "Too many lobby connections; try again in a minute.");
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
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.close(CLOSE.outdated, OUTDATED);
  return new Response(null, { status: 101, webSocket: client });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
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
    if (pathname === "/api/rooms" && request.method === "POST") return create(request, env);
    if (pathname === "/api/rooms" && request.method === "OPTIONS") return preflight(request, env);
    if (pathname === "/api/lobby" && request.method === "GET") return lobby(request, env);
    const room = ROOM_PATH.exec(pathname)?.[1];
    if (room !== undefined && request.method === "GET") return connect(request, env, room);
    return status(404);
  },
} satisfies ExportedHandler<Env>;
