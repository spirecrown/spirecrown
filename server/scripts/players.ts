// Sockets to a running server, from Node: the smoke test, `tests/two-players.ts`, and
// `tests/two-strangers.ts` play through these.
import type { GameState, Placement, Side } from "@spirecrown/engine";
import type {
  ClientMessage,
  LobbyClientMessage,
  LobbyServerMessage,
  ServerMessage,
} from "@spirecrown/protocol";
import { versioned } from "@spirecrown/protocol/version";

/** One knight a side, two tiles apart: the first player steps up and strikes. */
const TEAM: Placement[] = [{ type: "knight", x: 5, y: 4 }];

export type Player = ReturnType<typeof toRoom>;

/** A new room with standard turns, made through `POST /api/rooms`; its id. */
export async function createRoom(base: URL, headers: Record<string, string>): Promise<string> {
  const created = await fetch(versioned("/api/rooms", base), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ turnTime: "standard" }),
  });
  if (created.status !== 201) throw new Error(`POST /api/rooms answered ${created.status}`);
  const { room } = (await created.json()) as { room: string };
  return room;
}

/** A socket to an API path, which tells `heard` each line it receives and sends. */
function connect<In extends { type: string }, Out>(
  base: URL,
  path: string,
  name: string,
  headers: Record<string, string>,
  heard: (line: string) => void,
) {
  const url = versioned(path, base);
  url.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  // Node's WebSocket takes headers, which a browser sets for itself.
  const socket = new WebSocket(url.href, { headers } as never);
  const waiting = new Map<string, (message: In) => void>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  socket.addEventListener("message", (event) => {
    const text = String(event.data);
    heard(`${name} <- ${text.length > 160 ? `${text.slice(0, 160)}…` : text}`);
    if (text === "pong") return;
    const message = JSON.parse(text) as In;
    waiting.get(message.type)?.(message);
  });
  return {
    /** Settles when the socket opens, or fails if the server refuses or drops the upgrade. */
    opened: new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve());
      socket.addEventListener("close", (event) =>
        reject(new Error(`${name}'s socket closed before it opened (code ${event.code})`)),
      );
    }),
    /** Settles when the socket closes, by either side. */
    closed: new Promise<void>((resolve) =>
      socket.addEventListener("close", ({ code, reason }) => {
        heard(`${name} closed: ${code}${reason ? ` ${reason}` : ""}`);
        resolve();
      }),
    ),
    send(message: Out | "ping") {
      const text = typeof message === "string" ? message : JSON.stringify(message);
      heard(`${name} -> ${text}`);
      socket.send(text);
    },
    /** The next message of this type; ask before it can arrive. */
    next<T extends In["type"]>(type: T, ms = 15_000) {
      return new Promise<Extract<In, { type: T }>>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`${name} got no "${type}" message within ${ms / 1000} seconds`)),
          ms,
        );
        timers.add(timer);
        waiting.set(type, (message) => {
          clearTimeout(timer);
          resolve(message as Extract<In, { type: T }>);
        });
      });
    },
    /** Closes the socket and stops waiting for any message. */
    close() {
      for (const timer of timers) clearTimeout(timer);
      socket.close();
    },
  };
}

/** A socket to a room. */
export function toRoom(
  base: URL,
  room: string,
  name: string,
  headers: Record<string, string>,
  heard: (line: string) => void = () => {},
) {
  return connect<ServerMessage, ClientMessage>(base, `/api/rooms/${room}`, name, headers, heard);
}

/** A socket to the lobby, open, with the snapshot it heard first; closed again if either fails. */
export async function visitLobby(
  base: URL,
  name: string,
  headers: Record<string, string>,
  heard: (line: string) => void = () => {},
) {
  const visitor = connect<LobbyServerMessage, LobbyClientMessage>(
    base,
    "/api/lobby",
    name,
    headers,
    heard,
  );
  try {
    const [, snapshot] = await Promise.all([visitor.opened, visitor.next("lobby")]);
    return { ...visitor, snapshot };
  } catch (error) {
    visitor.close();
    throw error;
  }
}

/** The player says hello and joins with `TEAM`. */
async function join(player: Player): Promise<void> {
  const greeted = player.next("room");
  player.send({ type: "hello", token: null });
  await greeted;
  const seated = player.next("room");
  // A seat token is 22 characters of base64url; hexadecimal is a part of that alphabet.
  const token = crypto.randomUUID().replaceAll("-", "").slice(0, 22);
  player.send({ type: "join", team: TEAM, token });
  await seated;
}

/** Both players say hello and join with `TEAM`, North first; the game's state once it starts. */
export async function seat(north: Player, south: Player): Promise<GameState> {
  await Promise.all([north.opened, south.opened]);
  north.send("ping");
  // The start is awaited beside the joins, so that a room that never starts fails the caller.
  const [started] = await Promise.all([north.next("sync"), join(north).then(() => join(south))]);
  return started.state;
}

/** The first mover's opening step, from its knight's tile toward the other knight. */
export function opening(state: GameState): { side: Side; command: ClientMessage } {
  const side = state.toMove;
  const unit = side === "north" ? "n1" : "s1";
  return {
    side,
    command: { type: "command", command: { type: "move", unit, to: { x: 5, y: 5 } }, at: 0 },
  };
}
