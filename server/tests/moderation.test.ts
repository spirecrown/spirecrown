// The moderators' routes in workerd, with the migrations applied: the real triggers, the real
// batches, and real WebAuthn with and without the user verification flag.
import { env } from "cloudflare:workers";
import { createScheduledController, runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { nameKeys, newId, replay } from "@spirecrown/protocol";
import type { AccountView, CaseView, GameSnapshot, QueueEntry } from "@spirecrown/protocol";
import { DAY_MS, MOD_LOG_MS, SWEEP_CRON } from "../src/limits";
import { placeholderName } from "../src/moderation";
import worker from "../src/worker";
import { softPasskey } from "./authenticator";
import {
  act,
  confirmModerator,
  createRoom,
  finishedGame,
  idOf,
  moderator,
  open,
  problemOf,
  ratedAndArchived,
  read,
  REASON,
  report,
  reportName,
  request,
  rows,
  run,
  signUp,
  startedGame,
} from "./clients";
import { drawToken } from "./helpers";
import { TEAM } from "../../protocol/tests/helpers";

const MINUTE = 60 * 1000;
const YEAR = 365 * DAY_MS;

// D1 keeps its rows from one test to the next in a file: each test starts with no accounts, and so
// with no reports or moderators. The log keeps its rows, as it must; each test reads its own
// accounts' rows.
beforeEach(async () => {
  await env.DB.batch(
    ["accounts", "challenges", "retired_names"].map((table) =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

function random(bytes: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(bytes));
}

/** An account made by SQL, for a reporter who sends no request; its id. */
async function account(name: string): Promise<string> {
  const id = newId(random, 26);
  await run(
    "INSERT INTO accounts (id, name, name_key, look_key, created_at) VALUES (?, ?, ?, ?, ?)",
    id,
    name,
    ...nameKeys(name),
    Date.now(),
  );
  return id;
}

/** A report stored by SQL, as the report route stores one. */
function fileReport(reportedId: string, reporterId: string, reason = "conduct", at = Date.now()) {
  return run(
    `INSERT INTO reports (id, created_at, reporter_id, reported_id, reported_name, reason, note, room, game)
     SELECT ?, ?, ?, id, name, ?, '', ?, '{}' FROM accounts WHERE id = ?`,
    newId(random, 26),
    at,
    reporterId,
    reason,
    newId(random, 10),
    reportedId,
  );
}

/** keltz, signed in, with a report from each of `reporters` accounts made by SQL. */
async function reported(reporters = 3) {
  const keltz = await signUp("keltz");
  const id = await idOf("keltz");
  for (let each = 0; each < reporters; each++) {
    await fileReport(id, await account(`reporter${each}`), each === 0 ? "cheating" : "conduct");
  }
  return { ...keltz, id };
}

function get(path: string, cookie: string | null): Promise<Response> {
  return request(path, { method: "GET", cookie });
}

async function caseOf(response: Response): Promise<CaseView> {
  expect(response.status).toBe(200);
  return read<CaseView>(response);
}

async function viewOf(cookie: string): Promise<AccountView> {
  return read<AccountView>(await get("/api/account", cookie));
}

describe("reaching the moderator routes", () => {
  it("only a moderator with a verified session reaches the moderator routes", async () => {
    expect(await problemOf(await get("/api/mod/queue", null))).toEqual([401, "signed-out"]);
    const player = await signUp("player");
    expect(await problemOf(await get("/api/mod/queue", player.cookie))).toEqual([
      403,
      "not-moderator",
    ]);
    await run(
      "INSERT INTO moderators (account_id, added_at) VALUES (?, ?)",
      await idOf("player"),
      Date.now(),
    );
    expect(await problemOf(await get("/api/mod/queue", player.cookie))).toEqual([403, "verify"]);
    const confirmed = await confirmModerator(player.cookie, player.passkey);
    expect(confirmed.status).toBe(200);
    expect(await read(confirmed)).toEqual({ name: "player" });
    expect((await get("/api/mod/queue", player.cookie)).status).toBe(200);
    await run("UPDATE sessions SET user_verified_at = user_verified_at - ?", 61 * MINUTE);
    expect(await problemOf(await get("/api/mod/queue", player.cookie))).toEqual([403, "verify"]);
  });

  it("confirming without user verification is refused verify", async () => {
    const { cookie, passkey } = await signUp("mira", {
      passkey: softPasskey({ userVerified: false }),
    });
    await run(
      "INSERT INTO moderators (account_id, added_at) VALUES (?, ?)",
      await idOf("mira"),
      Date.now(),
    );
    const options = await request("/api/mod/confirm/options", { cookie });
    const { options: sent } = await read<{ options: { userVerification: string } }>(options);
    expect(sent.userVerification).toBe("required");
    expect(await problemOf(await confirmModerator(cookie, passkey))).toEqual([400, "verify"]);
    expect(await problemOf(await get("/api/mod/queue", cookie))).toEqual([403, "verify"]);
    expect(await rows("SELECT user_verified_at FROM sessions")).toEqual([
      { user_verified_at: null },
    ]);
  });

  it("the moderator routes keep accounts' checks", async () => {
    const mod = await moderator("mira");
    const body = { account: newId(random, 26), action: "dismiss", reason: REASON };
    const evil = await request("/api/mod/actions", {
      cookie: mod.cookie,
      body,
      headers: { Origin: "https://evil.example" },
    });
    expect(evil.status).toBe(403);
    const plain = await request("/api/mod/actions", {
      cookie: mod.cookie,
      body,
      headers: { "Content-Type": "text/plain" },
    });
    expect(plain.status).toBe(415);
    const big = await request("/api/mod/actions", {
      cookie: mod.cookie,
      body: { ...body, reason: "k".repeat(9 * 1024) },
    });
    expect(big.status).toBe(413);
  });
});

describe("reading reports", () => {
  it("the queue groups open reports by player, most reporters first", async () => {
    const mod = await moderator("mira");
    const bob = await account("bob");
    await fileReport(bob, await account("ann"), "name", Date.now() - DAY_MS);
    const keltz = await reported(3);
    const queue = await read<QueueEntry[]>(await get("/api/mod/queue", mod.cookie));
    expect(queue.map((entry) => entry.name)).toEqual(["keltz", "bob"]);
    expect(queue[0]).toMatchObject({
      id: keltz.id,
      reports: 3,
      reporters: 3,
      reasons: ["cheating", "conduct"],
    });
    expect(queue[1]).toMatchObject({ reports: 1, reporters: 1, reasons: ["name"] });
  });

  it("the queue counts deleted reporters as one reporter", async () => {
    const mod = await moderator("mira");
    const bob = await account("bob");
    await fileReport(bob, await account("ann"));
    await fileReport(bob, await account("cleo"));
    await run("DELETE FROM accounts WHERE name IN ('ann', 'cleo')");
    const keltz = await reported(1);
    await fileReport(keltz.id, await account("dora"));
    await run("DELETE FROM accounts WHERE name = 'dora'");
    const queue = await read<QueueEntry[]>(await get("/api/mod/queue", mod.cookie));
    expect(queue.map(({ name, reports, reporters }) => [name, reports, reporters])).toEqual([
      ["keltz", 2, 2],
      ["bob", 2, 1],
    ]);
  });

  it("a case counts every open report, beyond the 50 it lists", async () => {
    const mod = await moderator("mira");
    const keltz = await reported(1);
    const ann = await account("ann");
    for (let each = 0; each < 54; each++) await fileReport(keltz.id, ann);
    const shown = await caseOf(await get(`/api/mod/accounts/${keltz.id}`, mod.cookie));
    expect(shown.reports).toHaveLength(50);
    expect(shown.open).toBe(55);
    const dismissed = await caseOf(await act(mod.cookie, { account: keltz.id, action: "dismiss" }));
    expect(dismissed.open).toBe(0);
    expect(dismissed.log[0]).toMatchObject({ action: "dismiss", reports: 55 });
  });

  it("a case shows the account, its reports, and its history, found by id or name", async () => {
    const mod = await moderator("mira");
    const keltz = await reported(2);
    const byName = await caseOf(await get("/api/mod/names/KELTZ", mod.cookie));
    const byId = await caseOf(await get(`/api/mod/accounts/${keltz.id}`, mod.cookie));
    expect(byName).toEqual(byId);
    expect(byId.account).toMatchObject({
      id: keltz.id,
      name: "keltz",
      closed: false,
      mutedUntil: null,
      renameDue: false,
    });
    expect(byId.reports).toHaveLength(2);
    expect(byId.reports[0]).toMatchObject({ reporterName: expect.any(String), outcome: null });
    expect(byId.log).toEqual([]);
    expect(await problemOf(await get("/api/mod/names/nobody", mod.cookie))).toEqual([
      404,
      "not-found",
    ]);
  });

  it("the game of a report replays to its end", async () => {
    const keltz = await signUp("keltz");
    const ann = await signUp("ann");
    const game = await finishedGame([keltz.cookie, ann.cookie]);
    await report(ann.cookie, { room: game.room, token: game.tokens[1] ?? "", reason: "conduct" });
    const mod = await moderator("mira");
    const [stored] = await rows<{ id: string }>("SELECT id FROM reports");
    const response = await get(`/api/mod/reports/${stored?.id ?? ""}/game`, mod.cookie);
    expect(response.status).toBe(200);
    const snapshot = await read<GameSnapshot>(response);
    expect(snapshot.result).not.toBeNull();
    expect(replay(snapshot.setup, snapshot.record).result).toEqual(snapshot.result);
    expect(await problemOf(await get("/api/mod/reports/none/game", mod.cookie))).toEqual([
      404,
      "not-found",
    ]);
  });

  // Profiles plan, test 22. A report sent from a profile holds no game to show. A name reset is
  // the action a name report asks for, and it resolves the report as it does any other.
  it("a name report shows in the case with no game, and resolves like any other", async () => {
    const mod = await moderator("mira");
    await signUp("keltz");
    const ann = await signUp("ann");
    expect((await reportName(ann.cookie, "keltz", "It pretends to be someone else.")).status).toBe(
      201,
    );
    const account = await idOf("keltz");

    const shown = await caseOf(await get(`/api/mod/accounts/${account}`, mod.cookie));
    expect(shown.open).toBe(1);
    expect(shown.reports).toEqual([
      {
        id: expect.any(String) as string,
        at: expect.any(Number) as number,
        reporterName: "ann",
        reason: "name",
        note: "It pretends to be someone else.",
        room: null,
        outcome: null,
        resolvedAt: null,
      },
    ]);
    const [sent] = shown.reports;
    expect(await problemOf(await get(`/api/mod/reports/${sent?.id}/game`, mod.cookie))).toEqual([
      404,
      "not-found",
    ]);

    const renamed = await caseOf(
      await act(mod.cookie, { account, action: "rename", term: "accounts" }),
    );
    expect(renamed.open).toBe(0);
    expect(renamed.reports.map(({ room, outcome }) => [room, outcome])).toEqual([[null, "acted"]]);
    expect(renamed.log[0]).toMatchObject({ action: "rename", accountName: "keltz", reports: 1 });
  });
});

describe("actions", () => {
  it("closing an account logs it, resolves its reports, and leaves it signed in only to read why and delete", async () => {
    const mod = await moderator("mira");
    const keltz = await reported(3);
    const shown = await caseOf(
      await act(mod.cookie, { account: keltz.id, action: "close", term: "fair-play" }),
    );
    expect(shown.account.closed).toBe(true);
    expect(shown.log).toEqual([
      expect.objectContaining({
        action: "close",
        term: "fair-play",
        reason: REASON,
        moderatorName: "mira",
        accountName: "keltz",
        reports: 3,
      }),
    ]);
    expect(shown.reports.map((each) => each.outcome)).toEqual(["acted", "acted", "acted"]);

    const { standing } = await viewOf(keltz.cookie);
    expect(standing.closed).toBe(true);
    expect(standing.notices).toEqual([
      expect.objectContaining({ action: "close", term: "fair-play", reason: REASON }),
    ]);
    expect(
      await problemOf(await request("/api/account/passkeys/options", { cookie: keltz.cookie })),
    ).toEqual([403, "closed"]);
    expect((await request("/api/account", { method: "DELETE", cookie: keltz.cookie })).status).toBe(
      204,
    );
  });

  it("a closed account joins a room as a guest", async () => {
    const mod = await moderator("mira");
    const keltz = await reported(1);
    await act(mod.cookie, { account: keltz.id, action: "close", term: "conduct" });
    const room = await createRoom();
    const client = await open(room, { Cookie: keltz.cookie });
    client.send({ type: "hello", token: null });
    await client.nextOfType("room");
    client.send({ type: "join", team: TEAM, token: drawToken() });
    expect((await client.nextOfType("room")).seats.north).toMatchObject({
      taken: true,
      name: null,
    });
  });

  it("reopening an open account or closing a closed one is refused state", async () => {
    const mod = await moderator("mira");
    const keltz = await reported(1);
    expect(await problemOf(await act(mod.cookie, { account: keltz.id, action: "reopen" }))).toEqual(
      [409, "state"],
    );
    await act(mod.cookie, { account: keltz.id, action: "close", term: "conduct" });
    expect(
      await problemOf(
        await act(mod.cookie, { account: keltz.id, action: "close", term: "conduct" }),
      ),
    ).toEqual([409, "state"]);
    const reopened = await caseOf(await act(mod.cookie, { account: keltz.id, action: "reopen" }));
    expect(reopened.account.closed).toBe(false);
    expect(reopened.log.map((row) => row.action)).toEqual(["reopen", "close"]);
    expect((await viewOf(keltz.cookie)).standing.closed).toBe(false);
  });

  it("a mute lasts its days and reaches the next game's seat", async () => {
    const mod = await moderator("mira");
    const keltz = await reported(1);
    const before = Date.now();
    const muted = await caseOf(
      await act(mod.cookie, { account: keltz.id, action: "mute", term: "conduct", days: 7 }),
    );
    const [row] = await rows<{ muted_until: number }>(
      "SELECT muted_until FROM accounts WHERE id = ?",
      keltz.id,
    );
    expect(row?.muted_until).toBeGreaterThanOrEqual(before + 7 * DAY_MS);
    expect(row?.muted_until).toBeLessThanOrEqual(Date.now() + 7 * DAY_MS);
    expect(muted.account.mutedUntil).toBe(row?.muted_until);
    expect(muted.log[0]).toMatchObject({ action: "mute", endsAt: row?.muted_until });
    expect((await viewOf(keltz.cookie)).standing).toMatchObject({
      mutedUntil: row?.muted_until,
      notices: [{ action: "mute", endsAt: row?.muted_until, term: "conduct" }],
    });

    const game = await startedGame(undefined, [{ Cookie: keltz.cookie }, {}]);
    const stored = await runInDurableObject(
      env.ROOMS.get(env.ROOMS.idFromName(game.room)),
      (_instance, state) =>
        state.storage.get<{ seats: { north: { account: { mutedUntil?: number } } } }>("room"),
    );
    expect(stored?.seats.north.account.mutedUntil).toBe(row?.muted_until);
    game.players.north.send({ type: "phrase", phrase: "good-game" });
    expect(await game.players.north.nextOfType("refused")).toEqual({
      type: "refused",
      reason: "muted",
    });

    const unmuted = await caseOf(await act(mod.cookie, { account: keltz.id, action: "unmute" }));
    expect(unmuted.account.mutedUntil).toBeNull();
    expect(unmuted.log.map((each) => each.action)).toEqual(["unmute", "mute"]);
    expect(await problemOf(await act(mod.cookie, { account: keltz.id, action: "unmute" }))).toEqual(
      [409, "state"],
    );
  });

  it("a name reset gives a placeholder, retires the old name, and lets the player choose once", async () => {
    const mod = await moderator("mira");
    const keltz = await reported(1);
    const renamed = await caseOf(
      await act(mod.cookie, { account: keltz.id, action: "rename", term: "accounts" }),
    );
    const placeholder = renamed.account.name;
    expect(placeholder).toMatch(/^Player-[0-9A-HJKMNP-TV-Z]{6}$/);
    expect(renamed.log[0]).toMatchObject({
      action: "rename",
      accountName: "keltz",
      newName: placeholder,
    });
    const check = await request("/api/accounts/name", { body: { name: "KELTZ" } });
    expect(await read(check)).toEqual({ problem: "taken" });
    const { standing, name } = await viewOf(keltz.cookie);
    expect(name).toBe(placeholder);
    expect(standing.renameDue).toBe(true);
    expect(standing.notices[0]).toMatchObject({ oldName: "keltz", newName: placeholder });

    const choose = (chosen: string) =>
      request("/api/account/name", { cookie: keltz.cookie, body: { name: chosen } });
    expect(await problemOf(await choose("keltz"))).toEqual([409, "taken"]);
    expect(await problemOf(await choose("k"))).toEqual([422, "length"]);
    const chosen = await choose("Keltz_new");
    expect(chosen.status).toBe(200);
    expect(await read(chosen)).toMatchObject({ name: "Keltz_new" });
    expect((await viewOf(keltz.cookie)).standing.renameDue).toBe(false);
    expect(await problemOf(await choose("Keltz_newer"))).toEqual([403, "not-due"]);
    // The placeholder is free again.
    const free = await request("/api/accounts/name", { body: { name: placeholder } });
    expect(await read(free)).toEqual({ problem: null });
  });

  it("a placeholder is redrawn when the word list refuses it", () => {
    // Bytes are Crockford base32 by their value mod 32: "SH1T00", then "ABCDEF".
    const draws = [
      [25, 17, 1, 26, 0, 0],
      [10, 11, 12, 13, 14, 15],
    ];
    expect(placeholderName(() => Uint8Array.from(draws.shift() ?? []))).toBe("Player-ABCDEF");
  });

  it("dismissing resolves the reports with no action, and needs open reports", async () => {
    const mod = await moderator("mira");
    const keltz = await reported(2);
    const dismissed = await caseOf(await act(mod.cookie, { account: keltz.id, action: "dismiss" }));
    expect(dismissed.reports.map((each) => each.outcome)).toEqual(["dismissed", "dismissed"]);
    expect(dismissed.log[0]).toMatchObject({ action: "dismiss", reports: 2, term: null });
    expect(dismissed.account.closed).toBe(false);
    expect(
      await problemOf(await act(mod.cookie, { account: keltz.id, action: "dismiss" })),
    ).toEqual([409, "state"]);
  });

  it("a moderator can't act on their own account", async () => {
    const mod = await moderator("mira");
    expect(await problemOf(await act(mod.cookie, { account: mod.id, action: "reopen" }))).toEqual([
      403,
      "self",
    ]);
  });

  it("an action and its log row are stored together or not at all", async () => {
    const mod = await moderator("mira");
    const keltz = await reported(2);
    await run(
      "CREATE TRIGGER refuse_log BEFORE INSERT ON mod_log BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    try {
      const refused = await act(mod.cookie, {
        account: keltz.id,
        action: "close",
        term: "conduct",
      });
      expect(refused.status).toBe(500);
    } finally {
      await run("DROP TRIGGER refuse_log");
    }
    expect(await rows("SELECT closed_at FROM accounts WHERE id = ?", keltz.id)).toEqual([
      { closed_at: null },
    ]);
    expect(await rows("SELECT resolved_at FROM reports WHERE reported_id = ?", keltz.id)).toEqual([
      { resolved_at: null },
      { resolved_at: null },
    ]);
  });

  // Ratings plan, test 38. mira lost the rated game to keltz. The reset is of the rating alone:
  // the winner keeps theirs.
  it("reset-rating puts a rated account back to the start, and is logged and noticed", async () => {
    const mod = await moderator("wren");
    const { cookies } = await ratedAndArchived();
    const mira = await idOf("mira");
    for (const reporter of ["ann", "ben"])
      await fileReport(mira, await account(reporter), "cheating");
    const rating = () =>
      rows("SELECT rating, deviation, volatility, rated_at FROM accounts WHERE id = ?", mira);
    expect(await rating()).toEqual([
      expect.objectContaining({ rated_at: expect.any(Number) as number }),
    ]);
    const before = await caseOf(await get(`/api/mod/accounts/${mira}`, mod.cookie));
    expect(before.account.rating).toEqual({ rating: 1258, provisional: true });

    const shown = await caseOf(
      await act(mod.cookie, { account: mira, action: "reset-rating", term: "fair-play" }),
    );
    expect(shown.account.rating).toBeNull();
    expect(shown.log).toEqual([
      expect.objectContaining({
        action: "reset-rating",
        term: "fair-play",
        reason: REASON,
        moderatorName: "wren",
        accountName: "mira",
        reports: 2,
      }),
    ]);
    expect(shown.reports.map((each) => each.outcome)).toEqual(["acted", "acted"]);
    expect(shown.open).toBe(0);
    expect(await rating()).toEqual([
      { rating: 1500, deviation: 500, volatility: 0.09, rated_at: null },
    ]);
    expect(await rows("SELECT rated_at FROM accounts WHERE name = 'keltz'")).toEqual([
      { rated_at: expect.any(Number) as number },
    ]);

    const { standing } = await viewOf(cookies[1] ?? "");
    expect(standing.closed).toBe(false);
    expect(standing.notices).toEqual([
      expect.objectContaining({ action: "reset-rating", term: "fair-play", reason: REASON }),
    ]);
  });

  // Ratings plan, test 39. A reset says which rule the rating broke, as a close does.
  it("reset-rating needs a rated account and a term", async () => {
    const mod = await moderator("wren");
    const unrated = await reported(1);
    expect(
      await problemOf(
        await act(mod.cookie, { account: unrated.id, action: "reset-rating", term: "fair-play" }),
      ),
    ).toEqual([409, "state"]);

    await ratedAndArchived(["mira", "ann"]);
    const mira = await idOf("mira");
    expect(
      await problemOf(await act(mod.cookie, { account: mira, action: "reset-rating" })),
    ).toEqual([400, "malformed"]);
    expect(await rows("SELECT rated_at FROM accounts WHERE id = ?", mira)).toEqual([
      { rated_at: expect.any(Number) as number },
    ]);
    expect(
      await rows("SELECT action FROM mod_log WHERE account_id IN (?, ?)", mira, unrated.id),
    ).toEqual([]);
  });
});

describe("the log", () => {
  /** A log row stored by SQL, `at` this long ago; its id. */
  async function logRow(ago: number): Promise<number> {
    await run(
      "INSERT INTO mod_log (at, account_id, account_name, action, reason) VALUES (?, 'x', 'x', 'close', 'x')",
      Date.now() - ago,
    );
    const [row] = await rows<{ id: number }>("SELECT max(id) AS id FROM mod_log");
    return row?.id ?? 0;
  }

  it("the log can't be changed, and can't be deleted before three years", async () => {
    const recent = await logRow(0);
    await expect(run("UPDATE mod_log SET reason = 'x' WHERE id = ?", recent)).rejects.toThrow(
      "The moderation log cannot be changed.",
    );
    await expect(run("DELETE FROM mod_log WHERE id = ?", recent)).rejects.toThrow(
      "The moderation log keeps rows for three years.",
    );
    // Review: REPLACE deletes the row it replaces without firing the delete trigger.
    await expect(
      run(
        "INSERT OR REPLACE INTO mod_log (id, at, account_id, account_name, action, reason) VALUES (?, 0, 'y', 'y', 'close', 'y')",
        recent,
      ),
    ).rejects.toThrow("The moderation log cannot be changed.");
    const old = await logRow(MOD_LOG_MS + DAY_MS);
    await run("DELETE FROM mod_log WHERE id = ?", old);
    expect(await rows("SELECT id FROM mod_log WHERE id IN (?, ?)", recent, old)).toEqual([
      { id: recent },
    ]);
  });

  it("the log pages back, newest first, 50 rows at a time", async () => {
    const mod = await moderator("mira");
    for (let each = 0; each < 51; each++) await logRow(0);
    const latest = await read<{ id: number }[]>(await get("/api/mod/log", mod.cookie));
    expect(latest).toHaveLength(50);
    const ids = latest.map((entry) => entry.id);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
    const older = await read<{ id: number }[]>(
      await get(`/api/mod/log?before=${ids.at(-1) ?? 0}`, mod.cookie),
    );
    expect(older[0]?.id).toBeLessThan(ids.at(-1) ?? 0);
    expect(await problemOf(await get("/api/mod/log?before=x", mod.cookie))).toEqual([
      400,
      "malformed",
    ]);
    expect(await problemOf(await get("/api/mod/accounts/%E0%A4%A", mod.cookie))).toEqual([
      400,
      "malformed",
    ]);
  });

  it("the trigger's three years and MOD_LOG_MS are the same", async () => {
    const [trigger] = await rows<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'mod_log_kept'",
    );
    const [, years] = /unixepoch\(\) \* 1000 - (\d+)/.exec(trigger?.sql ?? "") ?? [];
    expect(Number(years)).toBe(MOD_LOG_MS);
  });

  it("granting and revoking a moderator by SQL is logged", async () => {
    const id = await account("mira");
    await run("INSERT INTO moderators (account_id, added_at) VALUES (?, ?)", id, Date.now());
    await run("DELETE FROM moderators WHERE account_id = ?", id);
    expect(
      await rows(
        "SELECT action, moderator_id, account_name FROM mod_log WHERE account_id = ? ORDER BY id",
        id,
      ),
    ).toEqual([
      { action: "grant", moderator_id: null, account_name: "mira" },
      { action: "revoke", moderator_id: null, account_name: "mira" },
    ]);
  });

  // Review: the cascade revoked a moderator after their account was gone, and logged no name.
  it("a moderator who deletes their account is logged as revoked, by name", async () => {
    const { cookie, id } = await moderator("mira");
    expect((await request("/api/account", { method: "DELETE", cookie })).status).toBe(204);
    expect(await rows("SELECT account_id FROM moderators WHERE account_id = ?", id)).toEqual([]);
    expect(
      await rows("SELECT action, account_name FROM mod_log WHERE account_id = ? ORDER BY id", id),
    ).toEqual([
      { action: "grant", account_name: "mira" },
      { action: "revoke", account_name: "mira" },
    ]);
  });

  it("deleting an account keeps its log rows", async () => {
    const mod = await moderator("mira");
    const keltz = await reported(1);
    await act(mod.cookie, { account: keltz.id, action: "close", term: "conduct" });
    await request("/api/account", { method: "DELETE", cookie: keltz.cookie });
    expect(await rows("SELECT id FROM accounts WHERE id = ?", keltz.id)).toEqual([]);
    expect(
      await rows("SELECT action, account_name FROM mod_log WHERE account_id = ?", keltz.id),
    ).toEqual([{ action: "close", account_name: "keltz" }]);
  });

  // Leaderboard plan, test 13: a scheduled run picks its job by its expression, so the run is the
  // daily trigger's, by SWEEP_CRON.
  it("the daily sweep deletes old resolved reports and old log rows, and nothing else", async () => {
    const keltz = await account("keltz");
    const ann = await account("ann");
    await fileReport(keltz, ann);
    await fileReport(keltz, await account("bob"));
    await run(
      "UPDATE reports SET resolved_at = ?, outcome = 'acted' WHERE rowid = (SELECT max(rowid) FROM reports)",
      Date.now() - 2 * YEAR,
    );
    const recent = await logRow(0);
    const old = await logRow(4 * YEAR);

    await worker.scheduled(createScheduledController({ cron: SWEEP_CRON }), env);

    expect(await rows("SELECT resolved_at FROM reports")).toEqual([{ resolved_at: null }]);
    expect(await rows("SELECT id FROM mod_log WHERE id IN (?, ?)", recent, old)).toEqual([
      { id: recent },
    ]);
  });
});
