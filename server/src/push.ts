// Notifications to the phone apps: Apple's push service (APNs) for iPhone and iPad, Firebase Cloud
// Messaging (FCM) for Android. The room decides when a seat is owed one; this module says what it
// says and sends it. The Worker signs its own tokens with WebCrypto, so no SDK is needed.
import type { PushSender, PushTarget } from "@spirecrown/protocol";
import { APP_ID } from "@spirecrown/protocol/downloads";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** Apple asks for a new token between 20 and 60 minutes after the last. */
const APPLE_TOKEN_LIFE = 50 * MINUTE;

/** A Google access token is used until this long before it expires. */
const GOOGLE_TOKEN_MARGIN = 5 * MINUTE;

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

/** The Android notification channel the app creates, and its status-bar icon. */
const CHANNEL = "turns";
const ICON = "ic_stat_spirecrown";

export type NudgeKind = "turn" | "hurry";

/** A notification to send: what kind, for which room, and when the turn it is about ends. */
export interface Nudge {
  kind: NudgeKind;
  room: string;
  /** The turn's deadline, in Unix milliseconds; the notification expires with it. */
  deadline: number;
}

/** The parts of Firebase's service-account key the Worker uses. */
export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

/** The secrets and vars push reads, as env.d.ts declares them. */
export interface PushEnv {
  APPLE_TEAM_ID: string;
  APNS_KEY_ID: string;
  APNS_KEY?: string;
  FCM_SERVICE_ACCOUNT?: string;
}

/** The service account in FCM_SERVICE_ACCOUNT, or null when it is unset or not one. */
function serviceAccount(env: PushEnv): ServiceAccount | null {
  try {
    const account = JSON.parse(env.FCM_SERVICE_ACCOUNT ?? "") as Partial<ServiceAccount> | null;
    const { project_id, client_email, private_key } = account ?? {};
    return typeof project_id === "string" &&
      typeof client_email === "string" &&
      typeof private_key === "string"
      ? { project_id, client_email, private_key }
      : null;
  } catch {
    return null;
  }
}

/** The services this Worker has the credentials to send to. */
export function pushServices(env: PushEnv): PushSender[] {
  const services: PushSender[] = [];
  if (env.APNS_KEY && env.APNS_KEY_ID && env.APPLE_TEAM_ID) services.push("apns");
  if (serviceAccount(env)) services.push("fcm");
  return services;
}

/** The service that sends to this target: Apple's sandbox is Apple's. */
export function senderOf(target: PushTarget): PushSender {
  return target.service === "fcm" ? "fcm" : "apns";
}

/** `m:ss` of a time in milliseconds, rounded down to the second. */
function clockText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / SECOND));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** A notification's title and body, with `leftMs` of the turn to go. */
export function nudgeText(kind: NudgeKind, leftMs: number): { title: string; body: string } {
  return kind === "turn"
    ? {
        title: "Your turn",
        body: `Your online game of Spirecrown: ${clockText(leftMs)} left to move.`,
      }
    : {
        title: "30 seconds left",
        body: "Make a move in your online game of Spirecrown, or you lose it.",
      };
}

/** The request that sends this notification through APNs, signed with the provider token. */
export function apnsRequest(target: PushTarget, nudge: Nudge, jwt: string, now: number): Request {
  const host =
    target.service === "apns-sandbox" ? "api.sandbox.push.apple.com" : "api.push.apple.com";
  const alert = nudgeText(nudge.kind, nudge.deadline - now);
  return new Request(`https://${host}/3/device/${target.token}`, {
    method: "POST",
    headers: {
      authorization: `bearer ${jwt}`,
      "apns-topic": APP_ID,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-expiration": String(Math.floor(nudge.deadline / SECOND)),
      "apns-collapse-id": nudge.room,
    },
    body: JSON.stringify({
      aps: { alert, sound: "default", "thread-id": nudge.room },
      room: nudge.room,
    }),
  });
}

/** The request that sends this notification through FCM's HTTP v1 API. */
export function fcmRequest(
  projectId: string,
  target: PushTarget,
  nudge: Nudge,
  accessToken: string,
  now: number,
): Request {
  const left = Math.max(0, nudge.deadline - now);
  return new Request(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({
      message: {
        token: target.token,
        notification: nudgeText(nudge.kind, left),
        data: { room: nudge.room },
        android: {
          priority: "HIGH",
          ttl: `${Math.floor(left / SECOND)}s`,
          collapse_key: nudge.room,
          notification: { channel_id: CHANNEL, tag: nudge.room, icon: ICON },
        },
      },
    }),
  });
}

