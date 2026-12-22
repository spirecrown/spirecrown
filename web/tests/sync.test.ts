// @vitest-environment jsdom
//
// The sync between a browser's teams and settings and the account's. The ledger's two steps are
// pure and tested as such; the rest runs a sync on this window and its localStorage, against a
// stand-in server that answers `POST /api/sync` from a queue and records every request. The clock
// is the test's. Each test names the test of the account-sync plan it is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";
import type { SyncAnswer, SyncItem } from "@spirecrown/protocol/sync";
import { ACCOUNT_KEY, rememberName } from "../src/account-link";
import { api } from "../src/api";
import { createSettings, SETTINGS_KEY } from "../src/settings";
import {
  createSync,
  LEDGER_KEY,
  merge,
  PAGE_WAIT_MS,
  record,
  SYNC_WAIT_MS,
  syncWords,
} from "../src/sync";
import type { SiteStore } from "../src/storage";
import type { Entry, Ledger, SyncStatus } from "../src/sync";
import { loadTeams, saveTeams, TEAMS_EVENT, TEAMS_KEY } from "../src/team-store";
import type { SavedTeam } from "../src/team-store";
import { answer, refused, sent, standInServer, waiting } from "./fetch-helpers";
import type { Reply } from "./fetch-helpers";
import {
  account,
  deletion,
  item,
  itemsOf,
  NEST,
  requests,
  RUSH,
  setting,
  SYNC,
  USER,
  valueOf,
  WALL,
} from "./sync-helpers";

/** Another account's WebAuthn user handle. */
const SOMEONE = "c29tZW9uZQ";
const NOW = Date.UTC(2026, 11, 10, 12);
const HOUR = 60 * 60 * 1000;

function renamed(saved: SavedTeam, name: string): SavedTeam {
  return { ...saved, name };
}

/** A ledger entry: the account has it unless told otherwise. */
function entry(value: string | null, at: number, sent = true): Entry {
  return { value, at, sent };
}

function ledger(items: Ledger["items"] = {}, user: string | null = USER): Ledger {
  return { version: 1, user, offset: 0, items };
}

/** The device's clock at `now`: a stamp is at least 1 past the one it replaces. */
function clockAt(now: number): (previous: number) => number {
  return (previous) => Math.max(now, previous + 1);
}

function answered(items: SyncItem[]): SyncAnswer {
  return { user: USER, now: NOW, items, added: 0 };
}

interface Kept {
  teams?: SavedTeam[];
  settings?: Record<string, unknown>;
  ledger?: Ledger;
  signedIn?: boolean;
}

/** The sync of a browser that keeps these, signed in as keltz unless told otherwise. */
function browser({ teams, settings, ledger: kept, signedIn = true }: Kept = {}) {
  if (signedIn) rememberName(localStorage, "keltz");
  if (teams) saveTeams(localStorage, teams);
  if (settings) localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  if (kept) localStorage.setItem(LEDGER_KEY, JSON.stringify(kept));
  return createSync({ win: window, storage: localStorage, send: api });
}

function storedLedger(): Ledger | null {
  const text = localStorage.getItem(LEDGER_KEY);
  return text === null ? null : (JSON.parse(text) as Ledger);
}

function storedJson(key: string): unknown {
  return JSON.parse(localStorage.getItem(key) ?? "null");
}

/** Lets the requests under way be answered, and what their answers start. */
function settled(): Promise<unknown> {
  return vi.advanceTimersByTimeAsync(0);
}

/** A change to the saved teams as the team page makes one: the write, then its event. */
function save(teams: SavedTeam[]): void {
  saveTeams(localStorage, teams);
  window.dispatchEvent(new Event(TEAMS_EVENT));
}

/** Hides the page, as switching to another tab does. */
function hide(): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
  document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
}

/** The keys of the `storage` events the window hears from here on. */
function storageKeys(): (string | null)[] {
  const keys: (string | null)[] = [];
  window.addEventListener("storage", (event) => keys.push(event.key));
  return keys;
}

standInServer();

