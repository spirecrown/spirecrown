// What the scripts that run against `wrangler dev` (two-players.ts, two-strangers.ts) share: the
// server's address and the page's origin, and sockets that print every message they get and how
// they closed.
import { createRoom, toRoom, visitLobby } from "../scripts/players.ts";

/** The server, by default where `wrangler dev` runs it; SERVER names another. */
const BASE = new URL(process.env.SERVER ?? "http://localhost:8787");
const HEADERS = { Origin: "http://localhost:5173" };

/** A new room with standard turns, printed with its id. */
export async function newRoom(): Promise<string> {
  const room = await createRoom(BASE, HEADERS);
  console.log(`POST /api/rooms -> 201 ${room}`);
  return room;
}

export const room = (name: string, id: string) => toRoom(BASE, id, name, HEADERS, console.log);

export const lobby = (name: string) => visitLobby(BASE, name, HEADERS, console.log);
