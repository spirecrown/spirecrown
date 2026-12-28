// What the sockets of a room, the lobby, and a tournament share: the heartbeat, the message limits
// of limits.ts, applied alike, and the alarm that comes at the soonest of what each object waits
// for.
import type {
  LobbyServerMessage,
  ServerMessage,
  TournamentServerMessage,
} from "@spirecrown/protocol";
import { MESSAGE_BYTES, RATE_CLOSE, RATE_REFUSE, RATE_WINDOW_MS } from "./limits";

export function isOpen(ws: WebSocket): boolean {
  return ws.readyState === WebSocket.OPEN;
}

/** Closes a socket that may already be closing. */
export function shut(ws: WebSocket, code: number, reason: string): void {
  try {
    ws.close(code, reason);
  } catch {
    // It was closed already.
  }
}

export function send(
  ws: WebSocket,
  message: ServerMessage | LobbyServerMessage | TournamentServerMessage,
): void {
  ws.send(JSON.stringify(message));
}

/** The part of a socket's attachment that counts its messages. */
export interface Metered {
  /** The start of its rate window, and its messages in that window. */
  window: number;
  count: number;
}

/** What a socket keeps through hibernation, in the shape its object gave it. */
export function attachmentOf<T extends Metered>(ws: WebSocket): T {
  return ws.deserializeAttachment() as T;
}

/** Answers the client's heartbeat, "ping", with "pong" without waking the object. */
export function answerPings(ctx: DurableObjectState): void {
  ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
}

/**
 * Accepts a new socket, tagged with these tags, with this attachment and a rate window that starts
 * now. Both its ends: the client's, for the response, and the object's.
 */
export function accept<T extends Metered>(
  ctx: DurableObjectState,
  attachment: Omit<T, keyof Metered>,
  now: number,
  tags: string[] = [],
): { client: WebSocket; server: WebSocket } {
  const { 0: client, 1: server } = new WebSocketPair();
  ctx.acceptWebSocket(server, tags);
  server.serializeAttachment({ ...attachment, window: now, count: 0 });
  return { client, server };
}

/** Counts the message against the socket's rate window, updating its attachment. */
function meter(
  ws: WebSocket,
  data: string | ArrayBuffer,
  now: number,
): "ok" | "too-big" | "refuse" | "close" {
  const size =
    typeof data === "string" ? new TextEncoder().encode(data).byteLength : data.byteLength;
  if (size > MESSAGE_BYTES) return "too-big";
  const attachment = attachmentOf(ws);
  if (now - attachment.window >= RATE_WINDOW_MS) {
    attachment.window = now;
    attachment.count = 0;
  }
  attachment.count += 1;
  ws.serializeAttachment(attachment);
  if (attachment.count >= RATE_CLOSE) return "close";
  return attachment.count > RATE_REFUSE ? "refuse" : "ok";
}

/** Refuses a message that can't be read. */
function refuseMalformed(ws: WebSocket): void {
  send(ws, { type: "refused", reason: "malformed" });
}

/**
 * Meters the message and reads it with parse, answering one that goes no further: too big closes
 * the socket (1009), too many refuses it with `rate` and then closes the socket (1008), and one
 * that isn't text parse accepts goes to `unreadable`, which refuses it `malformed` unless the
 * object says otherwise. The message to handle, or null.
 */
export function admit<M>(
  ws: WebSocket,
  data: string | ArrayBuffer,
  now: number,
  parse: (text: string) => M | null,
  unreadable: (ws: WebSocket) => void = refuseMalformed,
): M | null {
  switch (meter(ws, data, now)) {
    case "too-big":
      ws.close(1009, "Message too big");
      return null;
    case "close":
      ws.close(1008, "Too many messages");
      return null;
    case "refuse":
      // The same refusals in a room and in the lobby.
      send(ws, { type: "refused", reason: "rate" });
      return null;
    case "ok": {
      const message = typeof data === "string" ? parse(data) : null;
      if (!message) unreadable(ws);
      return message;
    }
  }
}

/**
 * Answers a WebSocket upgrade with a socket closed at once with `code`, after `message` if there
 * is one: a page never sees the status of a refused handshake, but it reads these.
 */
export function refuseUpgrade(
  code: number,
  reason: string,
  message?: ServerMessage | LobbyServerMessage,
): Response {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  if (message) send(server, message);
  server.close(code, reason);
  return new Response(null, { status: 101, webSocket: client });
}

/** Sets the object's alarm for this time, unless one is set sooner. */
export async function alarmBy(storage: DurableObjectStorage, time: number): Promise<void> {
  const alarm = await storage.getAlarm();
  if (alarm === null || time < alarm) await storage.setAlarm(time);
}
