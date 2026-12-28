// The receiving side of Web Push, for the tests: a browser's half of a subscription, and RFC 8291's
// decryption with it, so that what the server sends is read as the browser would read it. It
// shares no code with src/web-push.ts, which is what it checks.
import { base64url } from "@spirecrown/protocol";

const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;
const encoder = new TextEncoder();

/** A subscription's private side: the browser's ECDH key pair and its 16-byte secret. */
export interface Browser {
  keys: CryptoKeyPair;
  auth: Uint8Array<ArrayBuffer>;
  /** What the browser gives a server of them, in base64url: the public key and the secret. */
  shown: { p256dh: string; auth: string };
}

export function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

/** A browser with these keys and this secret, as `PushManager.subscribe` makes them. */
export async function browserOf(
  keys: CryptoKeyPair,
  auth: Uint8Array<ArrayBuffer>,
): Promise<Browser> {
  const point = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey));
  return {
    keys,
    auth,
    shown: { p256dh: base64url(point), auth: base64url(auth) },
  };
}

/** A browser with a new key pair and a new secret. */
export async function newBrowser(): Promise<Browser> {
  const keys = (await crypto.subtle.generateKey(ECDH, true, ["deriveBits"])) as CryptoKeyPair;
  return browserOf(keys, crypto.getRandomValues(new Uint8Array(16)));
}

/** The browser's subscription at this endpoint, as `PushSubscription.toJSON()` gives it. */
export function subscriptionOf(browser: Browser, endpoint: string) {
  return { endpoint, expirationTime: null, keys: browser.shown };
}

/** HKDF with SHA-256 (RFC 5869): this many bytes from the key material, the salt, and the info. */
async function hkdf(
  salt: Uint8Array<ArrayBuffer>,
  material: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  bytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey("raw", material, "HKDF", false, ["deriveBits"]);
  const derived = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    key,
    bytes * 8,
  );
  return new Uint8Array(derived);
}

/**
 * The message in an aes128gcm body (RFC 8188) that was encrypted for this browser as RFC 8291
 * says: the header's salt and sender key, the shared secret, the two key derivations, and the one
 * record opened, without its padding. It throws for a body the browser couldn't open.
 */
export async function decryptAsBrowser(
  body: Uint8Array<ArrayBuffer>,
  browser: Browser,
): Promise<Uint8Array<ArrayBuffer>> {
  const salt = body.slice(0, 16);
  const keyLength = body[20] ?? 0;
  const sender = body.slice(21, 21 + keyLength);
  const record = body.slice(21 + keyLength);

  const senderKey = await crypto.subtle.importKey("raw", sender, ECDH, false, []);
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: senderKey },
      browser.keys.privateKey,
      256,
    ),
  );
  const receiver = new Uint8Array(await crypto.subtle.exportKey("raw", browser.keys.publicKey));
  const keyInfo = concat(encoder.encode("WebPush: info\0"), receiver, sender);
  const material = await hkdf(browser.auth, shared, keyInfo, 32);
  const contentKey = await hkdf(
    salt,
    material,
    encoder.encode("Content-Encoding: aes128gcm\0"),
    16,
  );
  const nonce = await hkdf(salt, material, encoder.encode("Content-Encoding: nonce\0"), 12);

  const key = await crypto.subtle.importKey("raw", contentKey, "AES-GCM", false, ["decrypt"]);
  const padded = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, record),
  );
  // The last record ends with the delimiter 0x02 and then any padding of zeros.
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end -= 1;
  if (padded[end] !== 0x02) throw new Error("the record has no 0x02 delimiter");
  return padded.slice(0, end);
}

/** The text of a body encrypted for this browser. */
export async function readAsBrowser(
  body: Uint8Array<ArrayBuffer>,
  browser: Browser,
): Promise<string> {
  return new TextDecoder().decode(await decryptAsBrowser(body, browser));
}
