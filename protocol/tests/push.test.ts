// A browser's push subscription as the server takes it (protocol/src/push.ts), and the lobby's
// away message. Each test names the test of the notifications plan it is.
import { describe, expect, it } from "vitest";
import { base64url } from "../src/ids";
import { parseLobbyMessage } from "../src/index";
import { parsePushSubscription, PUSH_ENDPOINT_CHARS, WEB_PUSH_SERVICES } from "../src/push";

/** A P-256 public key as a browser gives it: 65 bytes, 0x04 and then the point. */
const { publicKey } = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
  "deriveBits",
]);
const POINT = new Uint8Array(await crypto.subtle.exportKey("raw", publicKey));
const SECRET = crypto.getRandomValues(new Uint8Array(16));

const CHROME = "https://fcm.googleapis.com/fcm/send/x";

/** A subscription as `PushSubscription.toJSON()` gives it, with these keys in place of its own. */
function subscription(endpoint: string, keys: { p256dh?: Uint8Array; auth?: Uint8Array } = {}) {
  return {
    endpoint,
    expirationTime: null,
    keys: { p256dh: base64url(keys.p256dh ?? POINT), auth: base64url(keys.auth ?? SECRET) },
  };
}

function parsed(body: object) {
  return parsePushSubscription(JSON.stringify(body));
}

describe("push subscriptions", () => {
  // Plan, test 4.
  it("push: a subscription as Chrome, Firefox, Safari, and Edge give it is accepted", () => {
    for (const endpoint of [
      CHROME,
      "https://updates.push.services.mozilla.com/wpush/v2/x",
      "https://web.push.apple.com/x",
      "https://wns2-par02p.notify.windows.com/w/?token=x",
    ]) {
      const sent = subscription(endpoint);
      expect(parsed(sent), endpoint).toEqual({ ok: true, subscription: sent });
    }
    // Chrome gives the time its subscription ends, when it has one.
    const ending = { ...subscription(CHROME), expirationTime: 1_800_000_000_000 };
    expect(parsed(ending)).toEqual({ ok: true, subscription: ending });
  });

  // Plan, test 5.
  it("push: anything else is refused, a stranger's service by name", () => {
    for (const endpoint of [
      "https://evil.example/x",
      "https://fcm.googleapis.com.evil.example/x",
      "https://push.apple.com.evil.example/x",
      // A listed service with a user name, a password, or another port isn't the service.
      "https://u:p@fcm.googleapis.com/x",
      "https://u@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
    ]) {
      expect(parsed(subscription(endpoint)), endpoint).toEqual({
        ok: false,
        problem: "push-service",
      });
    }

    const longest = `${CHROME}${"x".repeat(PUSH_ENDPOINT_CHARS - CHROME.length)}`;
    expect(PUSH_ENDPOINT_CHARS).toBe(2048);
    expect(parsed(subscription(longest))).toMatchObject({ ok: true });
    // The default port written out is the same address.
    expect(parsed(subscription("https://fcm.googleapis.com:443/x"))).toMatchObject({ ok: true });
    const malformed: [string, object][] = [
      ["an http endpoint", subscription("http://fcm.googleapis.com/x")],
      ["a 64-byte p256dh", subscription(CHROME, { p256dh: POINT.slice(0, 64) })],
      [
        "a p256dh led by 0x03",
        subscription(CHROME, { p256dh: Uint8Array.of(3, ...POINT.slice(1)) }),
      ],
      ["a 15-byte auth", subscription(CHROME, { auth: SECRET.slice(0, 15) })],
      ["an endpoint of 2,049 characters", subscription(`${longest}x`)],
      ["an extra top-level key", { ...subscription(CHROME), extra: true }],
    ];
    for (const [what, sent] of malformed) {
      expect(parsed(sent), what).toEqual({ ok: false, problem: "malformed" });
    }
    expect(parsePushSubscription("{")).toEqual({ ok: false, problem: "malformed" });
  });

  // Plan, "Protocol": the allowlist itself, which OWASP's SSRF rule asks for.
  it("push: the push services are Google's, Mozilla's, Apple's, and Microsoft's", () => {
    expect(WEB_PUSH_SERVICES).toEqual({
      exact: ["fcm.googleapis.com", "updates.push.services.mozilla.com"],
      under: [".push.apple.com", ".notify.windows.com"],
    });
  });
});

describe("the lobby's away message", () => {
  // Plan, test 6.
  it("lobby messages: away is a boolean, and nothing more", () => {
    expect(parseLobbyMessage('{"type":"away","away":true}')).toEqual({ type: "away", away: true });
    expect(parseLobbyMessage('{"type":"away","away":false}')).toEqual({
      type: "away",
      away: false,
    });
    for (const text of [
      '{"type":"away"}',
      '{"type":"away","away":1}',
      '{"type":"away","away":true,"x":1}',
    ]) {
      expect(parseLobbyMessage(text), text).toBeNull();
    }
  });
});
