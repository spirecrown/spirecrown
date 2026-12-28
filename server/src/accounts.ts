// The account routes: sign-up, sign-in by passkey or recovery code, the account page's changes,
// a new name after a moderator's reset, and the app shells' hand-off, all in D1. They go through
// routes.ts's pipeline.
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
import type { AccountView, Ceremony, NameProblem, SignedUp, SignUp } from "@spirecrown/protocol";
import { claimGames, deleteGamesOf } from "./archive";
import { sweepDaily } from "./daily";
import { APP_CODE_MS, MOD_LOG_MS, REPORT_KEEP_MS, SEAT_HASH_MS, TOMBSTONE_MS } from "./limits";
import { standingOf } from "./moderation";
import { unacceptable } from "./names";
import {
  checkCreation,
  checkRequest,
  creationOptions,
  issue,
  requestOptions,
  take,
} from "./passkeys";
import type { ChallengeRow, PasskeyRow, Purpose } from "./passkeys";
import { hashOf, newCodes, normalizeCode, sha256 } from "./recovery";
import type { Account } from "./room";
import { randomBytes } from "./rooms";
import { answer, done, malformed, problem } from "./routes";
import type { Context, Route } from "./routes";
import {
  clearedCookie,
  endOthers,
  endSession,
  markFresh,
  sessionCookie,
  sessionOf,
  startSession,
} from "./sessions";
import { sweepCancelled } from "./tournaments";

/**
 * An account's or a report's id: 26 Crockford base32 characters; an account's is its WebAuthn user
 * handle too.
 */
export const ID_LENGTH = 26;

/** The account's WebAuthn user handle, its id's bytes, in base64url as the options carry it. */
export function userIdOf(accountId: string): string {
  return isoBase64URL.fromUTF8String(accountId);
}