// Every sync here is on the one window, so after each test the listeners it added come off, and
// it hears nothing of the next test.
const targets: EventTarget[] = [window, document];
let listening: MockInstance<EventTarget["addEventListener"]>[] = [];

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  listening = targets.map((target) => vi.spyOn(target, "addEventListener"));
});

afterEach(() => {
  for (const [index, spy] of listening.entries()) {
    for (const added of spy.mock.calls) targets[index]?.removeEventListener(...added);
    spy.mockRestore();
  }
  Reflect.deleteProperty(document, "visibilityState");
  Reflect.deleteProperty(document, "hidden");
  Reflect.deleteProperty(navigator, "locks");
  vi.useRealTimers();
});

describe("sync: the ledger", () => {
  // Plan, test 25: an item that differs, appears, or disappears is a change, stamped when it is
  // found, at least 1 past the stamp of the version it replaces.
  it("record: a new, changed, or removed item is stamped past the last and unsent", () => {
    const before = ledger({
      "team:t1": entry(valueOf(RUSH), 100),
      "team:t2": entry(valueOf(WALL), 100),
    });
    const changed = valueOf(renamed(RUSH, "Rush 2"));
    const local = new Map([
      ["team:t1", changed],
      ["team:t3", valueOf(NEST)],
    ]);
    const after = record(before, local, clockAt(50));
    expect(after.items).toEqual({
      "team:t1": entry(changed, 101, false),
      "team:t2": entry(null, 101, false),
      "team:t3": entry(valueOf(NEST), 50, false),
    });
    expect(after.user).toBe(USER);
    // The ledger given is left as it was.
    expect(before.items["team:t1"]).toEqual(entry(valueOf(RUSH), 100));
  });

  // Plan, test 26: on a first sync the device's items are stamped 0.
  it("record: a first sync stamps the device's items 0", () => {
    const local = new Map([
      ["team:t1", valueOf(RUSH)],
      ["setting:scheme", "dark"],
    ]);
    expect(record(ledger({}, null), local, clockAt(50)).items).toEqual({
      "team:t1": entry(valueOf(RUSH), 0, false),
      "setting:scheme": entry("dark", 0, false),
    });
  });

  // Plan, test 27: only changes get a new entry; a team already deleted isn't deleted again.
  it("record: an unchanged item keeps its entry", () => {
    const items = {
      "team:t1": entry(valueOf(RUSH), 100),
      "team:t2": entry(null, 90),
      "setting:scheme": entry("dark", 70, false),
    };
    const local = new Map([
      ["team:t1", valueOf(RUSH)],
      ["setting:scheme", "dark"],
    ]);
    expect(record(ledger(items), local, clockAt(50)).items).toEqual(items);
  });

  // Plan, test 28: for each server item, unless an unsent local entry is newer, the server's is
  // taken, marked sent, and written to the device when it differs.
  it("merge: the server's newer item is written to the device and marked sent", () => {
    const before = ledger({
      "team:t1": entry(valueOf(RUSH), 100),
      "team:t2": entry(valueOf(WALL), 100, false),
      "team:t3": entry(valueOf(NEST), 100),
      "setting:scheme": entry("dark", 100, false),
    });
    const elsewhere = renamed(RUSH, "Rush 2");
    const { ledger: after, writes } = merge(
      before,
      answered([
        item(elsewhere, 200),
        item(WALL, 100),
        deletion(NEST, 300),
        setting("scheme", "light", 150),
      ]),
    );
    expect(after.items).toEqual({
      "team:t1": entry(valueOf(elsewhere), 200),
      "team:t2": entry(valueOf(WALL), 100),
      "team:t3": entry(null, 300),
      "setting:scheme": entry("light", 150),
    });
    // The team the account took as this device has it isn't written again.
    expect(Object.fromEntries(writes)).toEqual({
      "team:t1": valueOf(elsewhere),
      "team:t3": null,
      "setting:scheme": "light",
    });
  });

  // Plan, test 29: an unsent local entry that is newer stays.
  it("merge: an unsent change newer than the server's stays unsent", () => {
    const mine = entry(valueOf(renamed(RUSH, "Rush, mine")), 300, false);
    const { ledger: after, writes } = merge(
      ledger({ "team:t1": mine }),
      answered([item(RUSH, 200)]),
    );
    expect(after.items).toEqual({ "team:t1": mine });
    expect(writes.size).toBe(0);
  });

  // Plan, test 30: a sent entry the server no longer has is removed from the ledger and from the
  // device; an unsent one stays.
  it("merge: a sent item the server no longer has is removed from the device, and an unsent one stays", () => {
    const unsent = entry(valueOf(WALL), 100, false);
    const before = ledger({ "team:t1": entry(valueOf(RUSH), 100), "team:t2": unsent });
    const { ledger: after, writes } = merge(before, answered([]));
    expect(after.items).toEqual({ "team:t2": unsent });
    expect(Object.fromEntries(writes)).toEqual({ "team:t1": null });
  });

  // The server takes a stamp past its clock as its clock, so the account answers the change at an
  // earlier stamp; the same value is the change, sent, so it isn't sent again at every sync. A
  // deletion of a team the account lacks is done, the account lacking it either way.
  it("merge: a change the account took at its own clock is sent, and so is a deletion it lacks", () => {
    const mine = valueOf(renamed(RUSH, "Rush 2"));
    const { ledger: after, writes } = merge(
      ledger({ "team:t1": entry(mine, 300, false), "team:t2": entry(null, 300, false) }),
      answered([item(renamed(RUSH, "Rush 2"), 200)]),
    );
    expect(after.items).toEqual({ "team:t1": entry(mine, 200) });
    expect(writes.size).toBe(0);
  });

  // An item of a kind a later version adds, or in a form this version can't read, is carried in
  // the ledger as it is: never written here, never taken for a change, never sent as a deletion.
  it("merge and record: what this version can't keep is carried, never deleted", () => {
    const lesson = (key: string) => ({ ...setting(key, "half", 200), kind: "lesson" }) as never;
    const later = { ...item(WALL, 200), value: '{"name":"Wall","code":"1CD","v":2}' };
    const before = ledger({
      "lesson:first": entry("done", 100),
      "lesson:second": entry("done", 100),
      "team:t2": entry(valueOf(WALL), 100),
    });
    const { ledger: after, writes } = merge(
      before,
      answered([lesson("first"), lesson("third"), later]),
    );
    expect(after.items).toEqual(before.items);
    expect(writes.size).toBe(0);
    const device = new Map([["team:t2", valueOf(WALL)]]);
    expect(record(after, device, clockAt(500)).items).toEqual(before.items);
  });
});

