// What the key scripts share: a password from random bytes, and a secret file only its owner reads.
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** A password of 32 random bytes, in base64. */
export function newPassword(): string {
  return randomBytes(32).toString("base64");
}

/** Writes a secret readable only by its owner (mode 600), in a folder only they open (700). */
export function writeSecret(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, text, { mode: 0o600 });
}
