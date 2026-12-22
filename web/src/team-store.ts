// The teams kept on this device. It loads no part of the rules engine, so that every page's sync
// can read and write them.
import { TEAM_NAME_MAX } from "@spirecrown/protocol/sync";

/** A team kept on this device, stored as its share code so that storage and links read alike. */
export interface SavedTeam {
  id: string;
  name: string;
  code: string;
}

/** The `localStorage` key, which other tabs' `storage` events name when they change the teams. */
export const TEAMS_KEY = "spirecrown.teams";

/** The event on `window` after this page changes the saved teams, which the sync listens for. */
export const TEAMS_EVENT = "spirecrown:teams";

/** The longest team name, wherever a name comes from. */
export const NAME_LIMIT = TEAM_NAME_MAX;

/** A name as it is kept: trimmed and no longer than NAME_LIMIT. */
export function cleanName(name: string): string {
  return name.trim().slice(0, NAME_LIMIT).trim();
}

/** A name as it is shown: an empty one reads "Untitled team". */
export function shownName(name: string): string {
  return cleanName(name) || "Untitled team";
}

function isSavedTeam(value: unknown): value is SavedTeam {
  if (typeof value !== "object" || value === null) return false;
  const { id, name, code } = value as Record<string, unknown>;
  return typeof id === "string" && typeof name === "string" && typeof code === "string";
}

/**
 * Every stored entry, readable or not: none when nothing is stored, and null when something is
 * stored that isn't version 1 of the format, which this version must not write over.
 */
function readEntries(storage: Pick<Storage, "getItem">): unknown[] | null {
  try {
    const text = storage.getItem(TEAMS_KEY);
    if (text === null) return [];
    const { version, teams } = (JSON.parse(text) ?? {}) as Record<string, unknown>;
    return version === 1 && Array.isArray(teams) ? teams : null;
  } catch {
    return null;
  }
}

/**
 * The teams stored on this device: none when nothing is stored, and null when what is stored is in
 * a form this version doesn't know.
 */
export function readTeams(storage: Pick<Storage, "getItem">): SavedTeam[] | null {
  const entries = readEntries(storage);
  return entries && entries.filter(isSavedTeam).map(({ id, name, code }) => ({ id, name, code }));
}

/** The teams stored on this device, or none when nothing is stored or it cannot be read. */
export function loadTeams(storage: Pick<Storage, "getItem">): SavedTeam[] {
  return readTeams(storage) ?? [];
}

function writeEntries(storage: Pick<Storage, "setItem">, entries: unknown[]): boolean {
  try {
    storage.setItem(TEAMS_KEY, JSON.stringify({ version: 1, teams: entries }));
    return true;
  } catch {
    return false;
  }
}

/** Stores the teams; false if the browser refused, as when storage is full or turned off. */
export function saveTeams(storage: Pick<Storage, "setItem">, teams: SavedTeam[]): boolean {
  return writeEntries(storage, teams);
}

/**
 * Changes the stored teams as they are now, not as this page last read them, so that a change in
 * another tab is kept. Entries this version can't read are kept as they were. Gives the teams
 * stored, or null if nothing was written: the browser refused, or the stored teams are in a form
 * this version doesn't know.
 */
export function updateTeams(
  storage: Pick<Storage, "getItem" | "setItem">,
  change: (teams: SavedTeam[]) => SavedTeam[],
): SavedTeam[] | null {
  const entries = readEntries(storage);
  if (!entries) return null;
  const teams = change(entries.filter(isSavedTeam));
  const unreadable = entries.filter((entry) => !isSavedTeam(entry));
  return writeEntries(storage, [...teams, ...unreadable]) ? teams : null;
}
