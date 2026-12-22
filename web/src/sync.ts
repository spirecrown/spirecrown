// Keeps the device's teams and settings and the account's in step while the player is signed in.
// The ledger remembers each item as the account last had it, so a change is found by comparing,
// whatever wrote it, and only changes are sent.
import {
  fits,
  itemName,
  newer,
  readTeamValue,
  SYNC_KINDS,
  TEAMS_MAX,
  teamValue,
} from "@spirecrown/protocol/sync";
import type { SyncAnswer, SyncItem, SyncKind } from "@spirecrown/protocol/sync";
import { ACCOUNT_KEY, rememberName, signedInName } from "./account-link";
import { api } from "./api";
import type { Problem, Result } from "./api";
import { ensureLatest } from "./offline";
import { SETTINGS_EVENT, SETTINGS_KEY, storedSettings, storeSettings } from "./settings";
import { siteStorage } from "./storage";
import type { SiteStore, Store } from "./storage";
import { readTeams, TEAMS_EVENT, TEAMS_KEY, updateTeams } from "./team-store";

export const LEDGER_KEY = "spirecrown.sync";

/** A sync waits this long after the last change, so a burst of edits is one request (a guess). */
export const SYNC_WAIT_MS = 2000;

/** After `rate`, the next try waits out SYNC_LIMIT's minute. */
const RATE_WAIT_MS = 60_000;

/**
 * The account page waits this long for a sync at sign-in and sign-out, then goes on without it, so
 * that a stalled request can't hold its buttons (a guess).
 */
export const PAGE_WAIT_MS = 5000;

/** The Web Lock that keeps the tabs' syncs to one at a time. */
const LOCK = "spirecrown-sync";

/** An item as the account last had it, or a change to it that hasn't reached the account. */
export interface Entry {
  value: string | null;
  at: number;
  sent: boolean;
}

export interface Ledger {
  version: 1;
  /** The account's WebAuthn user handle; null before the first sync. */
  user: string | null;
  /** How far the server's clock runs ahead of the device's, as the last sync measured it. */
  offset: number;
  /** Each item by `kind:key`. */
  items: Record<string, Entry>;
}

export interface SyncStatus {
  unsent: number;
  problem: Problem | null;
  /** With `teams-full`: how many teams past the account's ceiling. */
  over?: number;
  /** How many of the device's teams the last sync put in the account. */
  added?: number;
}

export interface Sync {
  /** Syncs now, and after each change, when the page is hidden or shown, and when back online. */
  start(): void;
  /**
   * Syncs after a sign-in: a first sync unless the ledger is this account's. Null if it didn't run,
   * or didn't end within PAGE_WAIT_MS.
   */
  signedIn(user: string): Promise<SyncStatus | null>;
  /** Syncs one last time before a sign-out, waiting for it at most PAGE_WAIT_MS. */
  signingOut(): Promise<void>;
  /**
   * After a sign-out: with `remove`, drops the ledger and takes off the device what the account
   * has. Gives how many changes didn't reach the account.
   */
  signedOut(remove: boolean): number;
  /** Drops the ledger, as after the account is deleted. */
  forget(): void;
  /** Syncs now, if signed in: the status it ended with, or null if it didn't run. */
  run(): Promise<SyncStatus | null>;
  readonly status: SyncStatus;
  onStatus(listener: (status: SyncStatus) => void): void;
}

/** One kind of item: the storage it is kept in, read as a map from key to value, and written. */
interface Kind {
  kind: SyncKind;
  key: string;
  /** Null when the store is in a form this version doesn't know: then the kind is left alone. */
  read(storage: Store): Map<string, string> | null;
  write(storage: Store, changes: Map<string, string | null>): boolean;
}

/** The teams in a team item's value, or none for a deletion or a value that doesn't read. */
function teamsOf(id: string, value: string | null) {
  const team = value === null ? null : readTeamValue(value);
  return team ? [{ id, ...team }] : [];
}

