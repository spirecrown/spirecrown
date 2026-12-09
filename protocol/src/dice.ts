import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import type { Played } from "./messages";

const SEED_BYTES = 32;

/** A new secret seed for one game: 32 random bytes, in hex. */
export function newSeed(random: (bytes: number) => Uint8Array): string {
  return bytesToHex(random(SEED_BYTES));
}

/** What the room sends before play so that it cannot change the seed later: its SHA-256, in hex. */
export function commitTo(seed: string): string {
  return bytesToHex(sha256(hexToBytes(seed)));
}

/**
 * The game's draw number `index`, from 0 up to but not including 100: the first 4 bytes of
 * HMAC-SHA-256 keyed by the seed over the index as 4 big-endian bytes, as a fraction of 2^32.
 */
export function rollAt(seed: string, index: number): number {
  const message = new Uint8Array(4);
  new DataView(message.buffer).setUint32(0, index);
  const mac = hmac(sha256, hexToBytes(seed), message);
  return (new DataView(mac.buffer, mac.byteOffset).getUint32(0) / 2 ** 32) * 100;
}

/** Whether the seed matches the commitment and every roll in the record came from it, in order. */
export function checkDice(seed: string, commitment: string, record: Played[]): boolean {
  if (commitTo(seed) !== commitment) return false;
  let index = 0;
  return record.every((entry) => entry.rolls.every((roll) => roll === rollAt(seed, index++)));
}
