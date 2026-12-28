// Web Push on WebCrypto: RFC 8291's encryption, in RFC 8188's aes128gcm, and RFC 8292's VAPID,
// signed as the phone apps' tokens are (push.ts). Every step is a primitive the Workers runtime
// has, so no library is needed; the encryption is tested against RFC 8291's worked example, byte
// for byte.
import { base64url, fromBase64url } from "@spirecrown/protocol";
import { VAPID_HOURS } from "./limits";
import { signedJwt } from "./push";

const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;
const ECDSA = { name: "ECDSA", namedCurve: "P-256" } as const;

/** RFC 8188's record size: one record holds any notice, which is far under it. */
const RECORD_SIZE = 4096;

const encoder = new TextEncoder();

/** A subscription's address and keys, base64url, as D1 keeps them. */
export interface Subscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

/** The bytes of a base64url key, none where it isn't one; the browser's keys were checked. */
function bytesOf(text: string): Uint8Array<ArrayBuffer> {
  return fromBase64url(text) ?? new Uint8Array();
}

/** HKDF with SHA-256 (RFC 5869), extract and expand: this many bytes. */
async function hkdf(
  salt: Uint8Array<ArrayBuffer>,
  material: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  bytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey("raw", material, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    key,
    bytes * 8,
  );
  return new Uint8Array(bits);
}

/** The VAPID public key: the point of the private JWK, uncompressed, `0x04 ‖ x ‖ y`. */
export function publicKeyOf(jwk: JsonWebKey): Uint8Array<ArrayBuffer> {
  return concat(Uint8Array.of(0x04), bytesOf(jwk.x ?? ""), bytesOf(jwk.y ?? ""));
}

/**
 * The message encrypted for one browser (RFC 8291 §3.4), as an aes128gcm body (RFC 8188 §2): the
 * 86-byte header (the salt, the record size, and the sender's 65-byte key) and one record, the
 * message with the delimiter 0x02, sealed with AES-128-GCM. Each message has a new salt and a new
 * ECDH key pair; `fixed` gives them, for RFC 8291's example only.
 */
export async function encrypt(
  message: Uint8Array<ArrayBuffer>,
  { p256dh, auth }: Pick<Subscription, "p256dh" | "auth">,
  fixed?: { salt: Uint8Array<ArrayBuffer>; keys: CryptoKeyPair },
): Promise<Uint8Array<ArrayBuffer>> {
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const keys =
    fixed?.keys ?? ((await crypto.subtle.generateKey(ECDH, true, ["deriveBits"])) as CryptoKeyPair);
  const receiver = bytesOf(p256dh);
  const sender = new Uint8Array(
    (await crypto.subtle.exportKey("raw", keys.publicKey)) as ArrayBuffer,
  );
  const receiverKey = await crypto.subtle.importKey("raw", receiver, ECDH, false, []);
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: receiverKey }, keys.privateKey, 256),
  );
  const keyInfo = concat(encoder.encode("WebPush: info\0"), receiver, sender);
  const material = await hkdf(bytesOf(auth), shared, keyInfo, 32);
  const contentKey = await hkdf(
    salt,
    material,
    encoder.encode("Content-Encoding: aes128gcm\0"),
    16,
  );
  const nonce = await hkdf(salt, material, encoder.encode("Content-Encoding: nonce\0"), 12);

  const key = await crypto.subtle.importKey("raw", contentKey, "AES-GCM", false, ["encrypt"]);
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce },
    key,
    concat(message, Uint8Array.of(0x02)),
  );
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, RECORD_SIZE);
  return concat(salt, size, Uint8Array.of(sender.length), sender, new Uint8Array(sealed));
}

/**
 * The `Authorization` header for a push service at `audience` (RFC 8292 §3): an ES256 token for
 * its origin, good for VAPID_HOURS, naming the contact `subject`, and the public key it checks.
 */
export async function vapidAuthorization(
  audience: string,
  jwk: JsonWebKey,
  subject: string,
  now: number,
): Promise<string> {
  const claims = { aud: audience, exp: Math.floor(now / 1000) + VAPID_HOURS * 3600, sub: subject };
  const key = await crypto.subtle.importKey("jwk", jwk, ECDSA, false, ["sign"]);
  const token = await signedJwt({ typ: "JWT", alg: "ES256" }, claims, key);
  return `vapid t=${token}, k=${base64url(publicKeyOf(jwk))}`;
}

/**
 * The `Topic` header for messages about `topic` (RFC 8030 §5.4): 24 bytes derived from it with the
 * VAPID private key, 32 base64url characters as Apple allows. The push service can replace an
 * undelivered message by it without learning the room, which opens the game.
 */
export async function topicOf(topic: string, jwk: JsonWebKey): Promise<string> {
  const derived = await hkdf(
    new Uint8Array(),
    bytesOf(jwk.d ?? ""),
    encoder.encode(`Spirecrown topic\0${topic}`),
    24,
  );
  return base64url(derived);
}

/**
 * The request that sends `payload` to one browser through its push service (RFC 8030): encrypted
 * for it, held for `ttl` seconds if the browser is offline, high urgency, and replacing any
 * undelivered message with the same `topic`. A redirect isn't followed, since only the endpoint's
 * own host was checked against the push services.
 */
export async function pushRequest(
  target: Subscription,
  payload: string,
  {
    ttl,
    topic,
    jwk,
    subject,
    now,
  }: { ttl: number; topic: string; jwk: JsonWebKey; subject: string; now: number },
): Promise<Request> {
  const audience = new URL(target.endpoint).origin;
  return new Request(target.endpoint, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(ttl),
      Urgency: "high",
      Topic: await topicOf(topic, jwk),
      Authorization: await vapidAuthorization(audience, jwk, subject, now),
    },
    body: await encrypt(encoder.encode(payload), target),
  });
}