const KINDS: Kind[] = [
  {
    kind: "team",
    key: TEAMS_KEY,
    read: (storage) => {
      const teams = readTeams(storage);
      return teams && new Map(teams.map(({ id, name, code }) => [id, teamValue(name, code)]));
    },
    // Changed teams stay in place, new ones go at the end, and unreadable entries are kept.
    write: (storage, changes) =>
      updateTeams(storage, (teams) => [
        ...teams.flatMap((team) =>
          changes.has(team.id) ? teamsOf(team.id, changes.get(team.id) ?? null) : [team],
        ),
        ...[...changes]
          .filter(([id]) => !teams.some((team) => team.id === id))
          .flatMap(([id, value]) => teamsOf(id, value)),
      ]) !== null,
  },
  {
    kind: "setting",
    key: SETTINGS_KEY,
    read: (storage) => {
      const settings = storedSettings(storage);
      return (
        settings &&
        new Map(
          Object.entries(settings).filter(
            (field): field is [string, string] => typeof field[1] === "string",
          ),
        )
      );
    },
    // The other fields are kept as they are.
    write: (storage, changes) => {
      const settings = storedSettings(storage);
      if (!settings) return false;
      const next = Object.entries({ ...settings, ...Object.fromEntries(changes) }).filter(
        ([key, value]) => value !== null || !changes.has(key),
      );
      return storeSettings(storage, Object.fromEntries(next));
    },
  },
];

/** The kind and key a `kind:key` name stands for. */
function split(name: string): Pick<SyncItem, "kind" | "key"> {
  const colon = name.indexOf(":");
  return { kind: name.slice(0, colon) as SyncKind, key: name.slice(colon + 1) };
}

/**
 * Whether the name's kind is one this version knows. An item of a kind a later version adds is
 * carried in the ledger as it is, never taken for a change here.
 */
function known(name: string): boolean {
  return SYNC_KINDS.some((kind) => name.startsWith(`${kind}:`));
}

/** Whether this version can keep the item on the device: a kind it knows, in a form it reads. */
function holds(item: SyncItem): boolean {
  return known(itemName(item)) && fits(item);
}

function itemOf(name: string, { value, at }: Entry): SyncItem {
  return { ...split(name), value, at };
}

function emptyLedger(): Ledger {
  return { version: 1, user: null, offset: 0, items: {} };
}

function unsentOf(ledger: Ledger): SyncItem[] {
  return Object.entries(ledger.items).flatMap(([name, entry]) =>
    entry.sent ? [] : [itemOf(name, entry)],
  );
}

/**
 * The ledger with a new entry, unsent, for each item that is new, changed, or gone from the device,
 * stamped past the version it replaces; on a first sync, stamped 0, so that the account keeps
 * what it has.
 */
export function record(
  ledger: Ledger,
  local: Map<string, string>,
  stamp: (previous: number) => number,
): Ledger {
  const items = { ...ledger.items };
  for (const name of new Set([...Object.keys(items).filter(known), ...local.keys()])) {
    const value = local.get(name) ?? null;
    const entry = items[name];
    if ((entry?.value ?? null) !== value) {
      const at = ledger.user === null ? 0 : stamp(entry?.at ?? 0);
      items[name] = { value, at, sent: false };
    }
  }
  return { ...ledger, items };
}

/**
 * The ledger after the account's answer, and what to write to the device. Each of the account's
 * items is taken, marked sent, unless an unsent change here differs and is newer; it is written to
 * the device when it differs. An item this version can't keep leaves its entry as it was. An item
 * the account no longer has is removed if it was sent; an unsent change stays, and an unsent
 * deletion is done.
 */
export function merge(
  ledger: Ledger,
  answer: SyncAnswer,
): { ledger: Ledger; writes: Map<string, string | null> } {
  const items: Record<string, Entry> = {};
  const writes = new Map<string, string | null>();
  for (const item of answer.items) {
    const name = itemName(item);
    const entry = ledger.items[name];
    const mine = entry && !entry.sent && entry.value !== item.value && newer(entry, item);
    if (entry && (mine || !holds(item))) {
      items[name] = entry;
    } else if (holds(item)) {
      items[name] = { value: item.value, at: item.at, sent: true };
      if ((entry?.value ?? null) !== item.value) writes.set(name, item.value);
    }
  }
  const gone = Object.entries(ledger.items).filter(([name]) => !(name in items));
  for (const [name, entry] of gone) {
    if (!known(name) || (!entry.sent && entry.value !== null)) items[name] = entry;
    else if (entry.sent && entry.value !== null) writes.set(name, null);
  }
  return { ledger: { ...ledger, user: answer.user, items }, writes };
}

/** "2 changes on this browser haven't", or "1 change … hasn't". */
function waiting(unsent: number): string {
  return unsent === 1
    ? "1 change on this browser hasn't reached your account yet. It'll sync"
    : `${unsent} changes on this browser haven't reached your account yet. They'll sync`;
}

