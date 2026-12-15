// A software passkey: real ES256 keys from WebCrypto, and the attestation and assertion bytes a
// phone or a security key would send, so the server's SimpleWebAuthn checks them as it would a
// real authenticator's. Its relying party id and origin can be set apart from the server's, to
// make wrong ones.
import { isoBase64URL, isoCBOR } from "@simplewebauthn/server/helpers";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";

const UP = 0x01;
const UV = 0x04;
const BE = 0x08;
const BS = 0x10;
const AT = 0x40;

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

function encoded(text: string): string {
  return isoBase64URL.fromUTF8String(text);
}

/** A DER INTEGER of these big-endian bytes, without leading zeros and with a sign byte if needed. */
function derInteger(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start += 1;
  const trimmed = bytes.slice(start);
  const value = (trimmed[0] ?? 0) & 0x80 ? concat(Uint8Array.of(0), trimmed) : trimmed;
  return concat(Uint8Array.of(0x02, value.length), value);
}

/** WebCrypto's raw `r || s` as the DER sequence WebAuthn's ES256 signatures are. */
function toDer(raw: Uint8Array): Uint8Array<ArrayBuffer> {
  const body = concat(derInteger(raw.slice(0, 32)), derInteger(raw.slice(32)));
  return concat(Uint8Array.of(0x30, body.length), body);
}

export interface SoftPasskeyOptions {
  rpId?: string;
  origin?: string;
  /** Whether its password manager syncs it: the backup flags BE and BS. */
  synced?: boolean;
  /** Whether it checks a fingerprint, face, or PIN: the user verification flag UV. */
  userVerified?: boolean;
}

export type SoftPasskey = ReturnType<typeof softPasskey>;

export function softPasskey({
  rpId = "spirecrown.com",
  origin = "https://spirecrown.com",
  synced = true,
  userVerified = true,
}: SoftPasskeyOptions = {}) {
  const rawId = crypto.getRandomValues(new Uint8Array(16));
  const id = isoBase64URL.fromBuffer(rawId);
  const keys = crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]) as Promise<CryptoKeyPair>;
  const backup = synced ? BE | BS : 0;
  const verified = userVerified ? UV : 0;
  let counter = 0;
  let userHandle = "";

  function clientData(type: string, challenge: string): string {
    return JSON.stringify({ type, challenge, origin });
  }

  return {
    id,

    async create(
      options: PublicKeyCredentialCreationOptionsJSON,
    ): Promise<RegistrationResponseJSON> {
      userHandle = options.user.id;
      const { publicKey } = await keys;
      // The raw key is 0x04, then x, then y.
      const point = new Uint8Array(await crypto.subtle.exportKey("raw", publicKey));
      const coseKey = isoCBOR.encode(
        new Map<number, number | Uint8Array>([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, point.slice(1, 33)],
          [-3, point.slice(33)],
        ]),
      );
      const authData = concat(
        await sha256(new TextEncoder().encode(rpId)),
        Uint8Array.of(UP | verified | AT | backup),
        new Uint8Array(4),
        new Uint8Array(16),
        Uint8Array.of(0, rawId.length),
        rawId,
        coseKey,
      );
      const attestationObject = isoCBOR.encode(
        new Map<string, string | Map<number, number> | Uint8Array>([
          ["fmt", "none"],
          ["attStmt", new Map<number, number>()],
          ["authData", authData],
        ]),
      );
      return {
        id,
        rawId: id,
        type: "public-key",
        response: {
          clientDataJSON: encoded(clientData("webauthn.create", options.challenge)),
          attestationObject: isoBase64URL.fromBuffer(attestationObject),
          transports: ["internal"],
        },
        clientExtensionResults: {},
      };
    },

    async get(options: PublicKeyCredentialRequestOptionsJSON): Promise<AuthenticationResponseJSON> {
      counter += 1;
      const { privateKey } = await keys;
      const count = new Uint8Array(4);
      new DataView(count.buffer).setUint32(0, counter);
      const authData = concat(
        await sha256(new TextEncoder().encode(rpId)),
        Uint8Array.of(UP | verified | backup),
        count,
      );
      const data = clientData("webauthn.get", options.challenge);
      const signed = concat(authData, await sha256(new TextEncoder().encode(data)));
      const raw = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, signed);
      return {
        id,
        rawId: id,
        type: "public-key",
        response: {
          clientDataJSON: encoded(data),
          authenticatorData: isoBase64URL.fromBuffer(authData),
          signature: isoBase64URL.fromBuffer(toDer(new Uint8Array(raw))),
          ...(userHandle && { userHandle }),
        },
        clientExtensionResults: {},
      };
    },
  };
}
