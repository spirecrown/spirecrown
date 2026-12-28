// The seat tokens this browser holds, one a room, so that a reload or a browser restart takes the
// seat back, and whether the opponent's phrases are muted there. They are the only thing online
// play stores, and they are pruned after two days. Making an account sends them once, so that
// the games they hold carry the new name.
import { CLAIM_SEATS, SEAT_KEEP_DAYS } from "@spirecrown/protocol/sign-up";

const KEY = "spirecrown.seats";

/** A token is kept this long after it was saved, longer than any room lasts. */
export const KEEP_MS = SEAT_KEEP_DAYS * 24 * 60 * 60 * 1000;

interface Held {
  /** Absent where a daily seat is held by the account alone, and only the mute is kept. */
  token?: string;
  /** When it was saved, as `Date.now` counts. */
  at: number;
  /** Whether the opponent's phrases are muted in this room; absent until the player mutes. */
  muted?: boolean;
}

function isHeld(value: unknown): value is Held {
  const held = value as Held | null;
  return (
    typeof held?.at === "number" &&
    (held.token === undefined || typeof held.token === "string") &&
    (held.muted === undefined || typeof held.muted === "boolean")
  );
}

/** The rooms' tokens as stored, leaving out anything that can't be read. */
function held(storage: Pick<Storage, "getItem">): Map<string, Held> {
  try {
    const stored: unknown = JSON.parse(storage.getItem(KEY) ?? "{}");
    const entries = typeof stored === "object" && stored !== null ? Object.entries(stored) : [];
    return new Map(entries.filter((entry): entry is [string, Held] => isHeld(entry[1])));
  } catch {
    return new Map();
  }
}

/** Merges the change into the room's entry, and drops every entry over two days old. */
function keep(
  storage: Pick<Storage, "getItem" | "setItem">,
  room: string,
  change: Partial<Held>,
  now: number,
): void {
  const seats = held(storage);
  for (const [each, { at }] of seats) if (now - at > KEEP_MS) seats.delete(each);
  const entry = { at: now, ...seats.get(room), ...change };
  if (isHeld(entry)) seats.set(room, entry);
  try {
    storage.setItem(KEY, JSON.stringify(Object.fromEntries(seats)));
  } catch {
    // Storage full or blocked: the seat lasts as long as the page.
  }
}

/** The tokens as stored, newest first, at most CLAIM_SEATS: what a sign-up claims. */
export function heldSeats(storage: Pick<Storage, "getItem">): { room: string; token: string }[] {
  return [...held(storage)]
    .flatMap(([room, { token, at }]) => (token === undefined ? [] : [{ room, token, at }]))
    .sort((a, b) => b.at - a.at)
    .slice(0, CLAIM_SEATS)
    .map(({ room, token }) => ({ room, token }));
}

/** The token for the room's seat, or null if this browser holds none. */
export function loadToken(storage: Pick<Storage, "getItem">, room: string): string | null {
  return held(storage).get(room)?.token ?? null;
}

/** Keeps the token for the room's seat, and its mute, and drops every token over two days old. */
export function saveToken(
  storage: Pick<Storage, "getItem" | "setItem">,
  room: string,
  token: string,
  now: number,
): void {
  keep(storage, room, { token, at: now }, now);
}

/** Whether the opponent's phrases are muted in this room. */
export function loadMuted(storage: Pick<Storage, "getItem">, room: string): boolean {
  return held(storage).get(room)?.muted ?? false;
}

/** Keeps whether the opponent's phrases are muted in this room, beside its seat token if any. */
export function saveMuted(
  storage: Pick<Storage, "getItem" | "setItem">,
  room: string,
  muted: boolean,
  now: number,
): void {
  keep(storage, room, { muted }, now);
}