describe("sync: the kinds", () => {
  // Plan, test 31: the team kind writes through updateTeams: changed teams in place, new ones at
  // the end, deletions removed, unreadable entries kept.
  it("team kind: writes keep the device's order, put new teams last, and keep unreadable entries", async () => {
    const odd = { id: 7, name: "From a later version", code: ["1", "2"] };
    const kept = JSON.stringify({ version: 1, teams: [RUSH, WALL, odd, NEST] });
    localStorage.setItem(TEAMS_KEY, kept);
    const elsewhere = renamed(RUSH, "Rush 2");
    const made: SavedTeam = { id: "t4", name: "Made elsewhere", code: "1GH" };
    answer(
      SYNC,
      account([item(elsewhere, 200), deletion(WALL, 200), item(NEST, 150), item(made, 150)]),
    );
    await browser().run();
    await settled();
    expect(storedJson(TEAMS_KEY)).toEqual({ version: 1, teams: [elsewhere, NEST, made, odd] });
  });

  // Plan, test 32: `read` gives null when the store is in a form this version doesn't know, and
  // then that kind is left alone.
  it("team kind: a store this version can't read is left alone", async () => {
    const later = JSON.stringify({ version: 2, teams: [{ id: "a" }] });
    localStorage.setItem(TEAMS_KEY, later);
    answer(SYNC, account([item(RUSH, 100), setting("scheme", "light", 100)]));
    const sync = browser({ settings: { scheme: "dark" } });
    const heard = storageKeys();
    await sync.run();
    await settled();
    expect(requests()).toEqual([{ items: [setting("scheme", "dark", 0)] }]);
    expect(localStorage.getItem(TEAMS_KEY)).toBe(later);
    expect(heard).not.toContain(TEAMS_KEY);
    expect(storedJson(SETTINGS_KEY)).toEqual({ scheme: "light" });
  });

  // Plan, test 33: the setting kind takes the string fields of the stored object, sets or deletes
  // fields on it, and keeps the others.
  it("setting kind: writes change only their fields", async () => {
    answer(SYNC, account([setting("scheme", "light", 200), setting("size", "fit", 100)]));
    await browser({ settings: { scheme: "dark", size: "fit", extra: 1 } }).run();
    await settled();
    expect(itemsOf(requests()[0])).toEqual([
      setting("scheme", "dark", 0),
      setting("size", "fit", 0),
    ]);
    expect(storedJson(SETTINGS_KEY)).toEqual({ scheme: "light", size: "fit", extra: 1 });
  });
});

