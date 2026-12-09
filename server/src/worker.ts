import { isRoomId, newRoomId, parseRoomOptions } from "@spirecrown/protocol";
import { CREATE_BYTES } from "./limits";

export { RoomObject } from "./room-object";

const ROOM_PATH = /^\/api\/rooms\/([^/]+)$/;

function status(code: number, text: string | null = null): Response {
  return new Response(text, { status: code });
}

/**
 * Whether the request comes from a page on this Worker's own origin, whatever port it was served
 * on, or on one ORIGINS names; one with no Origin never does.
 */
function fromAllowedOrigin(request: Request, env: Env): boolean {
  const origin = request.headers.get("Origin");
  const allowed = env.ORIGINS.split(",")
    .map((each) => each.trim())
    .filter((each) => each !== "");
  return origin !== null && (origin === new URL(request.url).origin || allowed.includes(origin));
}

function randomBytes(bytes: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(bytes));
}

/** `POST /api/rooms`: a new room with the options in the body, or 429 past the creation limit. */
async function create(request: Request, env: Env): Promise<Response> {
  if (!fromAllowedOrigin(request, env)) return status(403);
  // With no accounts, the client's address is the only key there is.
  const key = request.headers.get("cf-connecting-ip") ?? "";
  const { success } = await env.CREATE_LIMIT.limit({ key });
  if (!success) return status(429, "Too many new rooms; try again in a minute.");
  const type = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") return status(415, "Expected application/json.");
  if (Number(request.headers.get("Content-Length") ?? 0) > CREATE_BYTES) return status(413);
  const body = await request.text();
  if (new TextEncoder().encode(body).byteLength > CREATE_BYTES) return status(413);
  const options = parseRoomOptions(body);
  if (!options) return status(400, "The body is not a room's options.");

  // A new id is drawn in the rare case the first is taken.
  for (;;) {
    const room = newRoomId(randomBytes);
    const made = await env.ROOMS.getByName(room).fetch("https://room/init", {
      method: "POST",
      body: JSON.stringify({ id: room, options }),
    });
    if (made.status === 201) return Response.json({ room }, { status: 201 });
    if (made.status !== 409) return status(500);
  }
}

/** `GET /api/rooms/:room`: the room's WebSocket, for an allowed Origin only. */
async function connect(request: Request, env: Env, room: string): Promise<Response> {
  if (!isRoomId(room)) return status(400, "That is not a room id.");
  if (!fromAllowedOrigin(request, env)) return status(403);
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return status(426, "Expected a WebSocket upgrade.");
  }
  return env.ROOMS.getByName(room).fetch(request);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/rooms" && request.method === "POST") return create(request, env);
    const room = ROOM_PATH.exec(pathname)?.[1];
    if (room !== undefined && request.method === "GET") return connect(request, env, room);
    return status(404);
  },
} satisfies ExportedHandler<Env>;
