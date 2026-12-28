// What the page and the server share of account sync: the items that follow an account, which of
// two changes to one is the later, the body of a sync and its answer, and the data download. It
// imports only types, so every page can load it (`@spirecrown/protocol/sync`) without zod; the
// body's schema is in accounts.ts.
import type { Side } from "@spirecrown/engine";
import type { GameListing } from "./archive";
import type { DailyTurnTime } from "./messages";
import type { Notice, ReportReason } from "./moderation-views";
import type { Glicko } from "./ratings";

export const SYNC_KINDS = ["team", "setting"] as const;
export type SyncKind = (typeof SYNC_KINDS)[number];

/** One team or setting as of its last change; a null value is a deletion. */
export interface SyncItem {
  kind: SyncKind;
  key: string;
  value: string | null;
  at: number;
}

export interface SyncAnswer {
  user: string;
  /** The server's clock, by which the device corrects its stamps. */
  now: number;
  items: SyncItem[];
  /** How many teams this sync put in the account that it didn't have. */
  added: number;
}

/**
 * The most teams an account, or a device, keeps (a guess: more than any player builds, and a sync
 * body under 30 KiB).
 */
export const TEAMS_MAX = 100;

/**
 * The most deleted teams an account remembers, the newest (a guess: as many teams as it keeps). An
 * older deletion is forgotten early, as the daily sweep forgets one after a year.
 */
export const DELETIONS_MAX = 100;

/** The most settings an account keeps: room for every setting the game will have. */
export const SETTINGS_MAX = 32;

/** The most items one request may carry: every team, its deletion, and the settings. */
export const SYNC_ITEMS = 300;

/** The longest team name, wherever a name comes from. */
export const TEAM_NAME_MAX = 40;

/** A share code: the version and two Crockford base32 characters a unit, at most 49 units. */
const TEAM_CODE = /^[0-9A-HJKMNP-TV-Z]{1,99}$/;

/**
 * A team as an item's value, its fields always in this order, so that equal teams have equal
 * values.
 */
export function teamValue(name: string, code: string): string {
  return JSON.stringify({ name, code });
}

/** The team an item's value holds, or null if it isn't one teamValue made within the rules. */
export function readTeamValue(value: string): { name: string; code: string } | null {
  try {
    const { name, code } = (JSON.parse(value) ?? {}) as Record<string, unknown>;
    if (typeof name !== "string" || typeof code !== "string") return null;
    const fits = name.length <= TEAM_NAME_MAX && TEAM_CODE.test(code);
    return fits && teamValue(name, code) === value ? { name, code } : null;
  } catch {
    return null;
  }
}

/** An item's name, `kind:key`, by which the device's ledger and the account's merge know it. */
export function itemName({ kind, key }: Pick<SyncItem, "kind" | "key">): string {
  return `${kind}:${key}`;
}

/** Compares as SQLite's BINARY collation compares UTF-8 text: by code point. */
export function byCodePoint(a: string, b: string): number {
  const left = [...a];
  const right = [...b];
  for (const [index, char] of left.entries()) {
    const other = right[index];
    if (other === undefined) return 1;
    const difference = (char.codePointAt(0) ?? 0) - (other.codePointAt(0) ?? 0);
    if (difference !== 0) return difference;
  }
  return left.length - right.length;
}

/**
 * Whether `a` is the later change: the later stamp, or at an equal stamp the larger value by code
 * point, a deletion counting as empty. The server's upsert compares the same way.
 */
export function newer(
  a: Pick<SyncItem, "at" | "value">,
  b: Pick<SyncItem, "at" | "value">,
): boolean {
  if (a.at !== b.at) return a.at > b.at;
  return byCodePoint(a.value ?? "", b.value ?? "") > 0;
}

/** A sync's effect on the account's items. */
export interface Merged {
  /** Every item the account has after the sync, deletions included. */
  items: SyncItem[];
  /** The device's items that won, to store: those with real stamps, and a first sync's. */
  stamped: SyncItem[];
  filled: SyncItem[];
  /** The keys of the deleted teams the account forgets, past the DELETIONS_MAX newest. */
  forgotten: string[];
  /** How many teams the account didn't have. */
  added: number;
}

/**
 * Merges a device's items, `sent`, into the account's, `held`, at the server's clock `now`. A stamp
 * past the clock is taken as the clock. A first sync's items, stamped 0, fill only what the account
 * lacks, at the clock; any other wins where it is newer. A deletion of an item the account lacks is
 * dropped, since no other device can hold that item, and only the DELETIONS_MAX newest deleted
 * teams are kept, so that an account's rows have a ceiling.
 */
