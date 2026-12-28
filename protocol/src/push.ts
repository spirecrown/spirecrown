// A browser's push subscription, as the server takes it from `POST /api/push`.
import * as z from "zod";
import { parseWith } from "./messages";

/**
 * The longest endpoint taken (a guess: Windows' are the longest, about 400 characters, and a URL
 * past 2,048 is refused by some servers).
 */
export const PUSH_ENDPOINT_CHARS = 2048;

/** The browsers' push services; OWASP's SSRF rule is an allowlist. */
export const WEB_PUSH_SERVICES: { exact: string[]; under: string[] } = {
  exact: ["fcm.googleapis.com", "updates.push.services.mozilla.com"],
  under: [".push.apple.com", ".notify.windows.com"],
};

/**
 * Whether the endpoint is on one of WEB_PUSH_SERVICES, at its default port and with no user name or
 * password; null for one that isn't an `https:` URL.
 */
function onPushService(endpoint: string): boolean | null {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname;
  const listed =
    WEB_PUSH_SERVICES.exact.includes(host) ||
    WEB_PUSH_SERVICES.under.some((end) => host.endsWith(end));
  return listed && url.port === "" && url.username === "" && url.password === "";
}

const subscription = z.strictObject({
  endpoint: z
    .string()
    .max(PUSH_ENDPOINT_CHARS)
    .refine((endpoint) => onPushService(endpoint) !== null),
  expirationTime: z.number().nullable(),
  keys: z.strictObject({
    // RFC 8291 §3.1: the browser's P-256 key, uncompressed, 65 bytes in base64url. Its first byte,
    // 0x04, makes the first character "B" and the second one of "A" to "P".
    p256dh: z.string().regex(/^B[A-P][\w-]{85}$/),
    // RFC 8291 §3.2: a 16-byte secret, 22 characters.
    auth: z.string().regex(/^[\w-]{22}$/),
  }),
});

export type PushSubscriptionBody = z.infer<typeof subscription>;

/**
 * The subscription in this text, exactly as `PushSubscription.toJSON()` gives it, or `push-service`
 * for an endpoint on a service not in WEB_PUSH_SERVICES, or `malformed` for anything else.
 */
export function parsePushSubscription(
  text: string,
):
  | { ok: true; subscription: PushSubscriptionBody }
  | { ok: false; problem: "push-service" | "malformed" } {
  const parsed = parseWith(subscription, text);
  if (!parsed) return { ok: false, problem: "malformed" };
  if (!onPushService(parsed.endpoint)) return { ok: false, problem: "push-service" };
  return { ok: true, subscription: parsed };
}
