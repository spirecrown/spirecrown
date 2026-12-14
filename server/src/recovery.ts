// Recovery codes: ten an account, each 24 characters of Crockford base32 (120 random bits), shown
// once and kept only as SHA-256. NIST SP 800-63B-4, sec. 3.1.2.2, asks for a salted password hash
// only for look-up secrets shorter than 112 bits, so a plain SHA-256 is enough for these.
import { newId, RECOVERY_CODES } from "@spirecrown/protocol";

const CODE_LENGTH = 24;

/** The SHA-256 of the text's UTF-8. */
export async function sha256(text: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** SHA-256 as hex. Session tokens and app codes are kept by the same hash. */
export async function hashOf(text: string): Promise<string> {
  return Array.from(await sha256(text), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The code as it is hashed: lowercase, without spaces or hyphens, and with `i` and `l` read as `1`
 * and `o` as `0`, as Crockford's decoding reads them, so a misread character still works.
 */
export function normalizeCode(text: string): string {
  return text.toLowerCase().replace(/[\s-]/g, "").replace(/[il]/g, "1").replaceAll("o", "0");
}

/** New codes, shown uppercase in six groups of four, and their hashes for D1. */
export function newCodes(random: (bytes: number) => Uint8Array): {
  shown: string[];
  hashes: Promise<string[]>;
} {
  const shown = Array.from({ length: RECOVERY_CODES }, () =>
    (newId(random, CODE_LENGTH).toUpperCase().match(/.{4}/g) ?? []).join("-"),
  );
  return { shown, hashes: Promise.all(shown.map((code) => hashOf(normalizeCode(code)))) };
}