describe("sync: when it runs", () => {
  // Plan, test 34: it syncs only while a name is signed in on the device.
  it("a guest's page sends nothing", async () => {
    const sync = browser({ signedIn: false, teams: [RUSH] });
    sync.start();
    save([RUSH, WALL]);
    await vi.advanceTimersByTimeAsync(2 * SYNC_WAIT_MS);
    await sync.run();
    await settled();
    expect(sent).toEqual([]);
  });

  // Plan, test 35: a sync runs when a page opens while signed in, and SYNC_WAIT_MS after the last
  // change, sending only the device's unsent items.
  it("a change is sent once, 2 seconds after the last", async () => {
    expect(SYNC_WAIT_MS).toBe(2000);
    answer(SYNC, account([item(RUSH, 100), item(WALL, 100)]));
    const sync = browser({
      teams: [RUSH, WALL],
      ledger: ledger({
        "team:t1": entry(valueOf(RUSH), 100),
        "team:t2": entry(valueOf(WALL), 100),
      }),
    });
    sync.start();
    await settled();
    expect(requests()).toEqual([{ user: USER, items: [] }]);

    const last = renamed(RUSH, "Rush 3");
    for (const teams of [
      [renamed(RUSH, "Rush 2"), WALL],
      [last, WALL],
      [last, WALL, NEST],
    ]) {
      save(teams);
      await vi.advanceTimersByTimeAsync(500);
    }
    // The third change was 500 ms ago.
    await vi.advanceTimersByTimeAsync(SYNC_WAIT_MS - 500 - 1);
    expect(requests()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests()).toHaveLength(2);

    const [, change] = requests();
    expect(change?.user).toBe(USER);
    expect(itemsOf(change)).toEqual([
      { ...item(last, 0), at: expect.any(Number) },
      { ...item(NEST, 0), at: expect.any(Number) },
    ]);
    for (const { at } of itemsOf(change)) {
      expect(at).toBeGreaterThanOrEqual(NOW);
      expect(at).toBeLessThanOrEqual(Date.now());
    }
    await vi.advanceTimersByTimeAsync(2 * SYNC_WAIT_MS);
    expect(requests()).toHaveLength(2);
  });

  // Plan, test 36: a sync runs at once when the page is hidden with changes unsent, with
  // `keepalive`, which api passes to fetch, so that it outlives the page.
  it("hiding the page sends unsent changes at once, with keepalive", async () => {
    answer(SYNC, account([item(RUSH, 100)]));
    const sync = browser({
      teams: [RUSH],
      ledger: ledger({ "team:t1": entry(valueOf(RUSH), 100) }),
    });
    sync.start();
    await settled();
    const changed = renamed(RUSH, "Rush 2");
    save([changed]);
    await settled();
    expect(sent).toHaveLength(1);

    hide();
    await settled();
    expect(sent).toHaveLength(2);
    expect(sent[0]).not.toHaveProperty("keepalive");
    expect(sent[1]).toEqual({
      key: SYNC,
      keepalive: true,
      body: { user: USER, items: [{ ...item(changed, 0), at: expect.any(Number) }] },
    });
  });

  // A page that is closing may never be granted the Web Lock, so its keepalive sync doesn't wait
  // for it.
  it("hiding the page sends without waiting for the lock", async () => {
    answer(SYNC, account([item(RUSH, 100)]));
    const request = vi.fn(() => new Promise(() => undefined));
    Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
    const changed = renamed(RUSH, "Rush 2");
    const sync = browser({
      teams: [changed],
      ledger: ledger({ "team:t1": entry(valueOf(RUSH), 100) }),
    });
    sync.start();
    hide();
    await settled();
    expect(request).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([
      {
        key: SYNC,
        keepalive: true,
        body: { user: USER, items: [{ ...item(changed, 0), at: expect.any(Number) }] },
      },
    ]);
  });

  // Plan, test 37: what a sync writes to the device is announced as a `storage` event for its key
  // on the page's own window, the event another tab's write already raises.
  it("what a sync writes raises a storage event for its key", async () => {
    answer(SYNC, account([item(RUSH, 100)]));
    const sync = browser();
    const heard = storageKeys();
    await sync.run();
    await settled();
    expect(loadTeams(localStorage)).toEqual([RUSH]);
    expect(heard).toEqual([TEAMS_KEY]);

    await sync.run();
    await settled();
    expect(requests()).toHaveLength(2);
    expect(heard).toEqual([TEAMS_KEY]);
  });

  // Plan, test 38: the server refuses a sync for another account; the page drops the ledger and
  // makes a first sync.
  it("another account's ledger is dropped and the sync repeated as a first sync", async () => {
    answer(SYNC, refused(409, "other-account"), account([item(RUSH, 100)]));
    const sync = browser({
      teams: [RUSH, WALL],
      settings: { scheme: "dark" },
      ledger: ledger(
        {
          "team:t1": entry(valueOf(RUSH), 100),
          "team:t2": entry(valueOf(WALL), 300, false),
          "setting:scheme": entry("dark", 100),
        },
        SOMEONE,
      ),
    });
    await sync.run();
    await settled();
    const [first, second] = requests();
    expect(requests()).toHaveLength(2);
    expect(first).toEqual({ user: SOMEONE, items: [item(WALL, 300)] });
    expect(second).not.toHaveProperty("user");
    expect(itemsOf(second)).toEqual([setting("scheme", "dark", 0), item(RUSH, 0), item(WALL, 0)]);
  });

  // Plan, test 39: a signed-out answer forgets the name, so every header reads "Sign in", and the
  // sync stops until the next sign-in. The ledger stays.
  it("a signed-out answer forgets the name and stops", async () => {
    answer(SYNC, refused(401, "signed-out"));
    const kept = ledger({ "team:t1": entry(valueOf(RUSH), 100) });
    const sync = browser({ teams: [RUSH], ledger: kept });
    sync.start();
    await settled();
    expect(sent).toHaveLength(1);
    expect(localStorage.getItem(ACCOUNT_KEY)).toBeNull();
    expect(storedLedger()).toMatchObject({ user: USER, items: kept.items });

    save([renamed(RUSH, "Rush 2")]);
    await vi.advanceTimersByTimeAsync(2 * SYNC_WAIT_MS);
    expect(sent).toHaveLength(1);
  });

  // Plan, test 40: syncs run one at a time across the browser's tabs, through the Web Locks API,
  // where the browser has it; where it is missing, the sync runs anyway.
  it("syncs run one at a time through Web Locks", async () => {
    answer(SYNC, account());
    const sync = browser();
    expect("locks" in navigator).toBe(false);
    await sync.run();
    await settled();
    expect(sent).toHaveLength(1);

    const asked: string[] = [];
    let last: Promise<unknown> = Promise.resolve();
    /** One holder at a time, in the order asked, as the Web Locks API grants a lock. */
    const request = (name: string, ...rest: unknown[]) => {
      asked.push(name);
      const run = rest.at(-1) as (lock: { name: string }) => unknown;
      const held = last.then(() => run({ name }));
      last = held.catch(() => undefined);
      return held;
    };
    Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
    const slow = waiting<Reply>();
    answer(SYNC, () => slow.promise, account());
    void sync.run();
    void sync.run();
    await settled();
    expect(asked).toEqual(["spirecrown-sync", "spirecrown-sync"]);
    // The second waits for the lock the first holds until its answer comes.
    expect(sent).toHaveLength(2);
    slow.resolve(account());
    await settled();
    expect(sent).toHaveLength(3);
  });

  // Plan, test 41: stamps come from the device's time corrected by the offset of the server's
  // clock that the last sync measured.
  it("stamps follow the server's clock", async () => {
    answer(SYNC, account([item(RUSH, 100)], HOUR));
    const sync = browser({
      teams: [RUSH],
      ledger: ledger({ "team:t1": entry(valueOf(RUSH), 100) }),
    });
    sync.start();
    await settled();
    save([renamed(RUSH, "Rush 2")]);
    await vi.advanceTimersByTimeAsync(SYNC_WAIT_MS);
    const [change] = itemsOf(requests()[1]);
    expect(change?.at).toBeGreaterThanOrEqual(NOW + HOUR);
    expect(change?.at).toBeLessThanOrEqual(Date.now() + HOUR);
  });

  // Plan, test 42: signing out with the box ticked removes the items the account has, after one
  // last sync, and clears the ledger. Changes that didn't reach the account stay.
  it("signing out with remove takes off only what the account has", async () => {
    answer(SYNC, "offline");
    const sync = browser({
      teams: [RUSH, WALL, NEST],
      ledger: ledger({
        "team:t1": entry(valueOf(RUSH), 100),
        "team:t2": entry(valueOf(WALL), 100),
        "team:t3": entry(valueOf(NEST), 300, false),
      }),
    });
    await sync.signingOut();
    expect(sync.signedOut(true)).toBe(1);
    await settled();
    expect(requests()).toEqual([{ user: USER, items: [item(NEST, 300)] }]);
    expect(loadTeams(localStorage)).toEqual([NEST]);
    expect(storedLedger()?.items ?? {}).toEqual({});
    expect(storedLedger()?.user ?? null).toBeNull();
    expect(sync.status.unsent).toBe(1);
  });
});

