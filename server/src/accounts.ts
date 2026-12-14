// The account routes: sign-up, sign-in by passkey or recovery code, the account page's changes,
// and the app shells' hand-off, all in D1. A problem answers `{ problem }` with its status, but a
// body that isn't JSON or is too big, and a POST from an origin that isn't allowed, are refused as
// the Worker's other POSTs are.
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import {
  nameKeys,
  nameProblem,
  newId,
  newToken,
  parseAppCode,
  parseAppToken,
  parseCeremony,
  parseNameCheck,
  parseRecovery,
  parseSignUp,
  parseSignUpStart,
} from "@spirecrown/protocol";
import type {
  AccountProblem,
  AccountView,
  Ceremony,
  NameProblem,
  SignUp,
} from "@spirecrown/protocol";
import { ACCOUNT_BYTES, APP_CODE_MS } from "./limits";
import { unacceptable } from "./names";
import {
  checkCreation,
  checkRequest,
  creationOptions,
  issue,
  relyingParty,
  requestOptions,
  take,
} from "./passkeys";
import type { ChallengeRow, PasskeyRow, Purpose, RelyingParty } from "./passkeys";
import { hashOf, newCodes, normalizeCode, sha256 } from "./recovery";
import { allowedOrigin, jsonBody, withinLimit } from "./requests";
import type { Account } from "./room";
import { randomBytes } from "./rooms";
import {
  clearedCookie,
  endOthers,
  endSession,
  markFresh,
  sessionCookie,
  sessionOf,
  startSession,
} from "./sessions";
import type { Signed } from "./sessions";

/** An account's id: 26 Crockford base32 characters, also its WebAuthn user handle. */
const ACCOUNT_ID_LENGTH = 26;

/** What a route has to work with. `signed` and `rp` are there only for routes that ask for them. */
interface Context {
  request: Request;
  env: Env;
  db: D1Database;
  url: URL;
  now: number;
  body: string;
  readonly signed: Signed;
  readonly rp: RelyingParty;
}

interface Route {
  /** Counted against AUTH_LIMIT: the ceremonies, the name check, recovery, and the app token. */
  limited?: true;
  /** A session, or a fresh one, which proved itself in the last FRESH_MS. */
  needs?: "session" | "fresh";
  /** A WebAuthn ceremony, which needs the page's relying party. */
  ceremony?: true;
  handle(context: Context): Promise<Response>;
}

function answer(data: unknown, status = 200, cookie?: string): Response {
  return Response.json(data, { status, headers: cookie ? { "Set-Cookie": cookie } : {} });
}

function problem(status: number, refused: AccountProblem, more: object = {}): Response {
  return Response.json({ problem: refused, ...more }, { status });
}

function done(cookie?: string): Response {
  return new Response(null, { status: 204, headers: cookie ? { "Set-Cookie": cookie } : {} });
}

const malformed = () => problem(400, "malformed");

/** The account's WebAuthn user handle, its id's bytes, in base64url as the options carry it. */
function userIdOf(accountId: string): string {
  return isoBase64URL.fromUTF8String(accountId);
}

