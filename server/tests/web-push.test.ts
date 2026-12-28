// Web Push on WebCrypto (src/web-push.ts): RFC 8291's encryption checked against the RFC's own
// example, byte for byte, and against a browser's side of it (web-push-helpers.ts), and RFC 8292's
// VAPID token. Each test names the test of the notifications plan it is. Where the plan leaves a
// detail open, the tests fix this much:
//   - `encrypt` takes the message as bytes and the browser's keys in base64url, as a subscription
//     carries them, and resolves to the body's bytes. Its third argument is the salt as bytes and
//     the sender's ECDH key pair, as `generateKey` gives one.
//   - `pushRequest` takes a subscription as D1 keeps it, `{ endpoint, p256dh, auth }`, and the
//     payload as text.
//   - `vapidAuthorization` and `pushRequest` take the VAPID key as a parsed JWK.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { base64url, fromBase64url } from "@spirecrown/protocol";
import { encrypt, publicKeyOf, pushRequest, topicOf, vapidAuthorization } from "../src/web-push";
import { browserOf, concat, decryptAsBrowser, newBrowser, readAsBrowser } from "./web-push-helpers";
import type { Browser } from "./web-push-helpers";

const NOW = Date.UTC(2026, 11, 10, 14, 30);
const SUBJECT = "mailto:contact@spirecrown.com";
const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;
const ECDSA = { name: "ECDSA", namedCurve: "P-256" } as const;
const encoder = new TextEncoder();

function bytes(text: string): Uint8Array<ArrayBuffer> {
  return fromBase64url(text) ?? new Uint8Array();
}

/** RFC 8291, Appendix A: every input of its example, and what they must produce. */
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  uaPublic:
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  authSecret: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  asPublic:
    "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  header:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  ciphertext: "8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ",
};

/** The ECDH key pair with this public point and this private number, both in base64url. */
async function keyPair(point: string, d: string): Promise<CryptoKeyPair> {
  const raw = bytes(point);
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: base64url(raw.slice(1, 33)),
    y: base64url(raw.slice(33)),
  };
  return {
    publicKey: await crypto.subtle.importKey("jwk", jwk, ECDH, true, []),
    privateKey: await crypto.subtle.importKey("jwk", { ...jwk, d }, ECDH, true, ["deriveBits"]),
  };
}

/** A new VAPID key pair as the secret holds it: a private JWK. */
async function vapidKey(): Promise<JsonWebKey> {
  const { privateKey } = (await crypto.subtle.generateKey(ECDSA, true, ["sign"])) as CryptoKeyPair;
  return (await crypto.subtle.exportKey("jwk", privateKey)) as JsonWebKey;
}

/** The subscription D1 would keep for this browser at this endpoint. */
function rowOf(browser: Browser, endpoint: string) {
  return { endpoint, ...browser.shown };
}

/** A part of a JWT, read back from base64url as JSON. */
function part(text: string | undefined): unknown {
  return JSON.parse(new TextDecoder().decode(fromBase64url(text ?? "") ?? new Uint8Array()));
}

describe("RFC 8291's encryption", () => {
  // Plan, test 7.
  it("encrypts RFC 8291's example to the bytes of its Appendix A", async () => {
    const message = concat(bytes(RFC.header), bytes(RFC.ciphertext));
    const body = new Uint8Array(
      await encrypt(
        encoder.encode(RFC.plaintext),
        { p256dh: RFC.uaPublic, auth: RFC.authSecret },
        { salt: bytes(RFC.salt), keys: await keyPair(RFC.asPublic, RFC.asPrivate) },
      ),
    );
    expect(base64url(body.slice(0, 86))).toBe(RFC.header);
    expect(base64url(body.slice(86))).toBe(RFC.ciphertext);
    expect(body).toEqual(message);

    // The helper the other tests decrypt with reads the RFC's message as its user agent would.
    const browser = await browserOf(
      await keyPair(RFC.uaPublic, RFC.uaPrivate),
      bytes(RFC.authSecret),
    );
    expect(await readAsBrowser(message, browser)).toBe(RFC.plaintext);
  });

  // Plan, test 8.
  it("a fresh message decrypts as the browser decrypts it, with a new salt and key each time", async () => {
    const browser = await newBrowser();
    const message = encoder.encode(JSON.stringify({ kind: "turn", pad: "x".repeat(276) }));
    expect(message).toHaveLength(300);

    const first = new Uint8Array(await encrypt(message, browser.shown));
    expect(await decryptAsBrowser(first, browser)).toEqual(message);
    // The header: a 16-byte salt, the record size 4096, and the sender's 65-byte key.
    expect([...first.slice(16, 21)]).toEqual([0, 0, 0x10, 0, 65]);
    // One record: the message, the delimiter 0x02, and AES-GCM's 16-byte tag.
    expect(first).toHaveLength(86 + 300 + 1 + 16);

    const second = new Uint8Array(await encrypt(message, browser.shown));
    expect(await decryptAsBrowser(second, browser)).toEqual(message);
    expect(second.slice(0, 16)).not.toEqual(first.slice(0, 16));
    expect(second.slice(21, 86)).not.toEqual(first.slice(21, 86));
  });
});

