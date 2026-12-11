// Plays the opening of a game against a running server, printing every message each side gets:
// a room is created, two sockets join it, the first player moves, attacks, and turns, and the
// second gives no command, so the turn timer ends the game (rule 3.17). Start the server with
// TIME_SCALE=30 (`pnpm --filter @spirecrown/server dev`, with .dev.vars copied from the
// example) so that the first turn's 300 seconds pass in 10, then run
// `node server/tests/two-players.ts`.
import type { Side } from "@spirecrown/engine";
import type { ClientMessage } from "@spirecrown/protocol";
import { api, join, ORIGIN, TEAM, toRoom } from "./printed.ts";

const created = await fetch(api("/api/rooms"), {
  method: "POST",
  headers: { "content-type": "application/json", Origin: ORIGIN },
  body: JSON.stringify({ turnTime: "standard" }),
});
const { room } = (await created.json()) as { room: string };
console.log(`POST /api/rooms -> ${created.status} ${room}`);

const north = toRoom("north", room);
const south = toRoom("south", room);
await Promise.all([north.opened, south.opened]);

north.send("ping");
const started = north.next("sync");
for (const player of [north, south]) await join(player, TEAM);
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
