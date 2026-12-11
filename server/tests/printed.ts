// Sockets for the scripts that run against `wrangler dev` (two-players.ts, two-strangers.ts),
// printing every message they get and how they closed.
import type { Placement } from "@spirecrown/engine";
import type { ClientMessage, ServerMessage } from "@spirecrown/protocol";

/** The server, by default where `wrangler dev` runs it; SERVER names another. */
const BASE = process.env.SERVER ?? "http://localhost:8787";
export const ORIGIN = "http://localhost:5173";

/** The server's address for an API path, at the protocol's version, which the server requires. */
export function api(path: string): string {
  return `${BASE}${path}?v=1`;
}

/** One knight a side, two tiles apart: the first player steps up and strikes. */
export const TEAM: Placement[] = [{ type: "knight", x: 5, y: 4 }];

export function connect<In extends { type: string }, Out>(name: string, path: string) {
  // Node's WebSocket takes headers, which a browser sets for itself.
  const socket = new WebSocket(api(path).replace(/^http/, "ws"), {
    headers: { Origin: ORIGIN },
  } as never);
  const waiting = new Map<string, (message: In) => void>();
  socket.addEventListener("message", (event) => {
    const text = String(event.data);
    console.log(`${name} <- ${text.length > 160 ? `${text.slice(0, 160)}…` : text}`);
    if (text === "pong") return;
    const message = JSON.parse(text) as In;
    waiting.get(message.type)?.(message);
  });
  return {
    opened: new Promise((resolve) => socket.addEventListener("open", resolve)),
    closed: new Promise<void>((resolve) =>
      socket.addEventListener("close", ({ code, reason }) => {
        console.log(`${name} closed: ${code}${reason ? ` ${reason}` : ""}`);
        resolve();
      }),
    ),
    send(message: Out | "ping") {
      const text = typeof message === "string" ? message : JSON.stringify(message);
      console.log(`${name} -> ${text}`);
      socket.send(text);
    },
    /** The next message of this type; ask before it can arrive. */
    next<T extends In["type"]>(type: T) {
      return new Promise<Extract<In, { type: T }>>((resolve) =>
        waiting.set(type, resolve as (message: In) => void),
      );
    },
    close: () => socket.close(),
  };
}

/** A socket to a room. */
export function toRoom(name: string, room: string) {
  return connect<ServerMessage, ClientMessage>(name, `/api/rooms/${room}`);
}

/** Says hello to the room, then joins it with this team. */
export async function join(player: ReturnType<typeof toRoom>, team: Placement[]): Promise<void> {
  const greeted = player.next("room");
  player.send({ type: "hello", token: null });
  await greeted;
  const seated = player.next("room");
  // A seat token is 22 characters of base64url; hexadecimal is a part of that alphabet.
  const token = crypto.randomUUID().replaceAll("-", "").slice(0, 22);
  player.send({ type: "join", team, token });
  await seated;
}