export function mergeSync(held: SyncItem[], sent: SyncItem[], now: number): Merged {
  const items = new Map(held.map((each) => [itemName(each), each]));
  const stamped: SyncItem[] = [];
  const filled: SyncItem[] = [];
  let added = 0;
  for (const each of sent) {
    const first = each.at === 0;
    const change = { ...each, at: first ? now : Math.min(each.at, now) };
    const kept = items.get(itemName(each));
    if (kept === undefined ? change.value !== null : !first && newer(change, kept)) {
      items.set(itemName(each), change);
      (first ? filled : stamped).push(change);
      if (!kept && change.kind === "team") added += 1;
    }
  }
  const forgotten = [...items.values()]
    .filter(({ kind, value }) => kind === "team" && value === null)
    .sort((a, b) => b.at - a.at)
    .slice(DELETIONS_MAX)
    .map(({ key }) => key);
  for (const key of forgotten) items.delete(itemName({ kind: "team", key }));
  return { items: [...items.values()], stamped, filled, forgotten, added };
}

/**
 * Whether the item keeps a sync's rules: a team key of 1 to 32 base64url characters and a value
 * readTeamValue reads, or a setting key of a lowercase letter and up to 31 letters and a value of
 * 1 to 32 characters; any deletion; and a whole stamp from 0 to 2^53 − 1. A device sends only
 * what fits, so that one odd item can't stop its every sync.
 */
export function fits({ kind, key, value, at }: SyncItem): boolean {
  const keeps =
    kind === "team"
      ? /^[\w-]{1,32}$/.test(key) && (value === null || readTeamValue(value) !== null)
      : /^[a-z][A-Za-z]{0,31}$/.test(key) &&
        (value === null || (value.length >= 1 && value.length <= 32));
  return keeps && Number.isSafeInteger(at) && at >= 0;
}

/**
 * A sync: the WebAuthn user handle of the account the device's ledger belongs to, none on a first
 * sync, and the device's unsent items.
 */
export interface SyncRequest {
  user?: string | undefined;
  items: SyncItem[];
}

/** "Download my data": the account's data, its dates ISO 8601 in UTC. */
export interface AccountData {
  format: "spirecrown-account-data";
  version: 1;
  exportedAt: string;
  about: "https://spirecrown.com/privacy.html";
  account: {
    name: string;
    createdAt: string;
    moderator: boolean;
    closed: boolean;
    mutedUntil: string | null;
    renameDue: boolean;
  };
  passkeys: {
    id: string;
    addedAt: string;
    usedAt: string | null;
    synced: boolean;
    transports: string[];
    /** COSE, in base64url. */
    publicKey: string;
  }[];
  signIns: { startedAt: string; endsAt: string }[];
  recoveryCodesLeft: number;
  teams: { id: string; name: string; code: string; changedAt: string }[];
  settings: Record<string, string>;
  /** Every game the account played, with its page and its record's address, not the record. */
  games: (Pick<GameListing, "id" | "side" | "outcome" | "turns" | "turnTime"> & {
    page: string;
    record: string;
    endedAt: string;
    opponent: GameListing["opponent"]["kind"];
    rules: number;
  })[];
  /**
   * The Glicko-2 rating whole: the number, how sure it is, how much it has varied, and when; and
   * when a moderator last reset it.
   */
  rating: Glicko & { ratedAt: string | null; resetAt: string | null };
  /** Each rated game's change to the rating, its deviation before grown to the game's end. */
  ratingChanges: { game: string; at: string; side: Side; before: Glicko; after: Glicko }[];
  notices: (Omit<Notice, "at" | "endsAt"> & { at: string; endsAt: string | null })[];
  reportsSent: {
    at: string;
    reportedName: string;
    reason: ReportReason;
    note: string;
    /** Null for a report sent from a profile. */
    room: string | null;
    outcome: "acted" | "dismissed" | null;
    resolvedAt: string | null;
  }[];
  /** Each browser that turned on notifications: its push service's address for it. */
  notifications: { endpoint: string; addedAt: string; seenAt: string }[];
  /** Each daily game the account is in, waiting or in play: `since` is when it took its seat. */
  daily: { room: string; turnTime: DailyTurnTime; arena: boolean; since: string }[];
  /** Each finished tournament the account played: its place and points. */
  tournaments: {
    tournament: string;
    name: string;
    endedAt: string;
    rank: number;
    points: number;
  }[];
  /** Each tournament the account created. */
  tournamentsCreated: { tournament: string; startsAt: string }[];
}

/** The data download's file name, `spirecrown-<name>-<YYYY-MM-DD>.json`, by the UTC date. */
export function dataFileName(name: string, at: number): string {
  return `spirecrown-${name}-${new Date(at).toISOString().slice(0, 10)}.json`;
}