function base64url(bytes: ArrayBuffer | Uint8Array): string {
  const text = btoa(String.fromCharCode(...new Uint8Array(bytes)));
  return text.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** The DER bytes of a PEM private key, such as an APNs .p8 file or a service account's key. */
function pemBytes(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem.replace(/-----[^-]+-----/g, "").replace(/\s/g, "");
  return Uint8Array.from(atob(body), (char) => char.charCodeAt(0));
}

/** A JWT with this header and these claims, signed with the PKCS #8 key in `pem`. */
async function signedJwt(
  header: Record<string, string>,
  claims: Record<string, string | number>,
  pem: string,
  algorithm: RsaHashedImportParams | EcKeyImportParams,
): Promise<string> {
  const encode = (part: object) => base64url(new TextEncoder().encode(JSON.stringify(part)));
  const input = `${encode(header)}.${encode(claims)}`;
  const key = await crypto.subtle.importKey("pkcs8", pemBytes(pem), algorithm, false, ["sign"]);
  const sign =
    algorithm.name === "ECDSA" ? { name: "ECDSA", hash: "SHA-256" } : { name: algorithm.name };
  const signature = await crypto.subtle.sign(sign, key, new TextEncoder().encode(input));
  return `${input}.${base64url(signature)}`;
}

/** The isolate's Apple token, kept for APPLE_TOKEN_LIFE. */
let appleToken: { jwt: string; key: string; made: number } | null = null;

/** APNs' provider token: an ES256 JWT naming the key and the team, reused for 50 minutes. */
export async function appleJwt(env: PushEnv, now: number): Promise<string> {
  const { APNS_KEY: pem = "", APNS_KEY_ID: kid, APPLE_TEAM_ID: iss } = env;
  const key = `${iss}:${kid}`;
  if (appleToken?.key === key && now - appleToken.made < APPLE_TOKEN_LIFE) return appleToken.jwt;
  const iat = Math.floor(now / SECOND);
  const ecdsa = { name: "ECDSA", namedCurve: "P-256" };
  const jwt = await signedJwt({ alg: "ES256", kid }, { iss, iat }, pem, ecdsa);
  appleToken = { jwt, key, made: now };
  return jwt;
}

/** The isolate's Google access token, kept until GOOGLE_TOKEN_MARGIN before it expires. */
let googleToken: { token: string; account: string; expires: number } | null = null;

/**
 * An access token for FCM: a JWT signed with the service account's key, traded at Google's token
 * endpoint, and reused until five minutes before it expires.
 */
export async function googleAccessToken(
  account: ServiceAccount,
  now: number,
  fetcher: typeof fetch,
): Promise<string> {
  const { client_email: iss } = account;
  if (googleToken?.account === iss && now < googleToken.expires - GOOGLE_TOKEN_MARGIN) {
    return googleToken.token;
  }
  const iat = Math.floor(now / SECOND);
  const claims = { iss, scope: FCM_SCOPE, aud: GOOGLE_TOKEN_URL, iat, exp: iat + 3600 };
  const rsa = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const assertion = await signedJwt({ alg: "RS256", typ: "JWT" }, claims, account.private_key, rsa);
  const response = await fetcher(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!response.ok) throw new Error(`Google's token endpoint answered ${response.status}`);
  const { access_token: token, expires_in: life } = (await response.json()) as {
    access_token: string;
    expires_in: number;
  };
  googleToken = { token, account: iss, expires: now + life * SECOND };
  return token;
}

/**
 * What became of a notification: sent; `gone` when the service says the address is no longer
 * valid, so it is forgotten; `failed` for anything else; `off` when the Worker has no credentials
 * for its service.
 */
export type Sent = "sent" | "gone" | "failed" | "off";

async function sendTo(
  env: PushEnv,
  target: PushTarget,
  nudge: Nudge,
  fetcher: typeof fetch,
  now: number,
): Promise<Response> {
  const account = serviceAccount(env);
  if (target.service === "fcm" && account) {
    const token = await googleAccessToken(account, now, fetcher);
    return fetcher(fcmRequest(account.project_id, target, nudge, token, now));
  }
  return fetcher(apnsRequest(target, nudge, await appleJwt(env, now), now));
}

/** Whether the service's answer says the address is no longer valid. */
async function isGone(sender: PushSender, response: Response): Promise<boolean> {
  if (sender === "fcm") return response.status === 404;
  if (response.status === 410) return true;
  if (response.status !== 400) return false;
  const body = (await response.json().catch(() => ({}))) as { reason?: string };
  return body.reason === "BadDeviceToken";
}

/** Sends one notification to one target, and says what became of it. */
export async function sendNudge(
  env: PushEnv,
  target: PushTarget,
  nudge: Nudge,
  fetcher: typeof fetch = fetch,
  now: number = Date.now(),
): Promise<Sent> {
  const sender = senderOf(target);
  if (!pushServices(env).includes(sender)) return "off";
  let response: Response;
  try {
    response = await sendTo(env, target, nudge, fetcher, now);
  } catch (error) {
    // The service or Google's token endpoint couldn't be reached, or the token was refused.
    console.warn(
      `push: ${sender} failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return "failed";
  }
  if (response.ok) return "sent";
  if (await isGone(sender, response)) return "gone";
  console.warn(`push: ${sender} answered ${response.status}`);
  return "failed";
}