describe("sync: when it can't", () => {
  // The account page waits at most PAGE_WAIT_MS for a sync at sign-in and sign-out, so a stalled
  // request can't hold its buttons, and an answer that comes after the sign-out is dropped, so
  // nothing it holds comes back to the browser.
  it("sign-in and sign-out wait at most 5 seconds for a sync, and a late answer is dropped", async () => {
    expect(PAGE_WAIT_MS).toBe(5000);
    const slow = waiting<Reply>();
    answer(SYNC, () => slow.promise);
    const sync = browser({
      teams: [RUSH],
      ledger: ledger({ "team:t1": entry(valueOf(RUSH), 100) }),
    });
    const signingIn = sync.signedIn(USER);
    await vi.advanceTimersByTimeAsync(PAGE_WAIT_MS);
    expect(await signingIn).toBeNull();

    let waited = false;
    void sync.signingOut().then(() => (waited = true));
    await vi.advanceTimersByTimeAsync(PAGE_WAIT_MS - 1);
    expect(waited).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(waited).toBe(true);

    rememberName(localStorage, null);
    expect(sync.signedOut(true)).toBe(0);
    expect(loadTeams(localStorage)).toEqual([]);
    slow.resolve(account([item(RUSH, 100), item(WALL, 100)]));
    await settled();
    expect(loadTeams(localStorage)).toEqual([]);
    expect(storedLedger()).toBeNull();
  });

  // A write the browser refuses, as when storage is full, leaves the ledger's entries as they were,
  // so the teams missing here are neither taken for deletions nor sent as them; the next sync
  // writes them.
  it("teams the browser couldn't write aren't sent as deletions", async () => {
    let full = true;
    const refusing: SiteStore = {
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => {
        if (full && key === TEAMS_KEY) throw new DOMException("Full", "QuotaExceededError");
        localStorage.setItem(key, value);
      },
      removeItem: (key) => localStorage.removeItem(key),
    };
    const elsewhere = renamed(RUSH, "Rush 2");
    answer(SYNC, account([item(elsewhere, 200), item(WALL, 200)]));
    const kept = { "team:t1": entry(valueOf(RUSH), 100) };
    browser({ teams: [RUSH], ledger: ledger(kept) });
    const sync = createSync({ win: window, storage: refusing, send: api });
    await sync.run();
    expect(loadTeams(localStorage)).toEqual([RUSH]);
    expect(storedLedger()?.items).toEqual(kept);

    full = false;
    await sync.run();
    expect(requests()[1]).toEqual({ user: USER, items: [] });
    expect(loadTeams(localStorage)).toEqual([elsewhere, WALL]);
  });

  // A value that stops keeping a sync's rules on the device is taken as the account has it, so it
  // isn't sent as a deletion.
  it("a setting that breaks a sync's rules isn't sent as a deletion", async () => {
    answer(SYNC, account([setting("scheme", "dark", 100)]));
    const kept = { "setting:scheme": entry("dark", 100) };
    await browser({ settings: { scheme: "x".repeat(33) }, ledger: ledger(kept) }).run();
    expect(requests()).toEqual([{ user: USER, items: [] }]);
    expect(storedLedger()?.items).toEqual(kept);
  });

  // A change made while a first sync is out is the player's latest: it is stamped past the answer
  // and kept over the account's older version, then sent.
  it("a change made while a first sync is out isn't overwritten by its answer", async () => {
    const slow = waiting<Reply>();
    answer(SYNC, () => slow.promise, account([item(RUSH, 100)]));
    const sync = browser({ teams: [RUSH] });
    const syncing = sync.run();
    await settled();
    const changed = renamed(RUSH, "Rush 2");
    saveTeams(localStorage, [changed]);
    slow.resolve(account([item(RUSH, 100)]));
    expect((await syncing)?.unsent).toBe(1);
    expect(loadTeams(localStorage)).toEqual([changed]);
    expect(storedLedger()?.items).toEqual({ "team:t1": entry(valueOf(changed), NOW + 1, false) });
    await sync.run();
    expect(requests()[1]).toEqual({ user: USER, items: [item(changed, NOW + 1)] });
  });

  // When the device's clock runs ahead of the server's, the server takes the change at its own
  // clock; the change then counts as sent, and isn't sent again at every sync.
  it("a change the server stamped at its own clock counts as sent", async () => {
    answer(SYNC, account([item(RUSH, 100)], -HOUR));
    const changed = renamed(RUSH, "Rush 2");
    const sync = browser({
      teams: [changed],
      ledger: ledger({ "team:t1": entry(valueOf(RUSH), 100) }),
    });
    expect(await sync.run()).toEqual({ unsent: 0, problem: null, added: 0 });
    expect(storedLedger()?.items).toEqual({ "team:t1": entry(valueOf(changed), NOW - HOUR) });
    await sync.run();
    expect(requests()[1]?.items).toEqual([]);
  });

  // The items stay unsent, and the status says why; after `rate`, the next try waits a minute.
  it("a refused sync keeps its changes and says why, and after rate waits a minute", async () => {
    answer(SYNC, refused(409, "teams-full", { over: 12 }), refused(429, "rate"), account());
    const sync = browser({ teams: [RUSH] });
    expect(await sync.run()).toEqual({ unsent: 1, problem: "teams-full", over: 12 });
    expect(await sync.run()).toEqual({ unsent: 1, problem: "rate" });
    expect(await sync.run()).toBeNull();
    expect(requests()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(requests()).toHaveLength(3);
    expect(sync.status).toEqual({ unsent: 0, problem: null, added: 1 });
  });

  // A sync runs when the page is shown again, when the browser comes back online, and after a
  // change of settings.
  it("showing the page, coming back online, or a change of settings syncs", async () => {
    answer(SYNC, account());
    const sync = browser();
    sync.start();
    await settled();
    window.dispatchEvent(new Event("online"));
    await settled();
    document.dispatchEvent(new Event("visibilitychange"));
    await settled();
    expect(requests()).toHaveLength(3);

    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ scheme: "dark" }));
    window.dispatchEvent(new Event("spirecrown:settings"));
    await vi.advanceTimersByTimeAsync(SYNC_WAIT_MS);
    expect(requests()).toHaveLength(4);
    expect(requests()[3]?.items).toEqual([{ ...setting("scheme", "dark", 0), at: NOW }]);
  });

  // A server on a newer version refuses the page's sync with 410: the changes stay, and the new
  // version is fetched, which the page's update bar then offers.
  it("a sync refused as out of date keeps its changes and fetches the new version", async () => {
    answer(SYNC, { status: 410 });
    rememberName(localStorage, "keltz");
    saveTeams(localStorage, [RUSH]);
    const latest = vi.fn(() => Promise.resolve(true));
    const sync = createSync({ win: window, storage: localStorage, send: api, latest });
    expect(await sync.run()).toEqual({ unsent: 1, problem: "outdated" });
    expect(latest).toHaveBeenCalledOnce();
  });

  // The settings follow `storage` events for their key and announce the change, as the player's
  // own choice does, so what the sync writes there must not be taken for one and sent back.
  it("settings the sync writes aren't sent back as a change", async () => {
    createSettings(localStorage, window);
    answer(SYNC, account([setting("scheme", "dark", 100)]));
    const sync = browser();
    sync.start();
    await settled();
    expect(storedJson(SETTINGS_KEY)).toEqual({ scheme: "dark" });
    await vi.advanceTimersByTimeAsync(SYNC_WAIT_MS);
    expect(requests()).toHaveLength(1);
  });

  // Review: a change of settings rewrote them from this version's, so the sync sent a later
  // version's setting to every device as deleted.
  it("a change of settings sends that setting alone, not a later version's as deleted", async () => {
    const settings = createSettings(localStorage, window);
    answer(SYNC, account([setting("sound", "off", 100)]));
    const kept = ledger({ "setting:sound": entry("off", 100) });
    const sync = browser({ settings: { sound: "off" }, ledger: kept });
    sync.start();
    await settled();
    settings.set("scheme", "dark");
    await vi.advanceTimersByTimeAsync(SYNC_WAIT_MS);
    expect(requests()).toHaveLength(2);
    expect(requests()[1]?.items).toEqual([{ ...setting("scheme", "dark", 0), at: NOW }]);
  });

  // An item the server would refuse is left out, so that one odd setting can't stop every sync.
  it("an item a sync would refuse stays on the device and isn't sent", async () => {
    answer(SYNC, account());
    await browser({ settings: { Scheme: "dark", size: "fit" } }).run();
    expect(requests()).toEqual([{ items: [setting("size", "fit", 0)] }]);
    expect(storedJson(SETTINGS_KEY)).toEqual({ Scheme: "dark", size: "fit" });
  });
});

