// The account for the tests of the pages that sync: a stand-in for `POST /api/sync` that merges
// with the server's own mergeSync, the syncs it was sent, and the teams and settings the tests keep.
import { itemName, mergeSync, teamValue } from "@spirecrown/protocol/sync";
import type { SyncItem, SyncRequest } from "@spirecrown/protocol/sync";
import type { SavedTeam } from "../src/team-store";
import { ok, sent } from "./fetch-helpers";
import type { Reply } from "./fetch-helpers";

export const SYNC = "POST /api/sync";
/** keltz's WebAuthn user handle. */
export const USER = "a2VsdHo";

export const RUSH: SavedTeam = { id: "t1", name: "Rush", code: "1AB" };
export const WALL: SavedTeam = { id: "t2", name: "Wall", code: "1CD" };
export const NEST: SavedTeam = { id: "t3", name: "Nest", code: "1EF" };

export function valueOf(saved: SavedTeam): string {
  return teamValue(saved.name, saved.code);
}

/** A team as the account holds it. */
export function item(saved: SavedTeam, at: number): SyncItem {
  return { kind: "team", key: saved.id, value: valueOf(saved), at };
}

/** A team's deletion as the account holds it. */
export function deletion(saved: SavedTeam, at: number): SyncItem {
  return { ...item(saved, at), value: null };
}

export function setting(key: string, value: string, at: number): SyncItem {
  return { kind: "setting", key, value, at };
}

/** The bodies of the syncs sent so far. */
export function requests(): SyncRequest[] {
  return sent.filter(({ key }) => key === SYNC).map(({ body }) => body as SyncRequest);
}

/** A request's items in one order, whatever order they were sent in. */
export function itemsOf(request: SyncRequest | undefined): SyncItem[] {
  return [...(request?.items ?? [])].sort((a, b) => (itemName(a) < itemName(b) ? -1 : 1));
}

/**
 * The account's answers to syncs, made as the server makes them: it holds these items, merges each
 * request's into them, and answers all it holds at its clock, which runs `ahead` of the browser's,
 * with how many teams it lacked.
 */
export function account(items: SyncItem[] = [], ahead = 0): Reply {
  let held = items;
  return async () => {
    const now = Date.now() + ahead;
    const merged = mergeSync(held, requests().at(-1)?.items ?? [], now);
    held = merged.items;
    return ok({ user: USER, now, items: held, added: merged.added });
  };
}