/** The account page's Teams and settings line. */
export function syncWords({ unsent, problem, over = 0 }: SyncStatus): string {
  if (problem === "teams-full") {
    return `Your account can keep ${TEAMS_MAX} teams, and with this browser's there would be ${TEAMS_MAX + over}. Delete ${over} on the Teams page so this browser can sync.`;
  }
  if (problem === "closed") {
    return "Your account is closed, so your teams and settings no longer sync. They stay on this browser.";
  }
  if (unsent === 0) return "Everything on this browser is in your account.";
  const when =
    problem === "rate"
      ? "in a minute"
      : problem === "outdated"
        ? "once Spirecrown is updated"
        : "when Spirecrown can be reached";
  return `${waiting(unsent)} ${when}.`;
}

/**
 * The sync of the page in `win`, on `storage`, sending through `send`. When the server refuses the
 * page as out of date, `latest` fetches the new version, which the page then offers.
 */
export function createSync({
  win,
  storage,
  send,
  latest = ensureLatest,
}: {
  win: Window;
  storage: SiteStore;
  send: typeof api;
  latest?: () => Promise<unknown>;
}): Sync {
  const doc = win.document;
  const listeners: ((status: SyncStatus) => void)[] = [];
  let status: SyncStatus = { unsent: 0, problem: null };
  let started = false;
  let resting = false;
  /** The sync is writing to the device: what it writes is the account's, not a change. */
  let writing = false;
  let pending: ReturnType<typeof setTimeout> | undefined;

  const signedIn = () => signedInName(storage) !== null;

  function load(): Ledger {
    try {
      const stored = JSON.parse(storage.getItem(LEDGER_KEY) ?? "null") as Ledger | null;
      return stored?.version === 1 ? stored : emptyLedger();
    } catch {
      return emptyLedger();
    }
  }

  function keep(ledger: Ledger): void {
    try {
      storage.setItem(LEDGER_KEY, JSON.stringify(ledger));
    } catch {
      // Storage full or blocked: the next sync finds the same changes again.
    }
  }

  /** Raises the `storage` event another tab's write to `key` raises, for this page's listeners. */
  function told(key: string): void {
    const view = win as typeof window;
    const storageArea = storage instanceof view.Storage ? storage : null;
    win.dispatchEvent(new view.StorageEvent("storage", { key, storageArea }));
  }

  /**
   * The device's items by `kind:key`. A value that breaks a sync's rules, and every value of a kind
   * whose store can't be read, is taken as the ledger has it, so that it is neither changed nor
   * sent.
   */
  function local(ledger: Ledger): Map<string, string> {
    const items = new Map<string, string>();
    for (const { kind, read } of KINDS) {
      const stored = read(storage);
      if (stored) {
        for (const [key, value] of stored) {
          const name = itemName({ kind, key });
          const kept = fits({ kind, key, value, at: 0 }) ? value : ledger.items[name]?.value;
          if (typeof kept === "string") items.set(name, kept);
        }
      } else {
        for (const [name, entry] of Object.entries(ledger.items)) {
          if (name.startsWith(`${kind}:`) && entry.value !== null) items.set(name, entry.value);
        }
      }
    }
    return items;
  }

  /**
   * Records the device's changes in the ledger, and gives it. After an answer, `seen`, they were
   * made while the request was out: they are the account's, stamped past every item it answered.
   */
  function note(seen?: SyncAnswer): Ledger {
    const ledger = load();
    const after = seen ? seen.now + 1 : 0;
    const stamp = (previous: number) => Math.max(Date.now() + ledger.offset, previous + 1, after);
    const noted = record({ ...ledger, user: seen?.user ?? ledger.user }, local(ledger), stamp);
    keep(noted);
    return noted;
  }

  /**
   * Writes each kind's changes to the device, tells the page which stores changed, and gives the
   * names of the items it couldn't write.
   */
  function apply(writes: Map<string, string | null>): Set<string> {
    return new Set(
      KINDS.flatMap(({ kind, key, write }) => {
        const names = [...writes.keys()].filter((name) => split(name).kind === kind);
        if (names.length === 0) return [];
        const changes = new Map(names.map((name) => [split(name).key, writes.get(name) ?? null]));
        if (!write(storage, changes)) return names;
        writing = true;
        try {
          told(key);
        } finally {
          writing = false;
        }
        return [];
      }),
    );
  }

  function update(next: SyncStatus): SyncStatus {
    status = next;
    for (const listener of listeners) listener(status);
    return status;
  }

  function refused(
    { problem, over }: Extract<Result<SyncAnswer>, { ok: false }>,
    ledger: Ledger,
  ): SyncStatus {
    if (problem === "signed-out") {
      rememberName(storage, null);
      told(ACCOUNT_KEY);
    }
    if (problem === "outdated") void latest();
    if (problem === "rate") {
      resting = true;
      setTimeout(() => {
        resting = false;
        void run();
      }, RATE_WAIT_MS);
    }
    const unsent = unsentOf(ledger).length;
    return update({ unsent, problem, ...(over !== undefined && { over }) });
  }

  /** One sync: the unsent items out, every item back. Another account's ledger is dropped once. */
  async function once(keepalive: boolean, again = true): Promise<SyncStatus> {
    const ledger = note();
    const body = { ...(ledger.user !== null && { user: ledger.user }), items: unsentOf(ledger) };
    const answered = await send<SyncAnswer>("/api/sync", { body, keepalive });
    // Signed out meanwhile: the answer is the account's, no longer this browser's.
    if (!signedIn()) return status;
    if (!answered.ok && answered.problem === "other-account" && again) {
      keep(emptyLedger());
      return once(keepalive, false);
    }
    if (!answered.ok) return refused(answered, ledger);
    const { data } = answered;
    const noted = note(data);
    const merged = merge(noted, data);
    // An item that couldn't be written keeps its entry as it was, so that its absence here isn't
    // taken for a deletion.
    const unwritten = apply(merged.writes);
    const items = Object.fromEntries([
      ...Object.entries(merged.ledger.items).filter(([name]) => !unwritten.has(name)),
      ...Object.entries(noted.items).filter(([name]) => unwritten.has(name)),
    ]);
    const synced = { ...merged.ledger, items, offset: data.now - Date.now() };
    keep(synced);
    return update({ unsent: unsentOf(synced).length, problem: null, added: data.added });
  }

  /**
   * Syncs while signed in, one tab at a time where the browser has Web Locks. A page that is
   * closing may never be granted the lock, so its keepalive sync goes without it; a race with
   * another tab's sync is repaired by the next, each step being a merge per item.
   */
  function run(keepalive = false): Promise<SyncStatus | null> {
    clearTimeout(pending);
    if (!signedIn() || resting) return Promise.resolve(null);
    const { locks } = win.navigator as { locks?: LockManager };
    return locks && !keepalive ? locks.request(LOCK, () => once(keepalive)) : once(keepalive);
  }

  /** The sync's status, or null once PAGE_WAIT_MS has passed, while it goes on. */
  function within(syncing: Promise<SyncStatus | null>): Promise<SyncStatus | null> {
    const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), PAGE_WAIT_MS));
    return Promise.race([syncing, late]);
  }

  function forget(): void {
    clearTimeout(pending);
    try {
      storage.removeItem(LEDGER_KEY);
    } catch {
      // Storage blocked: nothing was kept.
    }
  }

  /** After a write: the change is found and stamped now, and sent once the writes pause. */
  function changed(): void {
    if (writing || !signedIn()) return;
    note();
    clearTimeout(pending);
    pending = setTimeout(() => void run(), SYNC_WAIT_MS);
  }

  function wire(): void {
    win.addEventListener(TEAMS_EVENT, changed);
    win.addEventListener(SETTINGS_EVENT, changed);
    win.addEventListener("online", () => void run());
    doc.addEventListener("visibilitychange", () => {
      if (doc.visibilityState !== "hidden") void run();
      else if (signedIn() && unsentOf(note()).length > 0) void run(true);
    });
  }

  return {
    start() {
      if (!started) wire();
      started = true;
      void run();
    },
    signedIn(user) {
      if (load().user !== user) keep(emptyLedger());
      return within(run());
    },
    async signingOut() {
      await within(run());
    },
    signedOut(remove) {
      const ledger = load();
      const unsent = unsentOf(ledger).length;
      if (!remove) return unsent;
      // What the account has, and the device has as the account has it; a change that didn't
      // reach the account stays. The ledger goes first, so that no sync reads the removal as
      // deletions.
      const device = local(ledger);
      const removed = new Map(
        Object.entries(ledger.items).flatMap(([name, { value, sent }]) =>
          sent && value !== null && device.get(name) === value ? [[name, null] as const] : [],
        ),
      );
      forget();
      apply(removed);
      return unsent;
    },
    forget,
    run: () => run(),
    get status() {
      return status;
    },
    onStatus(listener) {
      listeners.push(listener);
    },
  };
}

let page: Sync | undefined;

/** The page's one sync, on its window and its storage. */
export function pageSync(): Sync {
  page ??= createSync({ win: window, storage: siteStorage(), send: api });
  return page;
}
