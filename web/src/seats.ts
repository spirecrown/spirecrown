// The seat tokens this browser holds, one a room, so that a reload or a browser restart takes the
// seat back. They are the only thing online play stores, and they are pruned after two days.

const KEY = "spirecrown.seats";

/** A token is kept this long after it was saved, longer than any room lasts. */
export const KEEP_MS = 2 * 24 * 60 * 60 * 1000;

interface Held {
  token: string;
  /** When it was saved, as `Date.now` counts. */
  at: number;
}

function isHeld(value: unknown): value is Held {
  const held = value as Held | null;
  return typeof held?.token === "string" && typeof held.at === "number";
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

/** The token for the room's seat, or null if this browser holds none. */
export function loadToken(storage: Pick<Storage, "getItem">, room: string): string | null {
  return held(storage).get(room)?.token ?? null;
}

/** Keeps the token for the room's seat, and drops every token over two days old. */
export function saveToken(
  storage: Pick<Storage, "getItem" | "setItem">,
  room: string,
  token: string,
  now: number,
): void {
  const kept = [...held(storage)].filter(([, { at }]) => now - at <= KEEP_MS);
  const seats = Object.fromEntries([...kept, [room, { token, at: now }]]);
  try {
    storage.setItem(KEY, JSON.stringify(seats));
  } catch {
    // Storage full or blocked: the seat lasts as long as the page.
  }
}