describe("RFC 8292's VAPID", () => {
  // Plan, test 9.
  it("the VAPID header is an ES256 token for the push service's origin, good for 12 hours, with its contact and key", async () => {
    const jwk = await vapidKey();
    const header = await vapidAuthorization("https://fcm.googleapis.com", jwk, SUBJECT, NOW);
    const [, token = "", k = ""] = /^vapid t=(.+), k=(.+)$/.exec(header) ?? [];
    const [head, claims, signature, ...more] = token.split(".");
    expect(more).toEqual([]);
    expect(part(head)).toEqual({ typ: "JWT", alg: "ES256" });
    expect(part(claims)).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: NOW / 1000 + 43200,
      sub: SUBJECT,
    });

    const point = publicKeyOf(jwk);
    expect(point).toHaveLength(65);
    expect(point[0]).toBe(0x04);
    expect(k).toBe(base64url(new Uint8Array(point)));
    const key = await crypto.subtle.importKey("raw", bytes(k), ECDSA, false, ["verify"]);
    const signed = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      bytes(signature ?? ""),
      encoder.encode(`${head}.${claims}`),
    );
    expect(signed).toBe(true);
  });

  // Plan, test 10.
  it("pushRequest carries the encryption, TTL, urgency, topic, and authorization", async () => {
    const browser = await newBrowser();
    const endpoint = "https://fcm.googleapis.com/fcm/send/x";
    const payload = JSON.stringify({ kind: "turn", room: "abcdefghjk" });
    const jwk = await vapidKey();
    const request = await pushRequest(rowOf(browser, endpoint), payload, {
      ttl: 95,
      topic: "abcdefghjk",
      jwk,
      subject: SUBJECT,
      now: NOW,
    });
    expect(request.method).toBe("POST");
    expect(request.url).toBe(endpoint);
    // Only the endpoint's own host was checked, so a redirect elsewhere isn't followed.
    expect(request.redirect).toBe("manual");
    const sent = (name: string) => request.headers.get(name);
    expect(sent("Content-Encoding")).toBe("aes128gcm");
    expect(sent("Content-Type")).toBe("application/octet-stream");
    expect(sent("TTL")).toBe("95");
    expect(sent("Urgency")).toBe("high");
    expect(sent("Topic")).toBe(await topicOf("abcdefghjk", jwk));
    expect(sent("Authorization")).toMatch(/^vapid t=/);
    // The token is for the endpoint's origin, which is all a push service accepts.
    const [, token = ""] = /^vapid t=(.+), k=/.exec(sent("Authorization") ?? "") ?? [];
    expect(part(token.split(".")[1])).toMatchObject({ aud: "https://fcm.googleapis.com" });
    expect(await readAsBrowser(new Uint8Array(await request.arrayBuffer()), browser)).toBe(payload);
  });
});

describe("the topic", () => {
  // Review: the room opens its game, so the push service is given a value derived from it.
  it("a topic is the same for a room and key, and names neither", async () => {
    const jwk = await vapidKey();
    const topic = await topicOf("abcdefghjk", jwk);
    // Apple takes at most 32 base64url characters.
    expect(topic).toMatch(/^[\w-]{32}$/);
    expect(topic).not.toContain("abcdefghjk");
    expect(await topicOf("abcdefghjk", jwk)).toBe(topic);
    expect(await topicOf("abcdefghjm", jwk)).not.toBe(topic);
    expect(await topicOf("abcdefghjk", await vapidKey())).not.toBe(topic);
  });
});

describe("the VAPID key", () => {
  // Plan, "Server": `pnpm --filter @spirecrown/server vapid-key` prints the secret, a private JWK
  // with only its curve and its numbers, and the public key is read from it.
  it("vapid-key prints a new P-256 key pair as a private JWK", async () => {
    const make = () =>
      JSON.parse(
        execFileSync(process.execPath, ["scripts/vapid-key.ts"], {
          cwd: `${import.meta.dirname}/..`,
          encoding: "utf8",
        }),
      ) as JsonWebKey;
    const jwk = make();
    expect(Object.keys(jwk).sort()).toEqual(["crv", "d", "kty", "x", "y"]);
    expect(jwk).toMatchObject({ kty: "EC", crv: "P-256" });
    const header = await vapidAuthorization("https://web.push.apple.com", jwk, SUBJECT, NOW);
    expect(header.endsWith(`, k=${base64url(publicKeyOf(jwk))}`)).toBe(true);
    expect(make().d).not.toBe(jwk.d);
  });
});
