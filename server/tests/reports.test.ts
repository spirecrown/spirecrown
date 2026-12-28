// Players' reports in workerd, with the migrations applied: games played through real rooms, and
// reports sent with the seat tokens the players drew.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
  act,
  finishedGame,
  idOf,
  moderator,
  problemOf,
  read,
  report,
  reportName,
  request,
  rows,
  run,
  signUp,
  startedGame,
} from "./clients";
import { drawToken } from "./helpers";

const HOUR = 60 * 60 * 1000;

// D1 keeps its rows from one test to the next in a file: each test starts with no accounts, and so
// with no reports.
beforeEach(async () => {
  await env.DB.batch(
    ["accounts", "challenges", "retired_names"].map((table) =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

/** keltz, North, and ann, South, signed in, in a game keltz surrendered. */
async function keltzAndAnn() {
  const keltz = await signUp("keltz");
  const ann = await signUp("ann");
  const game = await finishedGame([keltz.cookie, ann.cookie]);
  const [, annToken = ""] = game.tokens;
  return { keltz, ann, game, annToken };
}

function sent(cookie: string) {
  return request("/api/reports", { method: "GET", cookie });
}

describe("reports", () => {
  it("a player reports a signed-in opponent, and the report holds the game", async () => {
    const { ann, game, annToken } = await keltzAndAnn();
    const response = await report(ann.cookie, {
      room: game.room,
      token: annToken,
      reason: "cheating",
      note: "Every move was the engine's first choice.",
    });
    expect(response.status).toBe(201);
    expect(await read(response)).toEqual({ reportedName: "keltz" });

    const stored = await rows<Record<string, string | null>>("SELECT * FROM reports");
    expect(stored).toHaveLength(1);
    const [row] = stored;
    expect(row).toMatchObject({
      reporter_id: await idOf("ann"),
      reported_id: await idOf("keltz"),
      reported_name: "keltz",
      reason: "cheating",
      room: game.room,
      resolved_at: null,
      outcome: null,
    });
    const snapshot = JSON.parse(row?.["game"] ?? "{}") as { record: unknown[]; names: unknown };
    expect(snapshot.record).toHaveLength(1);
    expect(snapshot.names).toEqual({ north: "keltz", south: "ann" });
  });

  it("a guest who signs up afterwards can still report the game", async () => {
    const keltz = await signUp("keltz");
    const game = await finishedGame([keltz.cookie, null]);
    const ann = await signUp("ann");
    const response = await report(ann.cookie, {
      room: game.room,
      token: game.tokens[1] ?? "",
      reason: "conduct",
    });
    expect(response.status).toBe(201);
  });

  it("a report needs an open account", async () => {
    const { ann, game, annToken } = await keltzAndAnn();
    const body = { room: game.room, token: annToken, reason: "conduct" };
    expect(await problemOf(await report(null, body))).toEqual([401, "signed-out"]);
    await run("UPDATE accounts SET closed_at = ? WHERE name = 'ann'", Date.now());
    expect(await problemOf(await report(ann.cookie, body))).toEqual([403, "closed"]);
  });

  it("a report is refused for a guest opponent, a wrong token, a gone room, and oneself", async () => {
    const ann = await signUp("ann");
    const guestGame = await finishedGame([null, ann.cookie]);
    const fromAnn = { room: guestGame.room, token: guestGame.tokens[1] ?? "", reason: "conduct" };
    expect(await problemOf(await report(ann.cookie, fromAnn))).toEqual([422, "guest"]);
    expect(await problemOf(await report(ann.cookie, { ...fromAnn, token: drawToken() }))).toEqual([
      403,
      "no-seat",
    ]);
    expect(await problemOf(await report(ann.cookie, { ...fromAnn, room: "0000000000" }))).toEqual([
      410,
      "gone",
    ]);

    const both = await finishedGame([ann.cookie, ann.cookie]);
    const self = { room: both.room, token: both.tokens[1] ?? "", reason: "conduct" };
    expect(await problemOf(await report(ann.cookie, self))).toEqual([422, "self"]);
  });

  it("a game not over can't be reported", async () => {
    const keltz = await signUp("keltz");
    const ann = await signUp("ann");
    const game = await startedGame(undefined, [{ Cookie: keltz.cookie }, { Cookie: ann.cookie }]);
    const body = { room: game.room, token: game.tokens[1] ?? "", reason: "conduct" };
    expect(await problemOf(await report(ann.cookie, body))).toEqual([409, "state"]);
    expect(await rows("SELECT * FROM reports")).toEqual([]);
  });

  it("a player who deleted their account since the game can't be reported", async () => {
    const { ann, game, annToken } = await keltzAndAnn();
    await run("DELETE FROM accounts WHERE name = 'keltz'");
    const body = { room: game.room, token: annToken, reason: "conduct" };
    expect(await problemOf(await report(ann.cookie, body))).toEqual([404, "not-found"]);
    expect(await rows("SELECT id FROM reports")).toEqual([]);
  });

  it("one report per game and reported player", async () => {
    const { ann, game, annToken } = await keltzAndAnn();
    const body = { room: game.room, token: annToken, reason: "conduct" };
    expect((await report(ann.cookie, body)).status).toBe(201);
    expect(await problemOf(await report(ann.cookie, body))).toEqual([409, "reported"]);
  });

  it("ten reports a day from one account, then reports-today", async () => {
    const { ann, game, annToken } = await keltzAndAnn();
    const [annId, keltzId] = [await idOf("ann"), await idOf("keltz")];
    for (let count = 0; count < 10; count++) {
      await run(
        `INSERT INTO reports (id, created_at, reporter_id, reported_id, reported_name, reason, note, room, game)
         VALUES (?, ?, ?, ?, 'keltz', 'conduct', '', ?, '{}')`,
        `report${count}`,
        Date.now() - HOUR,
        annId,
        keltzId,
        `room${count}`,
      );
    }
    const body = { room: game.room, token: annToken, reason: "conduct" };
    expect(await problemOf(await report(ann.cookie, body))).toEqual([429, "reports-today"]);
    await run("UPDATE reports SET created_at = ?", Date.now() - 25 * HOUR);
    expect((await report(ann.cookie, body)).status).toBe(201);
  });

  it("a reporter sees their reports' outcomes and never the action", async () => {
    const { ann, game, annToken } = await keltzAndAnn();
    await report(ann.cookie, { room: game.room, token: annToken, reason: "cheating" });
    const before = await sent(ann.cookie);
    expect(before.status).toBe(200);
    expect(await read(before)).toEqual([
      { at: expect.any(Number), reportedName: "keltz", reason: "cheating", outcome: null },
    ]);

    const mod = await moderator("mira");
    const closed = await request("/api/mod/actions", {
      cookie: mod.cookie,
      body: {
        account: await idOf("keltz"),
        action: "close",
        term: "fair-play",
        reason: "You played moves chosen by a program in several games.",
      },
    });
    expect(closed.status).toBe(200);
    const after = await (await sent(ann.cookie)).text();
    expect(JSON.parse(after)).toEqual([expect.objectContaining({ outcome: "acted" })]);
    expect(after).not.toMatch(/close/);
  });

  it("deleting the reporter keeps the report without them; deleting the reported erases its reports", async () => {
    const { keltz, ann, game, annToken } = await keltzAndAnn();
    await report(ann.cookie, { room: game.room, token: annToken, reason: "name" });
    // Signing up proved each account just now, so deleting needs no confirmation.
    expect((await request("/api/account", { method: "DELETE", cookie: ann.cookie })).status).toBe(
      204,
    );
    expect(await rows("SELECT reporter_id, reported_name FROM reports")).toEqual([
      { reporter_id: null, reported_name: "keltz" },
    ]);
    expect((await request("/api/account", { method: "DELETE", cookie: keltz.cookie })).status).toBe(
      204,
    );
    expect(await rows("SELECT id FROM reports WHERE reported_name = 'keltz'")).toEqual([]);
  });
});

// Reports sent from a profile, which name an account and no game. Each test names the test of the
// profiles plan it is.
describe("name reports", () => {
  /** A report stored by SQL, from mira about keltz, with this room and game, or neither. */
  async function stored(reason: string, room: string | null, game: string | null) {
    return run(
      `INSERT INTO reports (id, created_at, reporter_id, reported_id, reported_name, reason, note, room, game)
       VALUES (?, ?, ?, ?, 'keltz', ?, '', ?, ?)`,
      `report${Math.random()}`,
      Date.now() - HOUR,
      await idOf("mira"),
      await idOf("keltz"),
      reason,
      room,
      game,
    );
  }

  // Plan, test 19. The name in the address may be in any case; the report keeps it as spelled.
  it("a signed-in player reports a name from a profile, and the report names no game", async () => {
    await signUp("keltz");
    const mira = await signUp("mira");
    const response = await reportName(mira.cookie, "KELTZ", "It pretends to be someone else.");
    expect(response.status).toBe(201);
    expect(await read(response)).toEqual({ reportedName: "keltz" });

    expect(await rows("SELECT * FROM reports")).toEqual([
      {
        id: expect.any(String) as string,
        created_at: expect.any(Number) as number,
        reporter_id: await idOf("mira"),
        reported_id: await idOf("keltz"),
        reported_name: "keltz",
        reason: "name",
        note: "It pretends to be someone else.",
        room: null,
        game: null,
        resolved_at: null,
        outcome: null,
      },
    ]);
  });

  // Plan, test 20. One stays open per reporter and player, so a second is refused until a
  // moderator has resolved the first. keltz has sent none, so nine by SQL make his next the tenth.
  it("a name report: one open per reporter and player, not oneself, not no one, and counted in the day's ten", async () => {
    const keltz = await signUp("keltz");
    const mira = await signUp("mira");
    await signUp("ann");
    expect((await reportName(mira.cookie, "keltz")).status).toBe(201);
    expect(await problemOf(await reportName(mira.cookie, "Keltz"))).toEqual([409, "reported"]);
    const mod = await moderator("wren");
    const dismissed = await act(mod.cookie, { account: await idOf("keltz"), action: "dismiss" });
    expect(dismissed.status).toBe(200);
    expect((await reportName(mira.cookie, "keltz")).status).toBe(201);
    expect(await rows("SELECT outcome FROM reports ORDER BY rowid")).toEqual([
      { outcome: "dismissed" },
      { outcome: null },
    ]);

    expect(await problemOf(await reportName(keltz.cookie, "KELTZ"))).toEqual([422, "self"]);
    expect(await problemOf(await reportName(keltz.cookie, "nobody"))).toEqual([404, "not-found"]);
    expect(await problemOf(await reportName(keltz.cookie, "k"))).toEqual([404, "not-found"]);
    expect(await problemOf(await reportName(null, "keltz"))).toEqual([401, "signed-out"]);
    expect(await rows("SELECT id FROM reports WHERE reporter_id = ?", await idOf("keltz"))).toEqual(
      [],
    );

    for (let count = 0; count < 9; count++) {
      await run(
        `INSERT INTO reports (id, created_at, reporter_id, reported_id, reported_name, reason, note, room, game)
         VALUES (?, ?, ?, ?, 'mira', 'conduct', '', ?, '{}')`,
        `report${count}`,
        Date.now() - HOUR,
        await idOf("keltz"),
        await idOf("mira"),
        `room${count}`,
      );
    }
    expect((await reportName(keltz.cookie, "mira")).status).toBe(201);
    expect(await problemOf(await reportName(keltz.cookie, "ann"))).toEqual([429, "reports-today"]);
  });

  // Plan, test 21. The checks are the migration's: room and game are null together, and only a
  // name report has neither.
  it("the reports table takes null room and game together, and only for a name", async () => {
    await signUp("keltz");
    await signUp("mira");
    const refused = /CHECK constraint failed/;
    await expect(stored("name", null, "{}")).rejects.toThrow(refused);
    await expect(stored("name", "k7m2q9xr4t", null)).rejects.toThrow(refused);
    await expect(stored("conduct", null, null)).rejects.toThrow(refused);
    await stored("name", null, null);
    await stored("conduct", "k7m2q9xr4t", "{}");
    expect(await rows("SELECT reason, room, game FROM reports ORDER BY rowid")).toEqual([
      { reason: "name", room: null, game: null },
      { reason: "conduct", room: "k7m2q9xr4t", game: "{}" },
    ]);
  });
});
