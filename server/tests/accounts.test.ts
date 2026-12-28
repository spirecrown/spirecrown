// The account routes in workerd, with the migrations applied and a software passkey that signs
// with real ES256 keys, so the server's WebAuthn checks run as they would for a phone's.
import { env, exports } from "cloudflare:workers";
import {
  createExecutionContext,
  createScheduledController,
  runInDurableObject,
} from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { versioned } from "@spirecrown/protocol/version";
import { TEAM } from "../../protocol/tests/helpers";
import { ACCOUNT_ROUTES } from "../src/accounts";
import { SWEEP_CRON } from "../src/limits";
import worker from "../src/worker";
import { softPasskey } from "./authenticator";
import type { SoftPasskey } from "./authenticator";
import {
  createRoom,
  MINUTE_LIMITED,
  newAddress,
  open,
  openWatcher,
  ORIGIN,
  optionsFrom,
  problemOf,
  read,
  request,
  rows,
  run,
  signIn,
  signInResponse,
  signUp,
  signUpResponse,
  startedGame,
  watchUpgrade,
  withSession,
} from "./clients";
import { drawToken } from "./helpers";

const MINUTE = 60 * 1000;

// D1 keeps its rows from one test to the next in a file: each test starts with no accounts.
beforeEach(async () => {
  await env.DB.batch(
    ["accounts", "challenges", "retired_names"].map((table) =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

type Creation = Parameters<SoftPasskey["create"]>[0];
type Assertion = Parameters<SoftPasskey["get"]>[0];

function account(cookie: string | null) {
  return request("/api/account", { method: "GET", cookie });
}

async function view(cookie: string) {
  const response = await account(cookie);
  expect(response.status).toBe(200);
  return read<{
    name: string;
    passkeys: { id: string; synced: boolean; usedAt: number | null }[];
    codesLeft: number;
    fresh: boolean;
  }>(response);
}

function nameCheck(name: string, headers: Record<string, string> = {}) {
  return request("/api/accounts/name", { body: { name }, headers });
}

/** Makes every session of the account stale: its last proof six minutes ago. */
function stale() {
  return run("UPDATE sessions SET verified_at = verified_at - ?", 6 * MINUTE);
}

/** Confirms with the passkey, so the session is fresh again. */
async function confirm(cookie: string, passkey: SoftPasskey) {
  const { challenge, options } = await optionsFrom<Assertion>("/api/account/confirm/options", {
    cookie,
  });
  const response = await request("/api/account/confirm", {
    cookie,
    body: { challenge, response: await passkey.get(options) },
  });
  expect(response.status).toBe(200);
  expect((await read(response)).fresh).toBe(true);
}

/** The PKCE `S256` challenge of a verifier. */
async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/** A bearer token through the app hand-off, for the session behind this cookie. */
async function appToken(cookie: string): Promise<string> {
  const verifier = "v".repeat(43);
  const coded = await request("/api/app/code", {
    cookie,
    body: { challenge: await s256(verifier) },
  });
  const { code } = await read<{ code: string }>(coded);
  const response = await request("/api/app/token", { body: { code, verifier } });
  return (await read<{ token: string }>(response)).token;
}

describe("making an account", () => {
  it("sign-up makes the account and its passkey, signs in, and shows ten codes once", async () => {
    const { response, body, cookie, codes } = await signUp("keltz");
    expect(response.status).toBe(201);
    expect(body.name).toBe("keltz");
    expect(codes).toHaveLength(10);
    const token = cookie.split("=")[1] ?? "";
    expect(response.headers.get("Set-Cookie")).toBe(
      `__Host-session=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000`,
    );

    const shown = await view(cookie);
    expect(shown.name).toBe("keltz");
    expect(shown.passkeys).toHaveLength(1);
    expect(shown.passkeys[0]).toMatchObject({ synced: true, usedAt: null });
    expect(shown).toMatchObject({ codesLeft: 10, fresh: true });

    const stored = JSON.stringify([
      await rows("SELECT * FROM recovery_codes"),
      await rows("SELECT * FROM sessions"),
    ]);
    expect(await rows("SELECT hash FROM recovery_codes")).toHaveLength(10);
    expect(await rows("SELECT hash FROM sessions")).toHaveLength(1);
    expect(stored).not.toContain(token);
    for (const code of codes) {
      expect(stored).not.toContain(code);
      expect(stored).not.toContain(code.replaceAll("-", "").toLowerCase());
    }
  });

  it("the name check says whether a name can be used", async () => {
    expect(await read(await nameCheck("keltz"))).toEqual({ problem: null });
    await signUp("keltz");
    for (const [name, problem] of [
      ["KELTZ", "taken"],
      ["KEItz", "taken"],
      ["keitz", null],
      ["admin", "unacceptable"],
      ["7up", "start"],
    ]) {
      const response = await nameCheck(name ?? "");
      expect(response.status).toBe(200);
      expect(await read(response)).toEqual({ problem });
    }
  });

  it("sign-up refuses a broken, unacceptable, or taken name, and a missing agreement", async () => {
    await signUp("keltz");
    const start = (name: string, terms = true) =>
      request("/api/sign-up/options", { body: { name, terms } });
    expect(await problemOf(await start("7up"))).toEqual([422, "start"]);
    expect(await problemOf(await start("admin"))).toEqual([422, "unacceptable"]);
    expect(await problemOf(await start("Keltz"))).toEqual([409, "taken"]);
    expect(await problemOf(await start("free_name", false))).toEqual([422, "terms"]);
  });

  it("a name taken between the options and the passkey is refused, and nothing is stored", async () => {
    const asked = await Promise.all(
      [0, 1, 2].map(() =>
        optionsFrom<Creation>("/api/sign-up/options", { body: { name: "same", terms: true } }),
      ),
    );
    const sent = await Promise.all(
      asked.map(async ({ challenge, options }) => ({
        challenge,
        response: await softPasskey().create(options),
        seats: [],
      })),
    );
    const first = await request("/api/sign-up", { body: sent[0] });
    expect(first.status).toBe(201);
    const second = await request("/api/sign-up", { body: sent[1] });
    expect(await problemOf(second)).toEqual([409, "taken"]);
    expect(await rows("SELECT id FROM accounts")).toHaveLength(1);
    expect(await rows("SELECT id FROM passkeys")).toHaveLength(1);
    expect(await rows("SELECT hash FROM recovery_codes")).toHaveLength(10);

    // Retired since the options, by the account's deletion, the name is still refused.
    const cookie = first.headers.get("Set-Cookie")?.split(";")[0] ?? "";
    expect((await request("/api/account", { method: "DELETE", cookie })).status).toBe(204);
    const third = await request("/api/sign-up", { body: sent[2] });
    expect(await problemOf(third)).toEqual([409, "taken"]);
    expect(await rows("SELECT id FROM accounts")).toHaveLength(0);
    expect(await rows("SELECT id FROM passkeys")).toHaveLength(0);
  });

  it("a sign-up challenge works once and lasts five minutes", async () => {
    const { challenge, options } = await optionsFrom<Creation>("/api/sign-up/options", {
      body: { name: "keltz", terms: true },
    });
    const body = { challenge, response: await softPasskey().create(options), seats: [] };
    expect((await request("/api/sign-up", { body })).status).toBe(201);
    expect(await problemOf(await request("/api/sign-up", { body }))).toEqual([410, "expired"]);

    const later = await optionsFrom<Creation>("/api/sign-up/options", {
      body: { name: "later", terms: true },
    });
    await run("UPDATE challenges SET expires_at = ?", Date.now() - 1);
    const response = await request("/api/sign-up", {
      body: {
        challenge: later.challenge,
        response: await softPasskey().create(later.options),
        seats: [],
      },
    });
    expect(await problemOf(response)).toEqual([410, "expired"]);
  });

  it("a passkey made for another origin or relying party is refused", async () => {
    for (const passkey of [
      softPasskey({ origin: "https://evil.example" }),
      softPasskey({ rpId: "evil.example" }),
    ]) {
      expect(await problemOf(await signUpResponse("keltz", { passkey }))).toEqual([
        400,
        "unverified",
      ]);
    }
    expect(await rows("SELECT id FROM accounts")).toHaveLength(0);
  });
});

describe("signing in", () => {
  it("sign-in with a passkey finds its account without a name, and counts its use", async () => {
    const { passkey, cookie } = await signUp("keltz");
    const response = await signInResponse(passkey);
    expect(response.status).toBe(200);
    expect(await read(response)).toEqual({ name: "keltz" });
    const fresh = response.headers.get("Set-Cookie")?.split(";")[0];
    expect(fresh).toMatch(/^__Host-session=/);
    expect(fresh).not.toBe(cookie);
    const [stored] = await rows<{ counter: number; used_at: number | null }>(
      "SELECT counter, used_at FROM passkeys",
    );
    expect(stored?.counter).toBe(1);
    expect(stored?.used_at).toEqual(expect.any(Number));
    expect((await view(cookie)).passkeys[0]?.usedAt).toEqual(expect.any(Number));
  });

  it("sign-in with a passkey the server doesn't know answers unknown-passkey with its id", async () => {
    await signUp("keltz");
    const stranger = softPasskey();
    const response = await signInResponse(stranger);
    expect(response.status).toBe(401);
    expect(await read(response)).toEqual({ problem: "unknown-passkey", id: stranger.id });
  });

  it("a recovery code signs in once, fresh, and is used up", async () => {
    const { codes } = await signUp("keltz");
    const [code = "", other = ""] = codes;
    const response = await request("/api/sign-in/recovery", { body: { code } });
    expect(response.status).toBe(200);
    expect(await read(response.clone())).toEqual({ name: "keltz", codesLeft: 9 });
    const cookie = response.headers.get("Set-Cookie")?.split(";")[0] ?? "";
    expect((await view(cookie)).fresh).toBe(true);

    const again = await request("/api/sign-in/recovery", { body: { code } });
    expect(await problemOf(again)).toEqual([401, "wrong-code"]);
    const typed = other.toLowerCase().replaceAll("-", " ");
    const loose = await request("/api/sign-in/recovery", { body: { code: typed } });
    expect(loose.status).toBe(200);
  });

  it("a session lasts 30 days", async () => {
    const { cookie } = await signUp("keltz");
    const [session] = await rows<{ created_at: number; expires_at: number }>(
      "SELECT created_at, expires_at FROM sessions",
    );
    expect((session?.expires_at ?? 0) - (session?.created_at ?? 0)).toBe(30 * 24 * 60 * MINUTE);
    await run("UPDATE sessions SET expires_at = ?", Date.now());
    const response = await account(cookie);
    expect(await problemOf(response.clone())).toEqual([401, "signed-out"]);
    expect(response.headers.get("Set-Cookie")).toBe(
      "__Host-session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0",
    );
  });

  it("over plain http the cookie is session, without Secure", async () => {
    const origin = "http://localhost:5173";
    const passkey = softPasskey({ rpId: "localhost", origin });
    const response = await signUpResponse("keltz", { passkey, origin });
    expect(response.status).toBe(201);
    expect(response.headers.get("Set-Cookie")).toMatch(
      /^session=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/,
    );
  });

  it("a bearer token works where the cookie does", async () => {
    const { cookie } = await signUp("keltz");
    const token = await appToken(cookie);
    const response = await request("/api/account", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(200);
    expect((await read(response)).name).toBe("keltz");
  });

  it("sign-out ends only this session, and signing out elsewhere ends the others", async () => {
    const { cookie: first, passkey } = await signUp("keltz");
    const second = await signIn(passkey);
    const out = await request("/api/sign-out", { cookie: first });
    expect(out.status).toBe(204);
    expect(out.headers.get("Set-Cookie")).toMatch(/^__Host-session=; .*Max-Age=0$/);
    expect((await account(first)).status).toBe(401);
    expect((await account(second)).status).toBe(200);

    const third = await signIn(passkey);
    expect((await request("/api/sign-out/others", { cookie: third })).status).toBe(204);
    expect((await account(second)).status).toBe(401);
    expect((await account(third)).status).toBe(200);
    expect(await rows("SELECT hash FROM sessions")).toHaveLength(1);
  });
});

describe("the account page's changes", () => {
  it("adding a passkey excludes the account's passkeys and adds a second", async () => {
    const { cookie, passkey } = await signUp("keltz");
    const { challenge, options } = await optionsFrom<Creation>("/api/account/passkeys/options", {
      cookie,
    });
    expect(options.excludeCredentials?.map(({ id }) => id)).toEqual([passkey.id]);
    const key = softPasskey({ synced: false });
    const response = await request("/api/account/passkeys", {
      cookie,
      body: { challenge, response: await key.create(options) },
    });
    expect(response.status).toBe(201);
    const { passkeys } = await read<{ passkeys: { id: string; synced: boolean }[] }>(response);
    expect(passkeys).toEqual([
      expect.objectContaining({ id: passkey.id, synced: true }),
      expect.objectContaining({ id: key.id, synced: false }),
    ]);
    expect(await signIn(key)).toMatch(/^__Host-session=/);
  });

  it("removing a passkey needs a fresh session and never removes the last", async () => {
    const { cookie, passkey } = await signUp("keltz");
    const { challenge, options } = await optionsFrom<Creation>("/api/account/passkeys/options", {
      cookie,
    });
    const key = softPasskey();
    await request("/api/account/passkeys", {
      cookie,
      body: { challenge, response: await key.create(options) },
    });
    const remove = (id: string) =>
      request(`/api/account/passkeys/${encodeURIComponent(id)}`, { method: "DELETE", cookie });

    await stale();
    expect(await problemOf(await remove(passkey.id))).toEqual([403, "confirm"]);
    await confirm(cookie, passkey);
    const removed = await remove(passkey.id);
    expect(removed.status).toBe(200);
    const { passkeys } = await read<{ passkeys: { id: string }[] }>(removed);
    expect(passkeys.map(({ id }) => id)).toEqual([key.id]);
    expect(await problemOf(await remove(key.id))).toEqual([409, "last-passkey"]);
    const broken = request("/api/account/passkeys/%E0%A4%A", { method: "DELETE", cookie });
    expect(await problemOf(await broken)).toEqual([400, "malformed"]);
    expect((await signInResponse(passkey)).status).toBe(401);
  });

  it("new codes need a fresh session and replace the old", async () => {
    const { cookie, passkey, codes } = await signUp("keltz");
    await stale();
    const renew = () => request("/api/account/codes", { cookie });
    expect(await problemOf(await renew())).toEqual([403, "confirm"]);
    await confirm(cookie, passkey);
    const renewed = await renew();
    expect(renewed.status).toBe(200);
    const fresh = (await read<{ codes: string[] }>(renewed)).codes;
    expect(fresh).toHaveLength(10);
    expect(fresh).not.toContain(codes[0]);
    const old = await request("/api/sign-in/recovery", { body: { code: codes[0] } });
    expect(await problemOf(old)).toEqual([401, "wrong-code"]);
    expect((await view(cookie)).codesLeft).toBe(10);
  });

  it("deleting the account needs a fresh session, erases every row, signs out everywhere, and retires the name", async () => {
    const { cookie, passkey } = await signUp("keltz");
    const other = await signIn(passkey);
    await request("/api/app/code", { cookie, body: { challenge: await s256("v".repeat(43)) } });
    await request("/api/account/confirm/options", { cookie });
    await stale();
    const remove = () => request("/api/account", { method: "DELETE", cookie });
    expect(await problemOf(await remove())).toEqual([403, "confirm"]);
    await confirm(cookie, passkey);
    await request("/api/account/confirm/options", { cookie });

    const removed = await remove();
    expect(removed.status).toBe(204);
    expect(removed.headers.get("Set-Cookie")).toMatch(/^__Host-session=; .*Max-Age=0$/);
    for (const table of ["accounts", "passkeys", "recovery_codes", "sessions", "app_codes"]) {
      expect(await rows(`SELECT * FROM ${table}`), table).toHaveLength(0);
    }
    expect(await rows("SELECT * FROM challenges WHERE account_id IS NOT NULL")).toHaveLength(0);
    expect(await rows("SELECT name_key, look_key FROM retired_names")).toEqual([
      { name_key: "keltz", look_key: "keltz" },
    ]);
    expect((await account(other)).status).toBe(401);
    for (const name of ["Keltz", "KEItz"]) {
      expect(await read(await nameCheck(name)), name).toEqual({ problem: "taken" });
    }
    expect(await read(await signInResponse(passkey))).toMatchObject({
      problem: "unknown-passkey",
    });
  });
});

describe("guarding the routes", () => {
  it("every route that reads a body refuses one that isn't its own", async () => {
    const { cookie } = await signUp("keltz");
    for (const path of [
      "/api/accounts/name",
      "/api/sign-up/options",
      "/api/sign-up",
      "/api/sign-in",
      "/api/sign-in/recovery",
      "/api/account/confirm",
      "/api/account/passkeys",
      "/api/app/code",
      "/api/app/token",
    ]) {
      const response = await request(path, { cookie, body: { stray: true } });
      expect(await problemOf(response), path).toEqual([400, "malformed"]);
    }
  });

  it("confirming with another account's passkey is refused unverified", async () => {
    const { cookie } = await signUp("keltz");
    const { passkey } = await signUp("other");
    const { challenge, options } = await optionsFrom<Assertion>("/api/account/confirm/options", {
      cookie,
    });
    const response = await request("/api/account/confirm", {
      cookie,
      body: { challenge, response: await passkey.get(options) },
    });
    expect(await problemOf(response)).toEqual([400, "unverified"]);
  });

  it("account requests from another origin, without JSON, or too big are refused", async () => {
    const evil = await request("/api/accounts/name", {
      body: { name: "keltz" },
      headers: { Origin: "https://evil.example" },
    });
    expect(evil.status).toBe(403);
    const plain = await request("/api/accounts/name", {
      body: { name: "keltz" },
      headers: { "Content-Type": "text/plain" },
    });
    expect(plain.status).toBe(415);
    const big = await request("/api/accounts/name", { body: { name: "k".repeat(9 * 1024) } });
    expect(big.status).toBe(413);
    // A body sent without its length, which would never end, is refused once it passes 8 KiB.
    const endless = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.enqueue(new Uint8Array(1024).fill(32)),
    });
    const streamed = await exports.default.fetch(versioned("/api/accounts/name", ORIGIN), {
      method: "POST",
      headers: withSession(null),
      body: endless,
    });
    expect(streamed.status).toBe(413);
    expect(await problemOf(await account(null))).toEqual([401, "signed-out"]);
    expect(
      (await request("/api/accounts/name", { body: { name: "keltz", extra: true } })).status,
    ).toBe(400);
  });

  it("the 31st account request in a minute from one address gets 429", MINUTE_LIMITED, async () => {
    const address = { "cf-connecting-ip": newAddress() };
    for (let count = 0; count < 30; count++) {
      expect((await nameCheck(`keltz${count}`, address)).status).toBe(200);
    }
    expect(await problemOf(await nameCheck("keltz", address))).toEqual([429, "rate"]);
    expect((await nameCheck("keltz")).status).toBe(200);
  });

  it("the app hand-off gives a bearer token once, for the right verifier", async () => {
    const { cookie } = await signUp("keltz");
    const verifier = "v".repeat(43);
    const code = async () => {
      const response = await request("/api/app/code", {
        cookie,
        body: { challenge: await s256(verifier) },
      });
      expect(response.status).toBe(200);
      return (await read<{ code: string }>(response)).code;
    };
    const exchange = (body: object) => request("/api/app/token", { body });

    const first = await code();
    const wrong = await exchange({ code: first, verifier: "w".repeat(43) });
    expect(await problemOf(wrong)).toEqual([401, "wrong-code"]);
    const right = await exchange({ code: first, verifier });
    expect(right.status).toBe(200);
    expect(await read(right)).toEqual({
      token: expect.stringMatching(/^[\w-]{43}$/),
      name: "keltz",
    });
    expect(await problemOf(await exchange({ code: first, verifier }))).toEqual([401, "wrong-code"]);

    const late = await code();
    await run("UPDATE app_codes SET expires_at = ?", Date.now() - 1);
    expect(await problemOf(await exchange({ code: late, verifier }))).toEqual([401, "wrong-code"]);
    expect((await request("/api/app/code", { body: { challenge: "c".repeat(43) } })).status).toBe(
      401,
    );
  });

  it("the app hand-off needs a fresh session, and the app's session is no fresher and no longer", async () => {
    const { cookie, passkey } = await signUp("keltz");
    await stale();
    const challenge = await s256("v".repeat(43));
    const asked = await request("/api/app/code", { cookie, body: { challenge } });
    expect(await problemOf(asked)).toEqual([403, "confirm"]);

    await confirm(cookie, passkey);
    const bearer = { Authorization: `Bearer ${await appToken(cookie)}` };
    const sessions = await rows<{ verified_at: number; expires_at: number }>(
      "SELECT verified_at, expires_at FROM sessions ORDER BY created_at, rowid",
    );
    expect(sessions).toHaveLength(2);
    const [page, app] = sessions;
    expect(app?.verified_at).toBe(page?.verified_at);
    expect(app?.expires_at).toBe((page?.verified_at ?? 0) + 30 * 24 * 60 * MINUTE);

    // Stale again, the app's token can neither delete nor hand itself a fresh token.
    await stale();
    const remove = await request("/api/account", { method: "DELETE", headers: bearer });
    expect(await problemOf(remove)).toEqual([403, "confirm"]);
    const renewed = await request("/api/app/code", { headers: bearer, body: { challenge } });
    expect(await problemOf(renewed)).toEqual([403, "confirm"]);
    expect(await rows("SELECT id FROM accounts")).toHaveLength(1);
  });

  it("a ceremony from an app shell's origin is refused origin", async () => {
    const origin = "tauri://localhost";
    const shell = { ...env, ORIGINS: `${env.ORIGINS},${origin}` };
    const response = await worker.fetch(
      new Request(versioned("/api/sign-in/options", ORIGIN), {
        method: "POST",
        headers: withSession(null, origin),
        body: "{}",
      }),
      shell,
      createExecutionContext(),
    );
    expect(await problemOf(response)).toEqual([403, "origin"]);
    // The same request from an origin ORIGINS doesn't name is refused before any ceremony.
    const stranger = await request("/api/sign-in/options", {
      headers: { Origin: "https://evil.example" },
    });
    expect(stranger.status).toBe(403);
  });

  it("an app's page, on another allowed origin, reads and deletes its account with its bearer token", async () => {
    const { cookie } = await signUp("keltz");
    const app = "tauri://localhost";
    const bearer = { Authorization: `Bearer ${await appToken(cookie)}` };
    const send = (method: string, path: string, headers: Record<string, string> = {}) =>
      exports.default.fetch(versioned(path, ORIGIN), {
        method,
        headers: { Origin: app, "cf-connecting-ip": newAddress(), ...headers },
      });

    for (const [path, methods] of [
      ["/api/account", "GET, DELETE"],
      ["/api/account/passkeys/abc", "DELETE"],
      ["/api/sign-out", "POST"],
    ] as const) {
      const allowed = await send("OPTIONS", path, {
        "Access-Control-Request-Method": "DELETE",
        "Access-Control-Request-Headers": "authorization",
      });
      expect(allowed.status, path).toBe(204);
      expect(Object.fromEntries(allowed.headers), path).toMatchObject({
        "access-control-allow-origin": app,
        "access-control-allow-methods": methods,
        "access-control-allow-headers": "Content-Type, Authorization",
      });
    }
    const refused = await exports.default.fetch(versioned("/api/account", ORIGIN), {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    });
    expect(refused.status).toBe(403);

    const shown = await send("GET", "/api/account", bearer);
    expect(shown.status).toBe(200);
    expect(shown.headers.get("access-control-allow-origin")).toBe(app);
    expect((await read(shown)).name).toBe("keltz");
    const deleted = await send("DELETE", "/api/account", bearer);
    expect(deleted.status).toBe(204);
    expect(deleted.headers.get("access-control-allow-origin")).toBe(app);
    expect(await rows("SELECT id FROM accounts")).toHaveLength(0);
  });

  it("a closed account can read its account, sign out, confirm, and delete, and nothing else", async () => {
    const { cookie } = await signUp("keltz");
    await run("UPDATE accounts SET closed_at = ?", Date.now());
    const open = [
      "GET /api/account",
      "POST /api/sign-out/others",
      "POST /api/account/confirm/options",
      "POST /api/account/confirm",
      "DELETE /api/account",
    ];
    const needing = Object.entries(ACCOUNT_ROUTES)
      .filter(([, route]) => route.needs)
      .map(([key]) => key);
    // Deleting goes last, since it ends the account.
    const last = "DELETE /api/account";
    for (const key of [...needing.filter((each) => each !== last), last]) {
      const [method = "", path = ""] = key.split(" ");
      const response = await request(path.replace(":id", "x"), { method, cookie });
      const closed = response.status === 403 && (await read(response)).problem === "closed";
      expect(closed, key).toBe(!open.includes(key));
    }
  });

  // Leaderboard plan, test 13: a scheduled run picks its job by its expression, so the run is the
  // daily trigger's, by SWEEP_CRON.
  it("the daily sweep deletes expired sessions, challenges, and app codes, and nothing else", async () => {
    const { cookie } = await signUp("keltz");
    await signIn((await signUp("other")).passkey);
    await request("/api/sign-in/options");
    await request("/api/sign-in/options");
    await request("/api/app/code", { cookie, body: { challenge: await s256("v".repeat(43)) } });
    await request("/api/app/code", { cookie, body: { challenge: await s256("v".repeat(43)) } });
    const past = Date.now() - 1;
    for (const table of ["sessions", "challenges", "app_codes"]) {
      await run(
        `UPDATE ${table} SET expires_at = ? WHERE rowid = (SELECT max(rowid) FROM ${table})`,
        past,
      );
    }
    const before = await Promise.all(
      ["sessions", "challenges", "app_codes"].map((table) => rows(`SELECT * FROM ${table}`)),
    );

    await worker.scheduled(createScheduledController({ cron: SWEEP_CRON }), env);

    for (const [index, table] of ["sessions", "challenges", "app_codes"].entries()) {
      const left = await rows<{ expires_at: number }>(`SELECT * FROM ${table}`);
      expect(left, table).toHaveLength((before[index]?.length ?? 0) - 1);
      expect(
        left.every(({ expires_at }) => expires_at > past),
        table,
      ).toBe(true);
    }
    expect(await rows("SELECT id FROM accounts")).toHaveLength(2);
    expect(await rows("SELECT id FROM passkeys")).toHaveLength(2);
    expect((await view(cookie)).name).toBe("keltz");
  });
});

describe("names in games", () => {
  /** The next `room` message on this socket that has both seats taken. */
  async function full(client: Awaited<ReturnType<typeof open>>) {
    for (;;) {
      const room = await client.nextOfType("room");
      if (room.seats.north.taken && room.seats.south.taken) return room;
    }
  }

  /** Joins the room as a player whose socket's upgrade carried these headers. */
  async function seated(room: string, headers: Record<string, string> = {}) {
    const client = await open(room, headers);
    client.send({ type: "hello", token: null });
    await client.nextOfType("room");
    const token = drawToken();
    client.send({ type: "join", team: TEAM, token });
    return { client, token, joined: await client.nextOfType("room") };
  }

  it("a signed-in player's seat shows their name to the opponent and spectators", async () => {
    const { cookie } = await signUp("keltz");
    const room = await createRoom();
    await seated(room, { Cookie: cookie });
    const watcher = await openWatcher(room);
    await watcher.nextOfType("room");
    const guest = await seated(room);
    for (const heard of [guest.joined, await full(watcher)]) {
      expect(heard.seats.north.name).toBe("keltz");
      expect(heard.seats.south.name).toBeNull();
    }
  });

  it("a client's own Spirecrown-Account header is ignored", async () => {
    const room = await createRoom();
    const forged = await seated(room, {
      "Spirecrown-Account": JSON.stringify({ id: "x", name: "forged" }),
    });
    forged.client.send({ type: "hello", token: forged.token });
    expect((await forged.client.nextOfType("room")).seats.north.name).toBeNull();
    // A spectator's never reaches the room, even one that isn't JSON.
    const watched = await watchUpgrade(room, newAddress(), { "Spirecrown-Account": "{" });
    expect(watched.status).toBe(101);
    watched.webSocket?.accept();
    watched.webSocket?.close();
  });

  it("an expired session joins a room as a guest", async () => {
    const { cookie } = await signUp("keltz");
    await run("UPDATE sessions SET expires_at = ?", Date.now());
    const room = await createRoom();
    const late = await seated(room, { Cookie: cookie });
    late.client.send({ type: "hello", token: late.token });
    const heard = await late.client.nextOfType("room");
    expect(heard.seats.north).toMatchObject({ taken: true, name: null });
  });

  it("sign-up claims the guest's seats in open rooms and leaves the rest", async () => {
    const a = await startedGame();
    const gone = { room: "0000000000", token: drawToken() };
    const { cookie: owner } = await signUp("owner");
    const c = await createRoom();
    const held = await seated(c, { Cookie: owner });

    const { claimed } = await signUp("keltz", {
      seats: [{ room: a.room, token: a.tokens[0] ?? "" }, gone, { room: c, token: held.token }],
    });
    expect(claimed).toBe(1);
    expect((await a.players.south.nextOfType("room")).seats.north.name).toBe("keltz");
    const stored = await runInDurableObject(
      env.ROOMS.get(env.ROOMS.idFromName(c)),
      (_instance, state) =>
        state.storage.get<{ seats: { north: { account: { name: string } } } }>("room"),
    );
    expect(stored?.seats.north.account.name).toBe("owner");
  });
});
