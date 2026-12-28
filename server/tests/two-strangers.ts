// Two strangers meet in the lobby of a running server, printing every message each gets: both
// seek Standard turns, are paired into one room and leave the lobby, join the room with a knight
// each, and the first to move surrenders; a third socket in the lobby counts the game in play,
// and then sees the count fall within 10 seconds of its end. With `long`, B seeks Long turns
// instead: nothing pairs, and the third socket's snapshot lists both seats. Start the server
// (`pnpm --filter @spirecrown/server dev`, with .dev.vars copied from the example), then run
// `node server/tests/two-strangers.ts [long]`.
import { seat } from "../scripts/players.ts";
import { lobby, room } from "./printed.ts";

const a = await lobby("A");
const b = await lobby("B");

const seeking = a.next("seeking");
a.send({ type: "seek", options: { turnTime: "standard", rated: false } });
await seeking;

if (process.argv[2] === "long") {
  const opened = a.next("opened");
  b.send({ type: "seek", options: { turnTime: "long", rated: false } });
  await opened;
  const c = await lobby("C");
  console.log(`open seats: ${c.snapshot.seeks.length}; nothing paired`);
  for (const visitor of [a, b, c]) visitor.close();
} else {
  const paired = a.next("paired");
  b.send({ type: "seek", options: { turnTime: "standard", rated: false } });
  const { room: id } = await paired;
  await Promise.all([a.closed, b.closed]);

  const north = room("north", id);
  const south = room("south", id);
  const state = await seat(north, south);

  const c = await lobby("C");
  const ended = Date.now();
  const mover = state.toMove === "north" ? north : south;
  mover.send({ type: "command", command: { type: "surrender" }, at: 0 });
  // The counts may go out once for C's own arrival first.
  let { counts } = await c.next("counts");
  while (counts.games > 0) ({ counts } = await c.next("counts"));
  console.log(`${counts.games} games in play ${Date.now() - ended} ms after the surrender`);
  for (const socket of [north, south, c]) socket.close();
}
