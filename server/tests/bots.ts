// Accounts that play tournament games by a fixed strategy, for the tests of tournaments in workerd:
// each signs up, joins the tournament on its own socket, and plays the rooms it is paired into.
import { expect } from "vitest";
import type { Side } from "@spirecrown/engine";
import type { Entry, ServerMessage } from "@spirecrown/protocol";
import { TEAM } from "../../protocol/tests/helpers";
import type { SoftPasskey } from "./authenticator";
import { open, openTournament, run, signUp } from "./clients";
import type { Client, TournamentSocket } from "./clients";

/**
 * How a bot plays: it surrenders on its first turn; or it passes every turn, until the game is a
 * draw by rule 8.4 or the other player surrenders; or it leaves the room of its third pairing
 * unopened, and surrenders on its first turn in the others.
 */
export type Strategy = "surrender" | "pass" | "wait";

export interface Bot {
  name: string;
  cookie: string;
  passkey: SoftPasskey;
  strategy: Strategy;
  tournament: string;
  /** The bot's page of the tournament. */
  socket: TournamentSocket;
  /** How many pairings the bot has been given a room for. */
  pairings: number;
}

/** A bot in its seat of a room. */
export interface Seated {
  bot: Bot;
  client: Client;
  side: Side;
}

/**
 * Waits until the tournament has taken everything this socket sent: it answers a message it can't
 * read, and answers in order. A refusal of anything sent before fails the test.
 */
export async function taken(socket: TournamentSocket): Promise<void> {
  socket.send("?");
  expect((await socket.nextOfType("refused")).reason).toBe("malformed");
}

/**
 * Signs up an account, with this rating, settled, if one is given; opens its page of the
 * tournament; and joins with the default team. It plays by `strategy`.
 */
export async function bot(
  name: string,
  tournament: string,
  strategy: Strategy = "surrender",
  rating?: number,
): Promise<Bot> {
  const { cookie, passkey } = await signUp(name);
  if (rating !== undefined) {
    await run(
      "UPDATE accounts SET rating = ?, deviation = 100, volatility = 0.06, rated_at = ? WHERE name = ?",
      rating,
      Date.now(),
      name,
    );
  }
  const socket = await openTournament(tournament, cookie);
  socket.send({ type: "join", team: TEAM });
  await taken(socket);
  return { name, cookie, passkey, strategy, tournament, socket, pairings: 0 };
}

/** The bot's entry as the tournament has it now: what a page of theirs opened now hears first. */
export async function entryOf({ tournament, cookie }: Bot): Promise<Entry | null> {
  const probe = await openTournament(tournament, cookie);
  const { entry } = await probe.nextOfType("you");
  probe.socket.close(1000);
  await probe.closed;
  return entry;
}

/**
 * The bot is given a room. It opens it, unless it waits and this is its third, and is seated by
 * its account; null when it stays away.
 */
export async function sit(entrant: Bot, room: string): Promise<Seated | null> {
  entrant.pairings += 1;
  if (entrant.strategy === "wait" && entrant.pairings === 3) return null;
  const client = await open(room, { Cookie: entrant.cookie });
  client.send({ type: "hello", token: null });
  const { you } = await client.nextOfType("room");
  expect(you, `${entrant.name} has no seat in ${room}`).not.toBeNull();
  if (!you) throw new Error("no seat");
  return { bot: entrant, client, side: you };
}

/**
 * Plays the seat's game through, by the bot's strategy or with `move` on each of its turns, and
 * leaves the room once the archive holds the game: the game's id, or null if the room closed with
 * no game, as it does when the opponent never arrives.
 */
export async function playOut(
  { bot: entrant, client, side }: Seated,
  move: "surrender" | "pass" = entrant.strategy === "pass" ? "pass" : "surrender",
): Promise<string | null> {
  let at = 0;
  for (;;) {
    const text = await Promise.race([client.nextText(), client.closed.then(() => null)]);
    if (text === null) return null;
    const message = JSON.parse(text) as ServerMessage;
    if (message.type === "archived") {
      client.socket.close(1000);
      await client.closed;
      return message.game;
    }
    if (message.type === "sync") at = message.record.length;
    if (message.type === "played") at += 1;
    if (message.type === "sync" || message.type === "played") {
      const { result, toMove } = message.state;
      if (!result && toMove === side) {
        client.send({ type: "command", command: { type: move }, at });
      }
    }
  }
}
