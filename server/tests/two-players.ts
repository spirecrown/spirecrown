// Plays the opening of a game against a running server, printing every message each side gets:
// a room is created, two sockets join it, the first player moves, attacks, and turns, and the
// second gives no command, so the turn timer ends the game (rule 3.17). Start the server with
// TIME_SCALE=30 (`pnpm --filter @spirecrown/server dev`, with .dev.vars copied from the
// example) so that the first turn's 300 seconds pass in 10, then run
// `node server/tests/two-players.ts`.
import type { ClientMessage } from "@spirecrown/protocol";
import { opening, seat } from "../scripts/players.ts";
import { newRoom, room } from "./printed.ts";

const id = await newRoom();
const north = room("north", id);
const south = room("south", id);
const state = await seat(north, south);

const { side: first, command: step } = opening(state);
const player = first === "north" ? north : south;
const mine = first === "north" ? "n1" : "s1";
const theirs = first === "north" ? { x: 5, y: 6 } : { x: 5, y: 4 };
const commands: ClientMessage[] = [
  step,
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
const { seed } = await north.next("reveal", 60_000);
console.log(`the timer ended the game after ${Date.now() - waited} ms; seed ${seed}`);
north.close();
south.close();
