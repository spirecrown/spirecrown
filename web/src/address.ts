import { versioned } from "@spirecrown/protocol/version";
import { siteOrigin } from "./site";

/**
 * An address of the game server's API, as a URL to change: on this page's origin, or the site's in
 * the app, and at the protocol's version, which the server checks.
 */
export function apiAddress(path: string): URL {
  return versioned(path, siteOrigin());
}

/**
 * Sets each parameter given a value in this page's address and takes out each one given null,
 * keeping the rest, such as `?speed` and the hash. The history entry is replaced only on a change.
 */
export function setAddress(params: Record<string, string | null>): void {
  const address = new URL(location.href);
  for (const [name, value] of Object.entries(params)) {
    if (value === null) address.searchParams.delete(name);
    else address.searchParams.set(name, value);
  }
  // A parameter with no value is written bare, as `?arenas`, not `?arenas=`.
  address.search = address.searchParams.toString().replace(/=(?=&|$)/g, "");
  if (address.href !== location.href) history.replaceState(null, "", address);
}

/**
 * What an address of the play page names in place of a new game, each as its parameter's value
 * (`?arenas` has ""), or null where it names none.
 */
export interface Visit {
  /** A room to join. */
  room: string | null;
  /** A room whose game to watch. */
  watch: string | null;
  /** The arenas. */
  arenas: string | null;
  /** A lesson. */
  lesson: string | null;
}

/**
 * What the play page's address names, by its query `search`. play.ts routes the visit by it alone,
 * and start.ts offers the lessons only on a visit that opens the new-game dialog, so the two always
 * agree on which visit that is.
 */
export function readVisit(search: string): Visit {
  const query = new URLSearchParams(search);
  return {
    room: query.get("room"),
    watch: query.get("watch"),
    arenas: query.get("arenas"),
    lesson: query.get("lesson"),
  };
}

/** Whether the visit names nothing, and so opens the new-game dialog. */
export function opensNewGame(visit: Visit): boolean {
  return Object.values(visit).every((value) => value === null);
}
