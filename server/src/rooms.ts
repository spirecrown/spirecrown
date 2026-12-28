import { newRoomId } from "@spirecrown/protocol";
import type { RoomOptions } from "@spirecrown/protocol";

/** Whether a request to a room opens a spectator's socket: one with `watch` in its search. */
export function isWatching(request: Request): boolean {
  return new URL(request.url).searchParams.has("watch");
}

export function randomBytes(bytes: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(bytes));
}

/**
 * Creates a room, for an invite or for two players the lobby paired, bound to their two accounts
 * for a rated game, and gives its id, or null if it couldn't be made. A new id is drawn in the
 * rare case the first is taken.
 */
export async function newRoom(
  env: Env,
  options: RoomOptions,
  from?: "lobby",
  rated?: [string, string] | null,
): Promise<string | null> {
  for (;;) {
    const room = newRoomId(randomBytes);
    const made = await env.ROOMS.getByName(room).fetch("https://room/init", {
      method: "POST",
      body: JSON.stringify({ id: room, options, from, rated }),
    });
    if (made.status === 201) return room;
    if (made.status !== 409) return null;
  }
}
