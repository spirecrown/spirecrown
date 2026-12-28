import { newRoomId } from "@spirecrown/protocol";
import type { RoomOptions } from "@spirecrown/protocol";
import type { Made } from "./room";
import type { TournamentRecord } from "./tournament";

/** Whether a request to a room opens a spectator's socket: one with `watch` in its search. */
export function isWatching(request: Request): boolean {
  return new URL(request.url).searchParams.has("watch");
}

export function randomBytes(bytes: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(bytes));
}

/**
 * Creates a room, for an invite, for two players the lobby paired, bound to their two accounts
 * for a rated game, or for a daily arena, and gives its id, or null if it couldn't be made. A new
 * id is drawn in the rare case the first is taken.
 */
export async function newRoom(
  env: Env,
  options: RoomOptions,
  made: Made = {},
): Promise<string | null> {
  for (;;) {
    const room = newRoomId(randomBytes);
    const status = await initRoom(env, room, options, made);
    if (status === 201) return room;
    if (status !== 409) return null;
  }
}

/** Creates the room with this id: 201 once it is made, and 409 if the id is taken. */
export async function initRoom(
  env: Env,
  room: string,
  options: RoomOptions,
  made: Made = {},
): Promise<number> {
  const answered = await env.ROOMS.getByName(room).fetch("https://room/init", {
    method: "POST",
    body: JSON.stringify({ id: room, options, made }),
  });
  return answered.status;
}

/** The tournament with this id, as the Worker and its rooms reach it. */
export function tournamentStub(env: Env, id: string) {
  return env.TOURNAMENTS.getByName(id);
}

/** Creates the tournament with this record: 201 once it is made, and 409 if it exists. */
export async function initTournament(
  env: Env,
  id: string,
  record: TournamentRecord,
): Promise<number> {
  const answered = await tournamentStub(env, id).fetch("https://tournament/init", {
    method: "POST",
    body: JSON.stringify(record),
  });
  return answered.status;
}
