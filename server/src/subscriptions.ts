// Notifications in browsers: each sign-in's push subscription, the routes that keep it, and
// sending a notice to an account's devices, through the sending the phone apps' notifications use
// (push.ts). A subscription belongs to the session it was posted with, as lichess keys it, so
// whatever ends the session ends it too (migrations/0008_push.sql).
import { base64url, parsePushSubscription } from "@spirecrown/protocol";
import type { AccountData } from "@spirecrown/protocol";
import { noticeTopic } from "@spirecrown/protocol/notices";
import type { PushNotice } from "@spirecrown/protocol/notices";
import { ARRIVAL_MS, OVER_TTL_S, PUSH_DEVICES, PUSH_TIMEOUT_MS } from "./limits";
import { logError } from "./log";
import { deliver } from "./push";
import { answer, done, problem } from "./routes";
import type { Context, Route } from "./routes";
import { publicKeyOf, pushRequest } from "./web-push";
import type { Subscription } from "./web-push";

/** Takes the endpoint `?2` from any other session than `?1`: a browser has one subscription. */
const MOVE = "DELETE FROM push_subscriptions WHERE endpoint = ?2 AND session_hash != ?1";

/**
 * Keeps the subscription for the session `?1`: a new endpoint replaces the session's old one, and
 * posting the same one again marks it seen.
 */
const KEEP = `INSERT INTO push_subscriptions (session_hash, endpoint, p256dh, auth, added_at, seen_at)
  VALUES (?1, ?2, ?3, ?4, ?5, ?5)
  ON CONFLICT (session_hash) DO UPDATE SET
    added_at = CASE WHEN endpoint = excluded.endpoint THEN added_at ELSE excluded.added_at END,
    endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth,
    seen_at = excluded.seen_at`;

/**
 * The devices a notice to the account `?1` goes to: its `?3` subscriptions most recently seen, of
 * sessions that haven't expired at `?2`, and none while the account is closed.
 */
const DEVICES = `SELECT p.endpoint, p.p256dh, p.auth FROM sessions s
  JOIN push_subscriptions p ON p.session_hash = s.hash
  JOIN accounts a ON a.id = s.account_id
  WHERE s.account_id = ?1 AND s.expires_at > ?2 AND a.closed_at IS NULL
  ORDER BY p.seen_at DESC LIMIT ?3`;

/**
 * The VAPID key pair the secret holds, or null on a server whose owner has set none, or set one
 * that isn't JSON, which is logged.
 */
function vapidKey(env: Env): JsonWebKey | null {
  if (!env.VAPID_KEY) return null;
  try {
    return JSON.parse(env.VAPID_KEY) as JsonWebKey;
  } catch (error) {
    logError("push", error);
    return null;
  }
}

/** The public key a page subscribes with, in base64url. */
async function key({ env }: Context): Promise<Response> {
  const jwk = vapidKey(env);
  if (!jwk) return problem(503, "push-off");
  return answer({ key: base64url(publicKeyOf(jwk)) });
}

/** Keeps the browser's subscription with this sign-in. */
async function subscribe({ body, db, now, signed }: Context): Promise<Response> {
  const parsed = parsePushSubscription(body);
  if (!parsed.ok) return problem(400, parsed.problem);
  const { endpoint, keys } = parsed.subscription;
  await db.batch([
    db.prepare(MOVE).bind(signed.hash, endpoint),
    db.prepare(KEEP).bind(signed.hash, endpoint, keys.p256dh, keys.auth, now),
  ]);
  return done();
}

/** Forgets this sign-in's subscription, if it has one. */
async function unsubscribe({ db, signed }: Context): Promise<Response> {
  await db.prepare("DELETE FROM push_subscriptions WHERE session_hash = ?").bind(signed.hash).run();
  return done();
}

export const PUSH_ROUTES: Record<string, Route> = {
  "GET /api/push": { needs: "session", handle: key },
  "POST /api/push": { needs: "session", perAccount: true, handle: subscribe },
  "DELETE /api/push": { needs: "session", forClosed: true, handle: unsubscribe },
};

/** Seconds from now until `at`, at least one. */
function secondsUntil(at: number, now: number): number {
  return Math.max(1, Math.ceil((at - now) / 1000));
}

/**
 * How long a push service holds the notice for an offline device, in seconds: a turn's notices
 * until its deadline, an arena's and a tournament pairing's for ARRIVAL_MS, a game's end for
 * OVER_TTL_S, and a tournament's start until `until`, its end.
 */
function ttlOf(notice: PushNotice, now: number, until: number): number {
  switch (notice.kind) {
    case "sat":
    case "paired":
      return ARRIVAL_MS / 1000;
    case "over":
      return OVER_TTL_S;
    case "started":
      return secondsUntil(until, now);
    default:
      return secondsUntil(notice.deadline, now);
  }
}

/**
 * Sends the notice to the account's devices, at once, each encrypted for its browser, held for an
 * offline device as long as ttlOf says, a tournament's start until `until`. A push service that
 * says a subscription is gone (404 or 410) has it deleted; any other failure, or no answer within
 * PUSH_TIMEOUT_MS, is logged by `deliver`, and nothing is tried again. It does nothing without a
 * VAPID key, and never throws.
 */
export async function notify(
  env: Env,
  accountId: string,
  notice: PushNotice,
  now: number,
  until = now,
): Promise<void> {
  const jwk = vapidKey(env);
  if (!jwk) return;
  // A newer notice of a game or a tournament replaces an unread older one.
  const options = {
    ttl: ttlOf(notice, now, until),
    topic: noticeTopic(notice),
    jwk,
    subject: env.VAPID_SUBJECT,
    now,
  };
  const payload = JSON.stringify(notice);

  async function send(subscription: Subscription): Promise<void> {
    const request = await pushRequest(subscription, payload, options);
    const sent = await deliver("web", () =>
      fetch(request, { signal: AbortSignal.timeout(PUSH_TIMEOUT_MS) }),
    );
    if (sent === "gone") {
      await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?")
        .bind(subscription.endpoint)
        .run();
    }
  }

  try {
    const { results } = await env.DB.prepare(DEVICES)
      .bind(accountId, now, PUSH_DEVICES)
      .all<Subscription>();
    const sent = await Promise.allSettled(results.map(send));
    for (const each of sent) if (each.status === "rejected") logError("push", each.reason);
  } catch (error) {
    logError("push", error);
  }
}

/** The account's notification devices, for "Download my data". */
export async function notificationData(
  db: D1Database,
  accountId: string,
): Promise<AccountData["notifications"]> {
  const { results } = await db
    .prepare(
      `SELECT p.endpoint, p.added_at, p.seen_at FROM push_subscriptions p
       JOIN sessions s ON s.hash = p.session_hash
       WHERE s.account_id = ? ORDER BY p.added_at`,
    )
    .bind(accountId)
    .all<{ endpoint: string; added_at: number; seen_at: number }>();
  return results.map(({ endpoint, added_at, seen_at }) => ({
    endpoint,
    addedAt: new Date(added_at).toISOString(),
    seenAt: new Date(seen_at).toISOString(),
  }));
}
