// Account sync in workerd, with the migrations applied: the merge through the real route and the
// real SQL, the limits, the sweep, and the data download, checked against the live schema. Each
// test names the test of the account-sync plan it is.
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { RULES_VERSION } from "@spirecrown/engine";
import {
  dataFileName,
  DELETIONS_MAX,
  itemName,
  newer,
  SETTINGS_MAX,
  TEAM_NAME_MAX,
  teamValue,
} from "@spirecrown/protocol";
import type { AccountData, AccountView, SyncAnswer, SyncItem } from "@spirecrown/protocol";
import { sweep } from "../src/accounts";
import { ACCOUNT_BYTES, DAY_MS, SYNC_BYTES, TOMBSTONE_MS } from "../src/limits";
import { UPSERT } from "../src/sync";
import { softPasskey } from "./authenticator";
import type { SoftPasskey } from "./authenticator";
import {
  act,
  archivedGame,
  idOf,
  MINUTE_LIMITED,
  moderator,
  newAddress,
  optionsFrom,
  problemOf,
  ratedAndArchived,
  read,
  REASON,
  report,
  reportName,
  request,
  rows,
  run,
  signIn,
  signUp,
} from "./clients";
import { HOUR } from "./helpers";

/** A share code: the version and one unit. */
const CODE = "1AB";
/** The longest share code: the version and 49 units. */
const LONGEST_CODE = `1${"AB".repeat(49)}`;
const NOTE = "Every move was the engine's first choice.";
const ABOUT_KELTZ = "Only ann wrote this, about keltz.";
/** A date as the data download writes one: ISO 8601, in UTC. */
const DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

