// Plays the opening of a game against a running server, printing every message each side gets:
// a room is created, two sockets join it, the first player moves, attacks, and turns, and the
// second gives no command, so the turn timer ends the game (rule 3.17). Start the server with
// TIME_SCALE=30 (`pnpm --filter @spirecrown/server dev`, with .dev.vars copied from the
// example) so that the first turn's 300 seconds pass in 10, then run
// `node server/tests/two-players.ts`.
import type { Placement, Side } from "@spirecrown/engine";
import type { ClientMessage, ServerMessage } from "@spirecrown/protocol";

const BASE = "http://localhost:8787";
const ORIGIN = "http://localhost:5173";
/** One knight a side, two tiles apart: the first player steps up and strikes. */
const TEAM: Placement[] = [{ type: "knight", x: 5, y: 4 }];

function connect(name: string) {
  const url = `${BASE.replace(/^http/, "ws")}/api/rooms/${room}`;
  // Node's WebSocket takes headers, which a browser sets for itself.
  const socket = new WebSocket(url, { headers: { Origin: ORIGIN } } as never);
  const waiting = new Map<string, (message: ServerMessage) => void>();
  socket.addEventListener("message", (event) => {
    const text = String(event.data);
    console.log(`${name} <- ${text.length > 160 ? `${text.slice(0, 160)}…` : text}`);
    if (text === "pong") return;
    const message = JSON.parse(text) as ServerMessage;
    waiting.get(message.type)?.(message);
  });
  socket.addEventListener("close", (event) => console.log(`${name} closed: ${event.code}`));
  return {
    opened: new Promise((resolve) => socket.addEventListener("open", resolve)),
    send(message: ClientMessage | "ping") {
      const text = typeof message === "string" ? message : JSON.stringify(message);
      console.log(`${name} -> ${text}`);
      socket.send(text);
    },
    next<T extends ServerMessage["type"]>(type: T) {
      return new Promise<Extract<ServerMessage, { type: T }>>((resolve) =>
        waiting.set(type, resolve as (message: ServerMessage) => void),
      );
    },
    close: () => socket.close(),
  };
}

const created = await fetch(`${BASE}/api/rooms`, {
  method: "POST",
  headers: { "content-type": "application/json", Origin: ORIGIN },
  body: JSON.stringify({ turnTime: "standard" }),
});
const { room } = (await created.json()) as { room: string };
console.log(`POST /api/rooms -> ${created.status} ${room}`);

const north = connect("north");
const south = connect("south");
await Promise.all([north.opened, south.opened]);

north.send("ping");
const started = north.next("sync");
for (const player of [north, south]) {
  const greeted = player.next("room");
  player.send({ type: "hello", token: null });
  await greeted;
  const seated = player.next("room");
  // A seat token is 22 characters of base64url; hexadecimal is a part of that alphabet.
  const token = crypto.randomUUID().replaceAll("-", "").slice(0, 22);
  player.send({ type: "join", team: TEAM, token });
  await seated;
}
const { state } = await started;

const first: Side = state.toMove;
const player = first === "north" ? north : south;
const mine = first === "north" ? "n1" : "s1";
const theirs = first === "north" ? { x: 5, y: 6 } : { x: 5, y: 4 };
const commands: ClientMessage[] = [
  { type: "command", command: { type: "move", unit: mine, to: { x: 5, y: 5 } }, at: 0 },
  { type: "command", command: { type: "attack", unit: mine, target: theirs }, at: 1 },
  { type: "command", command: { type: "face", unit: mine, direction: "E" }, at: 2 },
];
for (const command of commands) {
  const played = player.next("played");
  player.send(command);
  await played;
}

const waited = Date.now();
console.log(`${first} has played; the other side gives no command and waits for the timer`);
const { seed } = await north.next("reveal");
console.log(`the timer ended the game after ${Date.now() - waited} ms; seed ${seed}`);
north.close();
south.close();
