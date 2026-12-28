// Sessions: one a signed-in browser or app. The client holds a token of 32 random bytes, in an
// HttpOnly cookie or, in an app, as a bearer token; D1 keeps only its SHA-256, so a copy of the
// database can't sign anyone in.
import { newToken } from "@spirecrown/protocol";
import type { RatingView } from "@spirecrown/protocol";
import { ratingView } from "./glicko";
import { FRESH_MS, MOD_VERIFIED_MS, SESSION_MS } from "./limits";
import { moderated } from "./moderation";
import type { ModeratedRow } from "./moderation";
import { RATING_COLUMNS, ratedOf } from "./ratings";
import type { RatingRow } from "./ratings";
import { hashOf } from "./recovery";
import type { Account } from "./room";

const TOKEN_BYTES = 32;
const SESSION_SECONDS = SESSION_MS / 1000;

/**
 * A request's session: the hash it is kept by, its account (with its rating as the page sees it,
 * and its mute's end while muted), whether a moderator has closed the account, when it last
 * proved itself and whether that was lately, and whether a proof with user verification opens the
 * moderator routes.
 */
export interface Signed {
  hash: string;
  account: Account & { rating: RatingView };
  closed: boolean;
  verifiedAt: number;
  fresh: boolean;
  verifiedByUser: boolean;
}

/**
 * `__Host-session` over HTTPS. Over plain `http:`, which only the local dev server uses, browsers
 * refuse `__Host-` and `Secure` cookies, so it is `session`.
 */
export function cookieName(url: URL): string {
  return url.protocol === "https:" ? "__Host-session" : "session";
}

function cookie(url: URL, value: string, seconds: number): string {
  const secure = url.protocol === "https:" ? " Secure;" : "";
  return `${cookieName(url)}=${value}; Path=/;${secure} HttpOnly; SameSite=Lax; Max-Age=${seconds}`;
}

/** The `Set-Cookie` that keeps this token for the session's 30 days. */
export function sessionCookie(url: URL, token: string): string {
  return cookie(url, token, SESSION_SECONDS);
}

/** The `Set-Cookie` that forgets the session. */
export function clearedCookie(url: URL): string {
  return cookie(url, "", 0);
}

/** The session token the request carries, in its cookie or as `Authorization: Bearer`. */
export function tokenOf(request: Request): string | null {
  const bearer = /^Bearer (\S+)$/.exec(request.headers.get("Authorization") ?? "")?.[1];
  if (bearer) return bearer;
  const name = cookieName(new URL(request.url));
  for (const pair of (request.headers.get("Cookie") ?? "").split(";")) {
    const [key, ...value] = pair.trim().split("=");
    if (key === name) return value.join("=");
  }
  return null;
}

/**
 * Starts a session for the account and gives its token. It lasts SESSION_MS from its proof, which
 * is now, or, for an app's session, the proof of the session that handed it over.
 */
export async function startSession(
  db: D1Database,
  accountId: string,
  now: number,
  random: (bytes: number) => Uint8Array,
  verifiedAt = now,
): Promise<string> {
  const token = newToken(random, TOKEN_BYTES);
  await db
    .prepare(
      "INSERT INTO sessions (hash, account_id, created_at, expires_at, verified_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(await hashOf(token), accountId, now, verifiedAt + SESSION_MS, verifiedAt)
    .run();
  return token;
}

/** The request's session, or null for one with no token, or an unknown or expired one. */
export async function sessionOf(
  db: D1Database,
  request: Request,
  now: number,
): Promise<Signed | null> {
  const token = tokenOf(request);
  return token ? sessionByHash(db, await hashOf(token), now) : null;
}

/** The session kept by this hash, or null for an unknown or expired one. */
export async function sessionByHash(
  db: D1Database,
  hash: string,
  now: number,
): Promise<Signed | null> {
  const row = await db
    .prepare(
      `SELECT accounts.id, accounts.name, accounts.closed_at, accounts.muted_until,
         accounts.rename_due, ${RATING_COLUMNS}, sessions.verified_at, sessions.user_verified_at
       FROM sessions
       JOIN accounts ON accounts.id = sessions.account_id
       WHERE sessions.hash = ? AND sessions.expires_at > ?`,
    )
    .bind(hash, now)
    .first<SessionRow>();
  if (!row) return null;
  const { id, name, verified_at, user_verified_at } = row;
  const { closed, mutedUntil } = moderated(row, now);
  return {
    hash,
    account: {
      id,
      name,
      rating: ratingView(ratedOf(row), now),
      ...(mutedUntil !== null && { mutedUntil }),
    },
    closed,
    verifiedAt: verified_at,
    fresh: now - verified_at < FRESH_MS,
    verifiedByUser: user_verified_at !== null && now - user_verified_at < MOD_VERIFIED_MS,
  };
}

interface SessionRow extends ModeratedRow, RatingRow {
  id: string;
  name: string;
  verified_at: number;
  user_verified_at: number | null;
}

/**
 * Records a proof now, so the session is fresh for FRESH_MS, and, for a proof with user
 * verification, opens the moderator routes for MOD_VERIFIED_MS.
 */
export async function markFresh(
  db: D1Database,
  hash: string,
  now: number,
  userVerified = false,
): Promise<void> {
  const verified = userVerified ? ", user_verified_at = ?1" : "";
  await db
    .prepare(`UPDATE sessions SET verified_at = ?1${verified} WHERE hash = ?2`)
    .bind(now, hash)
    .run();
}

export async function endSession(db: D1Database, hash: string): Promise<void> {
  await db.prepare("DELETE FROM sessions WHERE hash = ?").bind(hash).run();
}

/** Ends every session of the account but this one. */
export async function endOthers(db: D1Database, accountId: string, hash: string): Promise<void> {
  await db
    .prepare("DELETE FROM sessions WHERE account_id = ? AND hash != ?")
    .bind(accountId, hash)
    .run();
}