/** Whether an account, or a retired name, has either of this name's keys. */
export async function nameTaken(db: D1Database, name: string): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 FROM accounts WHERE name_key = ?1 OR look_key = ?2
       UNION ALL SELECT 1 FROM retired_names WHERE name_key = ?1 OR look_key = ?2`,
    )
    .bind(...nameKeys(name))
    .first();
  return row !== null;
}

/** The statement that retires the account's name keys, so no one can take the name again. */
export function retireName(db: D1Database, accountId: string): D1PreparedStatement {
  return db
    .prepare(
      "INSERT OR IGNORE INTO retired_names SELECT name_key, look_key FROM accounts WHERE id = ?",
    )
    .bind(accountId);
}

/**
 * The account this name finds, with these columns: the one whose first name key is the name's, so
 * that a name matches whatever its case but never by its lookalike key. Null for none, and for a
 * name no account could have.
 */
export function accountByName<T>(db: D1Database, name: string, columns: string): Promise<T | null> {
  if (nameProblem(name) !== null) return Promise.resolve(null);
  const [key] = nameKeys(name);
  return db.prepare(`SELECT ${columns} FROM accounts WHERE name_key = ?`).bind(key).first<T>();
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

export function passkeysOf(db: D1Database, accountId: string): Promise<PasskeyRow[]> {
  return db
    .prepare("SELECT * FROM passkeys WHERE account_id = ? ORDER BY added_at, rowid")
    .bind(accountId)
    .all<PasskeyRow>()
    .then(({ results }) => results);
}

function passkeyById(db: D1Database, id: string): Promise<PasskeyRow | null> {
  return db.prepare("SELECT * FROM passkeys WHERE id = ?").bind(id).first<PasskeyRow>();
}

/** The account as its own page shows it, its name as it is now. */
async function accountView({ db, signed, now }: Context, fresh = signed.fresh) {
  const { id } = signed.account;
  const [account, codes, passkeys, standing] = await Promise.all([
    db
      .prepare("SELECT name, created_at FROM accounts WHERE id = ?")
      .bind(id)
      .first<{ name: string; created_at: number }>(),
    codesLeft(db, id),
    passkeysOf(db, id),
    standingOf(db, id, now),
  ]);
  const view: AccountView = {
    name: account?.name ?? signed.account.name,
    userId: userIdOf(id),
    createdAt: account?.created_at ?? 0,
    passkeys: passkeys.map((each) => ({
      id: each.id,
      addedAt: each.added_at,
      usedAt: each.used_at,
      synced: each.synced === 1,
    })),
    codesLeft: codes,
    fresh,
    standing,
  };
  return view;
}

export async function codesLeft(db: D1Database, accountId: string): Promise<number> {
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
 * The passkey a request-ceremony used, checked against the challenge, and whether it verified its
 * user, or the problem: an expired challenge, a passkey the server doesn't know (or, to confirm,
 * not the account's), or a response that doesn't verify. Its use is recorded.
 */
export async function usedPasskey(
  context: Context,
  purpose: Purpose,
  accountId?: string,
): Promise<{ passkey: PasskeyRow; userVerified: boolean } | Response> {
  const body = parseCeremony(context.body);
  if (!body) return malformed();
  const { db, now, rp } = context;
  const challenge = await challengeOf(context, body, purpose, accountId);
  if (challenge instanceof Response) return challenge;
  const passkey = await passkeyById(db, body.response.id);
  if (!passkey) return problem(401, "unknown-passkey", { id: body.response.id });
  if (accountId && passkey.account_id !== accountId) return problem(400, "unverified");
  const checked = await checkRequest(rp, challenge.challenge, body.response, passkey);
  if (!checked) return problem(400, "unverified");
  await usePasskey(db, passkey.id, checked.counter, now);
  return { passkey, userVerified: checked.userVerified };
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

/** Keeps the seats' finished guest games with the account; a failure is logged and skipped. */
async function keep(db: D1Database, seats: SignUp["seats"], accountId: string): Promise<number> {
  try {
    return await claimGames(db, seats, accountId);
  } catch (error) {
    console.error(error);
    return 0;
  }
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
  const account = { id: newId(randomBytes, ID_LENGTH), name: body.name };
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
  // The archive's claim waits for the rooms': a room's claim writes its queued games, so a game
  // whose write was already on its way when the claim came is in the archive by then.
  const claimed = await claim(env, body.seats, account);
  const kept = await keep(db, body.seats, account.id);
  const signedUp: SignedUp = { name: account.name, codes: codes.shown, claimed, kept };
  return answer(signedUp, 201, cookie);
}

async function signInOptions({ db, now, rp }: Context): Promise<Response> {
  return answer(await issue(db, "sign-in", await requestOptions(rp, []), {}, now, randomBytes));
}

async function signInWithPasskey(context: Context): Promise<Response> {
  const used = await usedPasskey(context, "sign-in");
  if (used instanceof Response) return used;
  const accountId = used.passkey.account_id;
  const name = await nameOf(context.db, accountId);
  return answer({ name }, 200, await signIn(context, accountId));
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

async function showAccount(context: Context): Promise<Response> {
  return answer(await accountView(context));
}

/**
 * The options that prove the signed-in player again with one of the account's passkeys; a
 * moderator's require user verification.
 */
export async function confirmOptions(
  { db, now, rp, signed }: Context,
  userVerification: "preferred" | "required" = "preferred",
): Promise<Response> {
  const { id } = signed.account;
  const options = await requestOptions(rp, await passkeysOf(db, id), userVerification);
  return answer(await issue(db, "confirm", options, { accountId: id }, now, randomBytes));
}

async function confirm(context: Context): Promise<Response> {
  const { db, now, signed } = context;
  const used = await usedPasskey(context, "confirm", signed.account.id);
  if (used instanceof Response) return used;
  await markFresh(db, signed.hash, now);
  return answer(await accountView(context, true));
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
  return answer(await accountView(context), 201);
}

async function removePasskey(context: Context): Promise<Response> {
  const { db, params, signed } = context;
  const { id = "" } = params;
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
  return answer(await accountView(context));
}

/**
 * Takes the name the player chose after a moderator reset theirs, once: the name rules, the word
 * list, and the keys taken or retired, as at sign-up. The placeholder's keys are left free.
 */
async function rename(context: Context): Promise<Response> {
  const body = parseNameCheck(context.body);
  if (!body) return malformed();
  const { db, signed } = context;
  const { id } = signed.account;
  const due = await db
    .prepare("SELECT rename_due FROM accounts WHERE id = ?")
    .bind(id)
    .first<number>("rename_due");
  if (due !== 1) return problem(403, "not-due");
  const refused = await nameUse(db, body.name);
  if (refused) return problem(refused === "taken" ? 409 : 422, refused);
  try {
    const { meta } = await db
      .prepare(
        `UPDATE accounts SET name = ?2, name_key = ?3, look_key = ?4, rename_due = 0
         WHERE id = ?1 AND rename_due = 1
         AND NOT EXISTS (SELECT 1 FROM retired_names WHERE name_key = ?3 OR look_key = ?4)`,
      )
      .bind(id, body.name, ...nameKeys(body.name))
      .run();
    if (meta.changes === 0) return problem(403, "not-due");
  } catch (error) {
    if (/UNIQUE/.test(String(error))) return problem(409, "taken");
    throw error;
  }
  return answer(await accountView(context));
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

/**
 * Erases the account and all it owns, by cascade, and retires its name's keys. Its games against
 * no other account go with it; the rest keep its seat, read as a deleted player.
 */
async function deleteAccount({ db, url, signed }: Context): Promise<Response> {
  const { id } = signed.account;
  await db.batch([
    retireName(db, id),
    deleteGamesOf(db, id),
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

export const ACCOUNT_ROUTES: Record<string, Route> = {
  "POST /api/accounts/name": { limited: "AUTH_LIMIT", handle: checkName },
  "POST /api/sign-up/options": { limited: "AUTH_LIMIT", ceremony: true, handle: signUpOptions },
  "POST /api/sign-up": { limited: "AUTH_LIMIT", ceremony: true, handle: signUp },
  "POST /api/sign-in/options": { limited: "AUTH_LIMIT", ceremony: true, handle: signInOptions },
  "POST /api/sign-in": { limited: "AUTH_LIMIT", ceremony: true, handle: signInWithPasskey },
  "POST /api/sign-in/recovery": { limited: "AUTH_LIMIT", handle: signInWithCode },
  "POST /api/sign-out": { handle: signOut },
  "POST /api/sign-out/others": { needs: "session", forClosed: true, handle: signOutOthers },
  "GET /api/account": { needs: "session", forClosed: true, handle: showAccount },
  "DELETE /api/account": { needs: "fresh", forClosed: true, handle: deleteAccount },
  "POST /api/account/confirm/options": {
    limited: "AUTH_LIMIT",
    ceremony: true,
    needs: "session",
    forClosed: true,
    handle: (context) => confirmOptions(context),
  },
  "POST /api/account/confirm": {
    limited: "AUTH_LIMIT",
    ceremony: true,
    needs: "session",
    forClosed: true,
    handle: confirm,
  },
  "POST /api/account/name": { limited: "AUTH_LIMIT", needs: "session", handle: rename },
  "POST /api/account/passkeys/options": {
    limited: "AUTH_LIMIT",
    ceremony: true,
    needs: "session",
    handle: addOptions,
  },
  "POST /api/account/passkeys": {
    limited: "AUTH_LIMIT",
    ceremony: true,
    needs: "session",
    handle: addPasskey,
  },
  "DELETE /api/account/passkeys/:id": { needs: "fresh", handle: removePasskey },
  "POST /api/account/codes": { needs: "fresh", handle: renewCodes },
  "POST /api/app/code": { needs: "fresh", handle: appCode },
  "POST /api/app/token": { limited: "AUTH_LIMIT", handle: appToken },
};

/**
 * Deletes the expired sessions, challenges, app codes, and guests' games, the guest seats' token
 * hashes and their games' rooms past SEAT_HASH_MS, the reports resolved over REPORT_KEEP_MS ago,
 * the deleted teams past TOMBSTONE_MS, the log rows past MOD_LOG_MS, the daily games' rows no room
 * holds, and the cancelled tournaments' rows a day old; the Cron Trigger runs it daily. The log's
 * cut is taken on the database's own clock, as its mod_log_kept trigger takes it, so that the
 * sweep never asks for a row the trigger keeps.
 */
export async function sweep(db: D1Database, now: number): Promise<void> {
  await db.batch([
    ...["sessions", "challenges", "app_codes", "games"].map((table) =>
      db.prepare(`DELETE FROM ${table} WHERE expires_at <= ?`).bind(now),
    ),
    db
      .prepare(
        `UPDATE games SET room = NULL, north_token = NULL, south_token = NULL
         WHERE room IS NOT NULL AND ended_at <= ?`,
      )
      .bind(now - SEAT_HASH_MS),
    db.prepare("DELETE FROM reports WHERE resolved_at <= ?").bind(now - REPORT_KEEP_MS),
    db.prepare("DELETE FROM synced WHERE value IS NULL AND at <= ?").bind(now - TOMBSTONE_MS),
    db.prepare("DELETE FROM mod_log WHERE at <= unixepoch() * 1000 - ?").bind(MOD_LOG_MS),
    sweepDaily(db, now),
    sweepCancelled(db, now),
  ]);
}