// D1 keeps its rows from one test to the next in a file: each test starts with no accounts, and so
// with no items, reports, or moderators.
beforeEach(async () => {
  await env.DB.batch(
    ["accounts", "challenges", "retired_names"].map((table) =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

/** A team as an item; a null name is its deletion. */
function team(key: string, name: string | null, at: number, code = CODE): SyncItem {
  return { kind: "team", key, value: name === null ? null : teamValue(name, code), at };
}

function setting(key: string, value: string, at: number): SyncItem {
  return { kind: "setting", key, value, at };
}

/** The items in one order, whatever order they were answered or stored in. */
function sorted(items: SyncItem[]): SyncItem[] {
  return [...items].sort((a, b) => (itemName(a) < itemName(b) ? -1 : 1));
}

/** A sync with this session, and with `more` in its body, such as the ledger's `user`. */
function sync(cookie: string | null, items: SyncItem[] = [], more: object = {}): Promise<Response> {
  return request("/api/sync", { cookie, body: { items, ...more } });
}

/** A sync that must be taken, and its answer, the items sorted. */
async function synced(cookie: string, items: SyncItem[] = []): Promise<SyncAnswer> {
  const response = await sync(cookie, items);
  expect(response.status).toBe(200);
  const answer = await read<SyncAnswer>(response);
  return { ...answer, items: sorted(answer.items) };
}

/** Every item D1 holds, sorted. */
async function stored(): Promise<SyncItem[]> {
  return sorted(await rows<SyncItem>("SELECT kind, key, value, at FROM synced"));
}

/** An item put in D1 by SQL, whatever its value. */
function insert(accountId: string, key: string, value: string | null, at: number) {
  return run(
    "INSERT INTO synced (account_id, kind, key, value, at) VALUES (?, 'team', ?, ?, ?)",
    accountId,
    key,
    value,
    at,
  );
}

/** The account's WebAuthn user handle, as its account page has it. */
async function userOf(cookie: string): Promise<string> {
  const response = await request("/api/account", { method: "GET", cookie });
  return (await read<AccountView>(response)).userId;
}

function download(cookie: string | null): Promise<Response> {
  return request("/api/account/data", { method: "GET", cookie });
}

/** A body of exactly this many bytes, which no route takes for its own. */
function padded(bytes: number): object {
  const empty = JSON.stringify({ items: [], pad: "" }).length;
  return { items: [], pad: "x".repeat(bytes - empty) };
}

/**
 * keltz with everything an account can hold: two passkeys, two sign-ins, a team, a deleted team,
 * a setting, a game lost to ann as North, a report sent about ann, a report ann sent about keltz,
 * and a mute.
 */
async function fullAccount() {
  const keltz = await signUp("keltz");
  const id = await idOf("keltz");
  const { challenge, options } = await optionsFrom<Parameters<SoftPasskey["create"]>[0]>(
    "/api/account/passkeys/options",
    { cookie: keltz.cookie },
  );
  const second = softPasskey({ synced: false });
  const added = await request("/api/account/passkeys", {
    cookie: keltz.cookie,
    body: { challenge, response: await second.create(options) },
  });
  expect(added.status).toBe(201);
  const elsewhere = await signIn(second);

  await synced(keltz.cookie, [
    team("t1", "Rush", 1000),
    team("t2", "Wall", 1000),
    setting("scheme", "dark", 1000),
  ]);
  await synced(elsewhere, [team("t2", null, 2000)]);

  const ann = await signUp("ann");
  const game = await archivedGame([keltz.cookie, ann.cookie]);
  const [keltzToken = "", annToken = ""] = game.tokens;
  const sent = await report(keltz.cookie, {
    room: game.room,
    token: keltzToken,
    reason: "cheating",
    note: NOTE,
  });
  expect(sent.status).toBe(201);
  const about = await report(ann.cookie, {
    room: game.room,
    token: annToken,
    reason: "conduct",
    note: ABOUT_KELTZ,
  });
  expect(about.status).toBe(201);

  const mod = await moderator("mira");
  const muted = await act(mod.cookie, { account: id, action: "mute", term: "conduct", days: 7 });
  expect(muted.status).toBe(200);
  return { keltz, id, second, game, mod };
}

describe("syncing", () => {
  // Plan, test 7: a sync goes through the routes' pipeline, as every account route does.
  it("sync needs a session, an allowed origin, and JSON", async () => {
    const { cookie } = await signUp("keltz");
    expect(await problemOf(await sync(null))).toEqual([401, "signed-out"]);
    const evil = await request("/api/sync", {
      cookie,
      body: { items: [] },
      headers: { Origin: "https://evil.test" },
    });
    expect(evil.status).toBe(403);
    const plain = await request("/api/sync", {
      cookie,
      body: { items: [] },
      headers: { "Content-Type": "text/plain" },
    });
    expect(plain.status).toBe(415);
    expect(await problemOf(await sync(cookie, [], { stray: true }))).toEqual([400, "malformed"]);
  });

  // Plan, test 8: one request sends the device's items and answers every item the account has.
  it("a team sent from one sign-in is answered to another", async () => {
    const { cookie, passkey } = await signUp("keltz");
    const rush = team("t1", "Rush", 1000);
    expect((await synced(cookie, [rush])).items).toEqual([rush]);
    const elsewhere = await signIn(passkey);
    const answer = await synced(elsewhere);
    expect(answer.items).toEqual([rush]);
    expect(answer.user).toBe(await userOf(cookie));
    expect(answer.now).toBeLessThanOrEqual(Date.now());
    // A sync that names its own account is taken too.
    expect((await sync(elsewhere, [], { user: answer.user })).status).toBe(200);
  });

  // Plan, test 9: each team is one item, and the newer change wins per item.
  it("the newer change wins per item, whichever arrives first", async () => {
    const { cookie } = await signUp("keltz");
    const rush = team("t1", "Rush", 2000);
    const wall = team("t2", "Wall", 3000);
    await synced(cookie, [rush]);
    const late = await synced(cookie, [team("t1", "Rush 2", 1000), wall]);
    expect(late.items).toEqual([rush, wall]);
    expect(await stored()).toEqual([rush, wall]);
    // The other order: the older change first, then the newer.
    const newest = team("t1", "Rush 3", 4000);
    expect((await synced(cookie, [newest])).items).toEqual([newest, wall]);
  });

  // Plan, test 10: a deleted team is kept as a deletion, which wins and loses by its stamp.
  it("a deletion beats an older change and loses to a newer one", async () => {
    const { cookie } = await signUp("keltz");
    await synced(cookie, [team("t1", "Rush", 1000)]);
    const deletion = team("t1", null, 2000);
    expect((await synced(cookie, [deletion])).items).toEqual([deletion]);
    expect((await synced(cookie, [team("t1", "Rush", 1500)])).items).toEqual([deletion]);
    const back = team("t1", "Rush", 3000);
    expect((await synced(cookie, [back])).items).toEqual([back]);
    expect(await stored()).toEqual([back]);
  });

  // Plan, test 11: the server takes any stamp later than its own clock as its own clock.
  it("a stamp from the future is taken as the server's clock", async () => {
    const { cookie } = await signUp("keltz");
    const before = Date.now();
    const answer = await synced(cookie, [team("t1", "Rush", before + HOUR)]);
    expect(answer.now).toBeGreaterThanOrEqual(before);
    expect(answer.now).toBeLessThanOrEqual(Date.now());
    expect(answer.items).toEqual([team("t1", "Rush", answer.now)]);
    expect(await stored()).toEqual(answer.items);
  });

  // Plan, test 12: on a first sync the device's items are stamped 0, which the server stores, with
  // its own clock, only where the account has no such item.
  it("a first sync fills only what the account lacks, at the server's clock", async () => {
    const { cookie } = await signUp("keltz");
    const dark = setting("scheme", "dark", 1000);
    await synced(cookie, [dark]);
    const first = await synced(cookie, [setting("scheme", "device", 0), team("T", "Rush", 0)]);
    const filled = team("T", "Rush", first.now);
    expect(first.items).toEqual([dark, filled]);
    expect(first.added).toBe(1);
    expect(await stored()).toEqual([dark, filled]);

    const again = await synced(cookie, [team("T", "Rush", 0)]);
    expect(again.items).toEqual([dark, filled]);
    expect(again.added).toBe(0);
  });

  // Plan, test 13: the upsert's WHERE repeats `newer`, so that two syncs at once can't put an
  // older value over a newer one. The pairs are those of the plan's tests 2 and 9, each in both
  // orders, so that each change is once the row stored and once the one sent.
  it("the SQL guard agrees with newer", async () => {
    await signUp("keltz");
    const id = await idOf("keltz");
    type Change = Pick<SyncItem, "value" | "at">;
    const pairs: [Change, Change][] = [
      [
        { at: 5, value: "b" },
        { at: 5, value: "a" },
      ],
      [
        { at: 5, value: "a" },
        { at: 5, value: null },
      ],
      [
        { at: 5, value: "\u{1F600}" },
        { at: 5, value: "�" },
      ],
      [
        { at: 5, value: "a" },
        { at: 5, value: "a" },
      ],
      [
        { at: 2000, value: "Rush" },
        { at: 1000, value: "Rush 2" },
      ],
    ];
    const cases = pairs.flatMap(([one, other]): [Change, Change][] => [
      [one, other],
      [other, one],
    ]);
    for (const [index, [held, sent]] of cases.entries()) {
      const key = `pair${index}`;
      await insert(id, key, held.value, held.at);
      await env.DB.prepare(UPSERT)
        .bind(id, JSON.stringify([{ kind: "team", key, ...sent }]))
        .run();
      const [row] = await rows<Change>("SELECT value, at FROM synced WHERE key = ?", key);
      const words = `${JSON.stringify(sent)} sent over ${JSON.stringify(held)}`;
      expect(row, words).toEqual(newer(sent, held) ? sent : held);
    }
  });

  // Plan, test 14: a sync names the account its ledger belongs to, and the server refuses a sync
  // for another account and stores nothing.
  it("a sync for another account stores nothing", async () => {
    const keltz = await signUp("keltz");
    const ann = await signUp("ann");
    const response = await sync(keltz.cookie, [team("t1", "Rush", 1000)], {
      user: await userOf(ann.cookie),
    });
    expect(await problemOf(response)).toEqual([409, "other-account"]);
    expect(await stored()).toEqual([]);
  });

  // Plan, test 15: an account keeps at most TEAMS_MAX teams; a sync that would leave it with more
  // is refused with how many are over, and stores nothing.
  it("more than 100 teams is refused with how many are over, and nothing is stored", async () => {
    const { cookie } = await signUp("keltz");
    const teams = (count: number, prefix: string, at: number) =>
      Array.from({ length: count }, (_v, each) => team(`${prefix}${each}`, `Team ${each}`, at));
    const live = () =>
      rows("SELECT count(*) AS count FROM synced WHERE kind = 'team' AND value IS NOT NULL");
    await synced(cookie, teams(95, "t", 1000));

    const over = await sync(cookie, teams(10, "new", 2000));
    expect(over.status).toBe(409);
    expect(await read(over)).toEqual({ problem: "teams-full", over: 5 });
    expect(await live()).toEqual([{ count: 95 }]);
    expect(await rows("SELECT key FROM synced WHERE key LIKE 'new%'")).toEqual([]);

    const deletions = Array.from({ length: 5 }, (_v, each) => team(`t${each}`, null, 2000));
    await synced(cookie, [...deletions, ...teams(5, "new", 2000)]);
    expect(await live()).toEqual([{ count: 95 }]);
    expect(await rows("SELECT key FROM synced WHERE key LIKE 'new%'")).toHaveLength(5);
  });

  // A deletion protects only against an older copy on another device, so one for a team the
  // account never had is dropped, and only the DELETIONS_MAX newest deletions are kept: one account
  // can't grow its rows, and every answer, without end.
  it("deletions of unknown teams aren't stored, and only the newest 100 deletions are kept", async () => {
    const { cookie } = await signUp("keltz");
    const id = await idOf("keltz");
    const unknown = Array.from({ length: 50 }, (_v, each) => team(`never${each}`, null, 1000));
    expect((await synced(cookie, unknown)).items).toEqual([]);
    expect(await stored()).toEqual([]);

    expect(DELETIONS_MAX).toBe(100);
    await Promise.all(
      Array.from({ length: DELETIONS_MAX }, (_v, each) =>
        insert(id, `d${each}`, null, 1000 + each),
      ),
    );
    await synced(cookie, [team("t1", "Rush", 1000)]);
    const answer = await synced(cookie, [team("t1", null, 2000)]);
    const kept = (await stored()).map(({ key }) => key);
    expect(kept).toHaveLength(DELETIONS_MAX);
    expect(kept).toContain("t1");
    expect(kept).not.toContain("d0");
    expect(answer.items).toEqual(await stored());
  });

  // More than SETTINGS_MAX settings is malformed, and stores nothing.
  it("more than 32 settings is refused, and nothing is stored", async () => {
    const { cookie } = await signUp("keltz");
    const letters = "abcdefghijklmnopqrstuvwxyz";
    const settings = Array.from({ length: SETTINGS_MAX + 1 }, (_v, each) =>
      setting(`k${letters.charAt(each / 26)}${letters.charAt(each % 26)}`, "on", 1000),
    );
    expect(await problemOf(await sync(cookie, settings))).toEqual([400, "malformed"]);
    expect(await stored()).toEqual([]);
    expect((await synced(cookie, settings.slice(0, SETTINGS_MAX))).items).toHaveLength(32);
  });

  // Plan, test 16: a closed account doesn't sync (deny by default), and can still download its
  // data, which is marked forClosed as deletion is.
  it("a closed account can't sync but can download its data", async () => {
    const { cookie } = await signUp("keltz");
    const mod = await moderator("mira");
    const closed = await act(mod.cookie, {
      account: await idOf("keltz"),
      action: "close",
      term: "conduct",
    });
    expect(closed.status).toBe(200);
    expect(await problemOf(await sync(cookie))).toEqual([403, "closed"]);
    expect((await download(cookie)).status).toBe(200);
  });

  // Plan, test 17: syncs are limited to 30 a minute per account by SYNC_LIMIT, so that a household
  // behind one address syncs freely.
  it("SYNC_LIMIT counts per account, not per address", MINUTE_LIMITED, async () => {
    const keltz = await signUp("keltz");
    const ann = await signUp("ann");
    // Each of these comes from an address of its own.
    for (let count = 0; count < 30; count++) {
      expect((await sync(keltz.cookie)).status, `sync ${count + 1}`).toBe(200);
    }
    const from = (cookie: string, address: string) =>
      request("/api/sync", {
        cookie,
        body: { items: [] },
        headers: { "cf-connecting-ip": address },
      });
    const address = newAddress();
    expect(await problemOf(await from(keltz.cookie, address))).toEqual([429, "rate"]);
    expect((await from(ann.cookie, address)).status).toBe(200);
  });

  // Plan, test 18: a sync's body may be SYNC_BYTES, the Fetch standard's 64 KiB for keepalive
  // requests; every other route keeps ACCOUNT_BYTES.
  it("a sync body may reach SYNC_BYTES and no more", async () => {
    const { cookie } = await signUp("keltz");
    const big = Array.from({ length: 90 }, (_v, each) =>
      team(`${each}`.padStart(32, "k"), "n".repeat(TEAM_NAME_MAX), 1000, LONGEST_CODE),
    );
    const size = JSON.stringify({ items: big }).length;
    expect(size).toBeGreaterThan(20 * 1024);
    expect(size).toBeGreaterThan(ACCOUNT_BYTES);
    expect((await synced(cookie, big)).items).toHaveLength(90);

    // A body of exactly SYNC_BYTES is read, and refused only for what it says.
    const full = await request("/api/sync", { cookie, body: padded(SYNC_BYTES) });
    expect(await problemOf(full)).toEqual([400, "malformed"]);
    const over = await request("/api/sync", { cookie, body: padded(SYNC_BYTES + 1) });
    expect(over.status).toBe(413);
    const signInBody = await request("/api/sign-in", { body: padded(ACCOUNT_BYTES + 1) });
    expect(signInBody.status).toBe(413);
  });

  // Plan, test 19: the daily sweep removes deletions older than TOMBSTONE_MS, a year.
  it("the daily sweep forgets deletions over a year old and keeps everything else", async () => {
    await signUp("keltz");
    const id = await idOf("keltz");
    const now = Date.now();
    await insert(id, "forgotten", null, now - TOMBSTONE_MS - 1);
    await insert(id, "remembered", null, now - DAY_MS);
    await insert(id, "live", teamValue("Rush", CODE), now - 2 * 365 * DAY_MS);
    expect(TOMBSTONE_MS).toBe(365 * DAY_MS);

    await sweep(env.DB, now);

    expect(await rows("SELECT key FROM synced ORDER BY key")).toEqual([
      { key: "live" },
      { key: "remembered" },
    ]);
  });

  // Plan, test 20: the items cascade from the account, so deletion stays one statement.
  it("deleting the account erases its items", async () => {
    const { cookie } = await signUp("keltz");
    const id = await idOf("keltz");
    await synced(cookie, [team("t1", "Rush", 1000), setting("scheme", "dark", 1000)]);
    const count = () => rows("SELECT count(*) AS count FROM synced WHERE account_id = ?", id);
    expect(await count()).toEqual([{ count: 2 }]);
    // Signing up proved the account just now, so deleting needs no confirmation.
    expect((await request("/api/account", { method: "DELETE", cookie })).status).toBe(204);
    expect(await count()).toEqual([{ count: 0 }]);
  });
});

describe("the data download", () => {
  // Plan, test 21: the export is one JSON file of everything D1 holds about the account, its
  // dates ISO 8601 in UTC.
  it("the data download holds everything the account has", async () => {
    const { keltz, id, second, game } = await fullAccount();
    const response = await download(keltz.cookie);
    expect(response.status).toBe(200);
    const held = await read<AccountData>(response);
    const date = expect.stringMatching(DATE);
    const publicKey = expect.stringMatching(/^[\w-]+$/);
    expect(held).toEqual({
      format: "spirecrown-account-data",
      version: 1,
      exportedAt: date,
      about: "https://spirecrown.com/privacy.html",
      account: {
        name: "keltz",
        createdAt: date,
        moderator: false,
        closed: false,
        mutedUntil: date,
        renameDue: false,
      },
      passkeys: [
        {
          id: keltz.passkey.id,
          addedAt: date,
          usedAt: null,
          synced: true,
          transports: ["internal"],
          publicKey,
        },
        {
          id: second.id,
          addedAt: date,
          usedAt: date,
          synced: false,
          transports: ["internal"],
          publicKey,
        },
      ],
      signIns: [
        { startedAt: date, endsAt: date },
        { startedAt: date, endsAt: date },
      ],
      // Notifications plan: no browser of the account has turned notifications on.
      notifications: [],
      // Daily games plan: the account is in no daily game.
      daily: [],
      // Tournaments plan: the account played in no tournament, and created none.
      tournaments: [],
      tournamentsCreated: [],
      recoveryCodesLeft: 10,
      teams: [{ id: "t1", name: "Rush", code: CODE, changedAt: date }],
      settings: { scheme: "dark" },
      // Game archive plan: the account's games, each with its links and without its opponent's name.
      games: [
        {
          id: game.id,
          page: `https://spirecrown.com/g/${game.id}`,
          record: `https://spirecrown.com/api/games/${game.id}`,
          endedAt: date,
          side: "north",
          opponent: "account",
          outcome: "lost",
          turns: game.syncs[0]?.state.turn,
          turnTime: "standard",
          rules: RULES_VERSION,
        },
      ],
      // Ratings plan: the start's rating, as no rated game has changed it.
      rating: { rating: 1500, deviation: 500, volatility: 0.09, ratedAt: null, resetAt: null },
      ratingChanges: [],
      notices: [
        {
          at: date,
          action: "mute",
          term: "conduct",
          reason: REASON,
          endsAt: date,
          oldName: "keltz",
          newName: null,
        },
      ],
      reportsSent: [
        {
          at: date,
          reportedName: "ann",
          reason: "cheating",
          note: NOTE,
          room: game.room,
          outcome: null,
          resolvedAt: null,
        },
      ],
    });

    // The dates are the ones D1 holds, and the public key the passkey's own.
    const [account] = await rows<{ created_at: number; muted_until: number }>(
      "SELECT created_at, muted_until FROM accounts WHERE id = ?",
      id,
    );
    expect(Date.parse(held.account.createdAt)).toBe(account?.created_at);
    expect(Date.parse(held.account.mutedUntil ?? "")).toBe(account?.muted_until);
    expect(Date.parse(held.notices[0]?.endsAt ?? "")).toBe(account?.muted_until);
    expect(Date.parse(held.teams[0]?.changedAt ?? "")).toBe(1000);
    const [passkey] = await rows<{ public_key: ArrayBuffer | number[] }>(
      "SELECT public_key FROM passkeys WHERE id = ?",
      keltz.passkey.id,
    );
    expect(held.passkeys[0]?.publicKey).toBe(
      isoBase64URL.fromBuffer(new Uint8Array(passkey?.public_key ?? [])),
    );
  });

  // Plan, test 22: the export leaves out secrets and other people's data. Each exclusion: a hash
  // of a sign-in token or a recovery code is a security control, and a challenge or an app code a
  // secret; a report about the account names its reporter; a game snapshot holds the opponent's
  // name and play; a moderator's log rows describe the players acted on.
  it("the data download holds no secret and nothing about others", async () => {
    const { keltz, mod } = await fullAccount();
    const pending = await request("/api/account/confirm/options", { cookie: keltz.cookie });
    expect(pending.status).toBe(200);
    const coded = await request("/api/app/code", {
      cookie: keltz.cookie,
      body: { challenge: "c".repeat(43) },
    });
    expect(coded.status).toBe(200);
    const { code } = await read<{ code: string }>(coded);

    const text = await (await download(keltz.cookie)).text();
    const secrets = [
      ["sessions", "hash"],
      ["recovery_codes", "hash"],
      ["challenges", "id"],
      ["challenges", "challenge"],
      ["app_codes", "hash"],
    ];
    for (const [table, column] of secrets) {
      const kept = await rows<{ secret: string }>(`SELECT ${column} AS secret FROM ${table}`);
      expect(kept.length, `${table}.${column}`).toBeGreaterThan(0);
      for (const { secret } of kept) {
        expect(text.includes(secret), `${table}.${column}`).toBe(false);
      }
    }
    const token = keltz.cookie.split("=")[1] ?? "";
    for (const shown of [token, code, ...keltz.codes]) expect(text.includes(shown)).toBe(false);

    const held = JSON.parse(text) as AccountData;
    expect(held.reportsSent).toHaveLength(1);
    expect(text).not.toContain(ABOUT_KELTZ);
    // Both reports hold the game, and nothing of a snapshot is in the download. The game archive
    // plan lists each game with `record`, the address of its record, and never the record.
    expect(await rows("SELECT id FROM reports WHERE game LIKE '%\"record\"%'")).toHaveLength(2);
    expect(held.games.map((game) => game.record)).toEqual([expect.stringMatching(/^https:/)]);
    expect(text).not.toMatch(/setup|rolls|surrender/);

    // The moderator's own download says nothing of the player she acted on.
    const own = await (await download(mod.cookie)).text();
    expect((JSON.parse(own) as AccountData).account.moderator).toBe(true);
    expect((JSON.parse(own) as AccountData).notices).toEqual([]);
    expect(own).not.toContain(REASON);
    expect(own).not.toContain("keltz");
  });

  // Plan, test 23: every D1 table is in the export or left out with a reason, so that a later
  // row's table that names an account must decide.
  it("the data download covers every table that names an account", async () => {
    const exported = [
      "accounts",
      "passkeys",
      "sessions",
      // As a count.
      "recovery_codes",
      "synced",
      "moderators",
      // Those the account sent.
      "reports",
      // As notices.
      "mod_log",
      // Game archive plan, test 40: as a list of the account's games, with their links.
      "games",
      // Ratings plan, test 41: as the account's own change in each rated game.
      "rating_changes",
      // Notifications plan, test 23: as the notification devices, by endpoint, without their keys.
      "push_subscriptions",
      // Daily games plan, test 29: as the daily games the account is in.
      "daily_games",
      // Tournaments plan, test 36: as the account's places, and the tournaments it created.
      "tournament_players",
      "tournaments",
    ];
    const leftOut: Record<string, string> = {
      challenges: "lasts five minutes, holds no data about the player",
      app_codes: "lasts one minute, a secret",
      retired_names: "names no account",
      game_units: "names no account; the listed games' records hold their teams",
      // Leaderboard plan, Decisions: the list is derived from the rating and its changes.
      leaderboard: "derived from the rating and its changes, which the download has",
      leaderboard_refreshed: "names no account",
    };
    const listed = [...exported, ...Object.keys(leftOut)];
    const found = await rows<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    const tables = found
      .map(({ name }) => name)
      .filter((name) => !/^(sqlite_|_cf_)/.test(name) && name !== "d1_migrations");
    expect(tables).toContain("synced");
    expect(
      tables.filter((name) => !listed.includes(name)),
      "tables neither in the data download nor left out of it with a reason",
    ).toEqual([]);
    expect(
      listed.filter((name) => !tables.includes(name)),
      "tables the lists name that D1 no longer has",
    ).toEqual([]);
  });

  // Ratings plan, test 40: the rating is the account's data, and so is its change in each rated
  // game. The opponent's change is the opponent's.
  it("the data download has the rating and each rated game's change", async () => {
    const { id, cookies } = await ratedAndArchived();
    const [stored] = await rows<{
      rating: number;
      deviation: number;
      volatility: number;
      rated_at: number;
    }>("SELECT rating, deviation, volatility, rated_at FROM accounts WHERE name = 'keltz'");
    if (!stored) throw new Error("no account");
    const { rated_at: ratedAt, ...after } = stored;
    expect(after.rating).toBeCloseTo(1741.62, 1);

    const held = await read<AccountData>(await download(cookies[0] ?? null));
    expect(held.rating).toEqual({
      ...after,
      ratedAt: expect.stringMatching(DATE) as string,
      resetAt: null,
    });
    expect(Date.parse(held.rating.ratedAt ?? "")).toBe(ratedAt);
    expect(held.ratingChanges).toEqual([
      {
        game: id,
        at: held.rating.ratedAt,
        side: "north",
        before: { rating: 1500, deviation: 500, volatility: 0.09 },
        after,
      },
    ]);

    const loser = await read<AccountData>(await download(cookies[1] ?? null));
    expect(loser.ratingChanges).toMatchObject([{ game: id, side: "south" }]);
    expect(loser.ratingChanges[0]?.after.rating).toBeCloseTo(1258.38, 1);

    // An account that has played no rated game has the start's rating and no changes.
    const ann = await signUp("ann");
    const fresh = await read<AccountData>(await download(ann.cookie));
    expect(fresh.rating).toEqual({
      rating: 1500,
      deviation: 500,
      volatility: 0.09,
      ratedAt: null,
      resetAt: null,
    });
    expect(fresh.ratingChanges).toEqual([]);
  });

  // Profiles plan, test 23: a report sent from a profile names no game, so its room is null.
  it("the data download lists a name report with a null room", async () => {
    const keltz = await signUp("keltz");
    await signUp("ann");
    expect((await reportName(keltz.cookie, "ann", NOTE)).status).toBe(201);

    const held = await read<AccountData>(await download(keltz.cookie));
    expect(held.reportsSent).toEqual([
      {
        at: expect.stringMatching(DATE) as string,
        reportedName: "ann",
        reason: "name",
        note: NOTE,
        room: null,
        outcome: null,
        resolvedAt: null,
      },
    ]);
  });

  // Plan, test 24: the export is sent with Cache-Control: no-store and Content-Disposition:
  // attachment, named by dataFileName.
  it("the data download is a file that isn't cached", async () => {
    const { cookie } = await signUp("keltz");
    const response = await download(cookie);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/json");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const text = await response.text();
    const { exportedAt } = JSON.parse(text) as AccountData;
    expect(response.headers.get("Content-Disposition")).toBe(
      `attachment; filename="${dataFileName("keltz", Date.parse(exportedAt))}"`,
    );
    // Indented, for a person to read.
    expect(text).toBe(JSON.stringify(JSON.parse(text), null, 2));
    expect(await problemOf(await download(null))).toEqual([401, "signed-out"]);
  });
});