/** Whether an account, or a retired name, has either of this name's keys. */
async function nameTaken(db: D1Database, name: string): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 FROM accounts WHERE name_key = ?1 OR look_key = ?2
       UNION ALL SELECT 1 FROM retired_names WHERE name_key = ?1 OR look_key = ?2`,
    )
    .bind(...nameKeys(name))
    .first();
  return row !== null;
}

function nameOf(db: D1Database, accountId: string): Promise<string | null> {
  return db.prepare("SELECT name FROM accounts WHERE id = ?").bind(accountId).first<string>("name");
}

/** The first reason this name can't be used, or null: a rule, the word list, or another's key. */
async function nameUse(
  db: D1Database,
  name: string,
): Promise<NameProblem | "unacceptable" | "taken" | null> {
  const broken = nameProblem(name);
  if (broken) return broken;
  if (unacceptable(name)) return "unacceptable";
  return (await nameTaken(db, name)) ? "taken" : null;
}

function passkeysOf(db: D1Database, accountId: string): Promise<PasskeyRow[]> {
  return db
    .prepare("SELECT * FROM passkeys WHERE account_id = ? ORDER BY added_at, rowid")
    .bind(accountId)
    .all<PasskeyRow>()
    .then(({ results }) => results);
}

function passkeyById(db: D1Database, id: string): Promise<PasskeyRow | null> {
  return db.prepare("SELECT * FROM passkeys WHERE id = ?").bind(id).first<PasskeyRow>();
}

async function accountView(db: D1Database, signed: Signed, fresh = signed.fresh) {
  const { id, name } = signed.account;
  const [account, codes, passkeys] = await Promise.all([
    db.prepare("SELECT created_at FROM accounts WHERE id = ?").bind(id).first<number>("created_at"),
    codesLeft(db, id),
    passkeysOf(db, id),
  ]);
  const view: AccountView = {
    name,
    userId: userIdOf(id),
    createdAt: account ?? 0,
    passkeys: passkeys.map((each) => ({
      id: each.id,
      addedAt: each.added_at,
      usedAt: each.used_at,
      synced: each.synced === 1,
    })),
    codesLeft: codes,
    fresh,
  };
  return view;
}

async function codesLeft(db: D1Database, accountId: string): Promise<number> {
  const count = await db
    .prepare("SELECT count(*) AS count FROM recovery_codes WHERE account_id = ?")
    .bind(accountId)
    .first<number>("count");
  return count ?? 0;
}

/** A passkey checkCreation verified. */
type Made = NonNullable<Awaited<ReturnType<typeof checkCreation>>>;

/** The statement that stores a passkey checkCreation verified. */
function insertPasskey(
  db: D1Database,
  accountId: string,
  info: Made,
  now: number,
): D1PreparedStatement {
  const { id, publicKey, counter, transports } = info.credential;
  return db
    .prepare(
      "INSERT INTO passkeys (id, account_id, public_key, counter, transports, synced, added_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      id,
      accountId,
      publicKey,
      counter,
      JSON.stringify(transports ?? []),
      info.credentialBackedUp ? 1 : 0,
      now,
    );
}

/** Ten new codes for the account, and the statements that store their hashes. */
async function insertCodes(db: D1Database, accountId: string) {
  const { shown, hashes } = newCodes(randomBytes);
  const statement = db.prepare("INSERT INTO recovery_codes (hash, account_id) VALUES (?, ?)");
  const inserts = (await hashes).map((hash) => statement.bind(hash, accountId));
  return { shown, inserts };
}

/** Records a use of the passkey: its new counter and when. */
function usePasskey(db: D1Database, id: string, counter: number, now: number): Promise<unknown> {
  return db
    .prepare("UPDATE passkeys SET counter = ?, used_at = ? WHERE id = ?")
    .bind(counter, now, id)
    .run();
}

/** The ceremony's challenge, used up, or 410 `expired` if it ran out or is another account's. */
async function challengeOf(
  { db, now }: Context,
  body: Ceremony,
  purpose: Purpose,
  accountId?: string,
): Promise<ChallengeRow | Response> {
  const challenge = await take(db, body.challenge, purpose, now);
  return challenge === "expired" || challenge.account_id !== (accountId ?? null)
    ? problem(410, "expired")
    : challenge;
}

/**
 * The passkey a creation ceremony made, checked against the challenge, with the challenge, or the
 * problem: an expired challenge or a response that doesn't verify.
 */
async function madePasskey(
  context: Context,
  body: Ceremony,
  purpose: Purpose,
  accountId?: string,
): Promise<{ challenge: ChallengeRow; info: Made } | Response> {
  const challenge = await challengeOf(context, body, purpose, accountId);
  if (challenge instanceof Response) return challenge;
  const info = await checkCreation(context.rp, challenge.challenge, body.response);
  return info ? { challenge, info } : problem(400, "unverified");
}

/**
 * The passkey a request-ceremony used, checked against the challenge, or the problem: an expired
 * challenge, a passkey the server doesn't know (or, to confirm, not the account's), or a response
 * that doesn't verify. Its use is recorded.
 */
async function usedPasskey(
  context: Context,
  purpose: Purpose,
  accountId?: string,
): Promise<PasskeyRow | Response> {
  const body = parseCeremony(context.body);
  if (!body) return malformed();
  const { db, now, rp } = context;
  const challenge = await challengeOf(context, body, purpose, accountId);
  if (challenge instanceof Response) return challenge;
  const passkey = await passkeyById(db, body.response.id);
  if (!passkey) return problem(401, "unknown-passkey", { id: body.response.id });
  if (accountId && passkey.account_id !== accountId) return problem(400, "unverified");
  const counter = await checkRequest(rp, challenge.challenge, body.response, passkey);
  if (counter === null) return problem(400, "unverified");
  await usePasskey(db, passkey.id, counter, now);
  return passkey;
}

/** A session for the account, proved now, and the cookie that holds it. */
async function signIn(context: Context, accountId: string): Promise<string> {
  const token = await startSession(context.db, accountId, context.now, randomBytes);
  return sessionCookie(context.url, token);
}

/**
 * Puts the account on each seat a guest's token holds in a room still open. A room that is gone
 * answers false; one that fails is logged and skipped, since the account exists either way.
 */
async function claim(env: Env, seats: SignUp["seats"], account: Account): Promise<number> {
  const claims = await Promise.allSettled(
    seats.map(({ room, token }) => env.ROOMS.getByName(room).claim(token, account)),
  );
  for (const each of claims) if (each.status === "rejected") console.error(each.reason);
  return claims.filter((each) => each.status === "fulfilled" && each.value).length;
}

async function checkName(context: Context): Promise<Response> {
  const body = parseNameCheck(context.body);
  if (!body) return malformed();
  return answer({ problem: await nameUse(context.db, body.name) });
}

async function signUpOptions(context: Context): Promise<Response> {
  const body = parseSignUpStart(context.body);
  if (!body) return malformed();
  const { db, now, rp } = context;
  const refused = await nameUse(db, body.name);
  if (refused) return problem(refused === "taken" ? 409 : 422, refused);
  if (!body.terms) return problem(422, "terms");
  const account = { id: newId(randomBytes, ACCOUNT_ID_LENGTH), name: body.name };
  const options = await creationOptions(rp, account, []);
  const fields = { newId: account.id, name: account.name };
  return answer(await issue(db, "sign-up", options, fields, now, randomBytes));
}

async function signUp(context: Context): Promise<Response> {
  const body = parseSignUp(context.body);
  if (!body) return malformed();
  const made = await madePasskey(context, body, "sign-up");
  if (made instanceof Response) return made;
  const { challenge, info } = made;
  if (!challenge.new_id || !challenge.name) return problem(410, "expired");
  const { db, now, env } = context;
  const account = { id: challenge.new_id, name: challenge.name };
  const codes = await insertCodes(db, account.id);
  try {
    // A key retired since the options inserts no account, and the passkey's foreign key then
    // fails the batch, as another account's key fails it by a UNIQUE constraint.
    await db.batch([
      db
        .prepare(
          `INSERT INTO accounts (id, name, name_key, look_key, created_at) SELECT ?1, ?2, ?3, ?4, ?5
           WHERE NOT EXISTS (SELECT 1 FROM retired_names WHERE name_key = ?3 OR look_key = ?4)`,
        )
        .bind(account.id, account.name, ...nameKeys(account.name), now),
      insertPasskey(db, account.id, info, now),
      ...codes.inserts,
    ]);
  } catch (error) {
    // The batch stored nothing.
    if (/UNIQUE|FOREIGN KEY/.test(String(error))) return problem(409, "taken");
    throw error;
  }
  const cookie = await signIn(context, account.id);
  const claimed = await claim(env, body.seats, account);
  return answer({ name: account.name, codes: codes.shown, claimed }, 201, cookie);
}

async function signInOptions({ db, now, rp }: Context): Promise<Response> {
  return answer(await issue(db, "sign-in", await requestOptions(rp, []), {}, now, randomBytes));
}

async function signInWithPasskey(context: Context): Promise<Response> {
  const passkey = await usedPasskey(context, "sign-in");
  if (passkey instanceof Response) return passkey;
  const name = await nameOf(context.db, passkey.account_id);
  return answer({ name }, 200, await signIn(context, passkey.account_id));
}

async function signInWithCode(context: Context): Promise<Response> {
  const body = parseRecovery(context.body);
  if (!body) return malformed();
  const { db } = context;
  // Finding the code deletes it, so two uses at once race to one.
  const accountId = await db
    .prepare("DELETE FROM recovery_codes WHERE hash = ? RETURNING account_id")
    .bind(await hashOf(normalizeCode(body.code)))
    .first<string>("account_id");
  if (!accountId) return problem(401, "wrong-code");
  const [name, left] = await Promise.all([nameOf(db, accountId), codesLeft(db, accountId)]);
  return answer({ name, codesLeft: left }, 200, await signIn(context, accountId));
}

async function signOut({ db, request, url, now }: Context): Promise<Response> {
  const signed = await sessionOf(db, request, now);
  if (signed) await endSession(db, signed.hash);
  return done(clearedCookie(url));
}

async function signOutOthers({ db, signed }: Context): Promise<Response> {
  await endOthers(db, signed.account.id, signed.hash);
  return done();
}

async function showAccount({ db, signed }: Context): Promise<Response> {
  return answer(await accountView(db, signed));
}

async function confirmOptions({ db, now, rp, signed }: Context): Promise<Response> {
  const { id } = signed.account;
  const options = await requestOptions(rp, await passkeysOf(db, id));
  return answer(await issue(db, "confirm", options, { accountId: id }, now, randomBytes));
}

async function confirm(context: Context): Promise<Response> {
  const { db, now, signed } = context;
  const passkey = await usedPasskey(context, "confirm", signed.account.id);
  if (passkey instanceof Response) return passkey;
  await markFresh(db, signed.hash, now);
  return answer(await accountView(db, signed, true));
}

async function addOptions({ db, now, rp, signed }: Context): Promise<Response> {
  const { account } = signed;
  const options = await creationOptions(rp, account, await passkeysOf(db, account.id));
  return answer(await issue(db, "add", options, { accountId: account.id }, now, randomBytes));
}

async function addPasskey(context: Context): Promise<Response> {
  const body = parseCeremony(context.body);
  if (!body) return malformed();
  const { db, now, signed } = context;
  const made = await madePasskey(context, body, "add", signed.account.id);
  if (made instanceof Response) return made;
  await insertPasskey(db, signed.account.id, made.info, now).run();
  return answer(await accountView(db, signed), 201);
}

async function removePasskey({ db, url, signed }: Context): Promise<Response> {
  let id: string;
  try {
    id = decodeURIComponent(url.pathname.slice(PASSKEY_PATH.length));
  } catch {
    return malformed();
  }
  const { id: accountId } = signed.account;
  // One statement removes the passkey only while the account has another, so two removals at
  // once can't take the last.
  const { meta } = await db
    .prepare(
      `DELETE FROM passkeys WHERE id = ?1 AND account_id = ?2
       AND (SELECT count(*) FROM passkeys WHERE account_id = ?2) > 1`,
    )
    .bind(id, accountId)
    .run();
  if (meta.changes === 0 && (await passkeyById(db, id))?.account_id === accountId) {
    return problem(409, "last-passkey");
  }
  return answer(await accountView(db, signed));
}

async function renewCodes({ db, signed }: Context): Promise<Response> {
  const { id } = signed.account;
  const codes = await insertCodes(db, id);
  await db.batch([
    db.prepare("DELETE FROM recovery_codes WHERE account_id = ?").bind(id),
    ...codes.inserts,
  ]);
  return answer({ codes: codes.shown });
}

/** Erases the account and all it owns, by cascade, and retires its name's keys. */
async function deleteAccount({ db, url, signed }: Context): Promise<Response> {
  const { id } = signed.account;
  await db.batch([
    db
      .prepare(
        "INSERT OR IGNORE INTO retired_names SELECT name_key, look_key FROM accounts WHERE id = ?",
      )
      .bind(id),
    db.prepare("DELETE FROM accounts WHERE id = ?").bind(id),
  ]);
  return done(clearedCookie(url));
}

/**
 * A one-time code for an app's PKCE challenge. Only a fresh session may ask, and the app's session
 * keeps its proof, so a hand-off can't make a stale session fresh or outlast its 30 days.
 */
async function appCode({ db, body, now, signed }: Context): Promise<Response> {
  const parsed = parseAppCode(body);
  if (!parsed) return malformed();
  const code = newToken(randomBytes, 32);
  await db
    .prepare(
      "INSERT INTO app_codes (hash, account_id, challenge, verified_at, expires_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(
      await hashOf(code),
      signed.account.id,
      parsed.challenge,
      signed.verifiedAt,
      now + APP_CODE_MS,
    )
    .run();
  return answer({ code });
}

/** RFC 7636's S256: the verifier's SHA-256 in base64url. */
async function s256(verifier: string): Promise<string> {
  return isoBase64URL.fromBuffer(await sha256(verifier));
}

async function appToken({ db, body, now }: Context): Promise<Response> {
  const parsed = parseAppToken(body);
  if (!parsed) return malformed();
  // The code goes only with its own verifier, so a wrong one leaves it for the app.
  const coded = await db
    .prepare(
      "DELETE FROM app_codes WHERE hash = ? AND challenge = ? AND expires_at > ? RETURNING account_id, verified_at",
    )
    .bind(await hashOf(parsed.code), await s256(parsed.verifier), now)
    .first<{ account_id: string; verified_at: number }>();
  if (!coded) return problem(401, "wrong-code");
  const { account_id: accountId, verified_at: verifiedAt } = coded;
  const [token, name] = await Promise.all([
    startSession(db, accountId, now, randomBytes, verifiedAt),
    nameOf(db, accountId),
  ]);
  return answer({ token, name });
}

const PASSKEY_PATH = "/api/account/passkeys/";

const ROUTES: Record<string, Route> = {
  "POST /api/accounts/name": { limited: true, handle: checkName },
  "POST /api/sign-up/options": { limited: true, ceremony: true, handle: signUpOptions },
  "POST /api/sign-up": { limited: true, ceremony: true, handle: signUp },
  "POST /api/sign-in/options": { limited: true, ceremony: true, handle: signInOptions },
  "POST /api/sign-in": { limited: true, ceremony: true, handle: signInWithPasskey },
  "POST /api/sign-in/recovery": { limited: true, handle: signInWithCode },
  "POST /api/sign-out": { handle: signOut },
  "POST /api/sign-out/others": { needs: "session", handle: signOutOthers },
  "GET /api/account": { needs: "session", handle: showAccount },
  "DELETE /api/account": { needs: "fresh", handle: deleteAccount },
  "POST /api/account/confirm/options": {
    limited: true,
    ceremony: true,
    needs: "session",
    handle: confirmOptions,
  },
  "POST /api/account/confirm": { limited: true, ceremony: true, needs: "session", handle: confirm },
  "POST /api/account/passkeys/options": {
    limited: true,
    ceremony: true,
    needs: "session",
    handle: addOptions,
  },
  "POST /api/account/passkeys": {
    limited: true,
    ceremony: true,
    needs: "session",
    handle: addPasskey,
  },
  "DELETE /api/account/passkeys/:id": { needs: "fresh", handle: removePasskey },
  "POST /api/account/codes": { needs: "fresh", handle: renewCodes },
  "POST /api/app/code": { needs: "fresh", handle: appCode },
  "POST /api/app/token": { limited: true, handle: appToken },
};

/**
 * Answers an account route. Each checks, in order: a ceremony's relying party, AUTH_LIMIT, the
 * content type and size of a `POST`'s body, the session, and its freshness.
 */
async function serve(request: Request, env: Env, route: Route): Promise<Response> {
  const now = Date.now();
  const url = new URL(request.url);
  const rp = relyingParty(request, env);
  if (route.ceremony && !rp) return problem(403, "origin");
  if (route.limited && !(await withinLimit(env.AUTH_LIMIT, request))) return problem(429, "rate");
  const body = request.method === "POST" ? await jsonBody(request, ACCOUNT_BYTES) : "";
  if (body instanceof Response) return body;
  const db = env.DB;
  const signed = route.needs ? await sessionOf(db, request, now) : null;
  if (route.needs && !signed) return answer({ problem: "signed-out" }, 401, clearedCookie(url));
  if (route.needs === "fresh" && !signed?.fresh) return problem(403, "confirm");
  return route.handle({
    request,
    env,
    db,
    url,
    now,
    body,
    get signed() {
      if (!signed) throw new Error(`${request.method} ${url.pathname} asked for no session.`);
      return signed;
    },
    get rp() {
      if (!rp) throw new Error(`${request.method} ${url.pathname} is no ceremony.`);
      return rp;
    },
  });
}

/** The account routes that POST, by path, for the Worker's POSTS, which checks their Origin. */
export const ACCOUNT_POSTS = Object.fromEntries(
  Object.entries(ROUTES)
    .filter(([key]) => key.startsWith("POST "))
    .map(([key, route]) => [
      key.slice("POST ".length),
      (request: Request, env: Env) => serve(request, env, route),
    ]),
);

/** The key of a path in ROUTES: a passkey's own path stands for them all. */
function routePath(pathname: string): string {
  return pathname.startsWith(PASSKEY_PATH) ? `${PASSKEY_PATH}:id` : pathname;
}

/** The methods other than `POST` that an account route answers at this path. */
export function accountMethods(pathname: string): string[] {
  const path = routePath(pathname);
  return Object.keys(ROUTES).flatMap((key) => {
    const [method = "", at] = key.split(" ");
    return method !== "POST" && at === path ? [method] : [];
  });
}

/**
 * The answer to an account route that doesn't POST, or null for any other request: a `GET`, or a
 * `DELETE`, which only an allowed Origin may send (403).
 */
export function accountRoute(request: Request, env: Env): Promise<Response> | Response | null {
  const { pathname } = new URL(request.url);
  const { method } = request;
  const route = method === "POST" ? undefined : ROUTES[`${method} ${routePath(pathname)}`];
  if (!route) return null;
  if (method !== "GET" && !allowedOrigin(request, env)) return problem(403, "origin");
  return serve(request, env, route);
}

/** Deletes the expired sessions, challenges, and app codes; the Cron Trigger runs it daily. */
export async function sweep(db: D1Database, now: number): Promise<void> {
  await db.batch(
    ["sessions", "challenges", "app_codes"].map((table) =>
      db.prepare(`DELETE FROM ${table} WHERE expires_at <= ?`).bind(now),
    ),
  );
}
