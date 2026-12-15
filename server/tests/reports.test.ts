// Players' reports in workerd, with the migrations applied: games played through real rooms, and
// reports sent with the seat tokens the players drew.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
  finishedGame,
  moderator,
  read,
  report,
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

async function problemOf(response: Response): Promise<[number, unknown]> {
  return [response.status, (await read(response)).problem];
}

async function idOf(name: string): Promise<string> {
  const [row] = await rows<{ id: string }>("SELECT id FROM accounts WHERE name = ?", name);
  return row?.id ?? "";
}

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