describe("sync: its words", () => {
  // Plan, test 43: the account page's Teams and settings line, each line of "What the player
  // sees". The plan cuts the one-change line short after its first sentence.
  it("syncWords: each state's words", () => {
    const words: [SyncStatus, string][] = [
      [{ unsent: 0, problem: null }, "Everything on this browser is in your account."],
      [
        { unsent: 2, problem: "network" },
        "2 changes on this browser haven't reached your account yet. They'll sync when Spirecrown can be reached.",
      ],
      [
        { unsent: 2, problem: "rate" },
        "2 changes on this browser haven't reached your account yet. They'll sync in a minute.",
      ],
      [
        { unsent: 12, problem: "teams-full", over: 12 },
        "Your account can keep 100 teams, and with this browser's there would be 112. Delete 12 on the Teams page so this browser can sync.",
      ],
      [
        { unsent: 2, problem: "outdated" },
        "2 changes on this browser haven't reached your account yet. They'll sync once Spirecrown is updated.",
      ],
      [
        { unsent: 2, problem: "closed" },
        "Your account is closed, so your teams and settings no longer sync. They stay on this browser.",
      ],
    ];
    for (const [status, said] of words) expect(syncWords(status), said).toBe(said);
    expect(syncWords({ unsent: 0, problem: null, added: 3 })).toBe(
      "Everything on this browser is in your account.",
    );
    for (const problem of ["network", "rate", "outdated"] as const) {
      expect(syncWords({ unsent: 1, problem })).toMatch(
        /^1 change on this browser hasn't reached your account yet\. /,
      );
    }
  });
});
