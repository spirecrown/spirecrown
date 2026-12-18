// The ids and tokens of rooms and seats, and the codes a room closes a socket with. It imports
// nothing, so that the pages that only check an id never load the messages' schemas.

/** The codes the room closes a socket with, from RFC 6455's range for applications, 4000 to 4999. */
export const CLOSE = {
  /** A newer connection took the socket's seat, as when the game is open in another tab. */
  seatTaken: 4000,
  /** The socket asked for a version of the protocol the server doesn't serve. */
  outdated: 4012,
} as const;

/** Lowercase Crockford base32: no i, l, o, or u, so that an id reads aloud without confusion. */
const ID_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
const ROOM_LENGTH = 10;
export const ROOM_ID = idPattern(ROOM_LENGTH);

/** Matches ids of this many characters of the id alphabet, and nothing else. */
export function idPattern(length: number): RegExp {
  return new RegExp(`^[${ID_ALPHABET}]{${length}}$`);
}

/** A new id of this length, a character from each random byte (32 divides 256: each is uniform). */
export function newId(random: (bytes: number) => Uint8Array, length: number): string {
  return Array.from(random(length), (byte) => ID_ALPHABET.charAt(byte % 32)).join("");
}

/** Whether the text is a room id: 10 characters of lowercase Crockford base32, 50 bits. */
export function isRoomId(text: string): boolean {
  return ROOM_ID.test(text);
}

/** A new room id, drawn by newId. */
export function newRoomId(random: (bytes: number) => Uint8Array): string {
  return newId(random, ROOM_LENGTH);
}

const SEAT_TOKEN_BYTES = 16;
export const SEAT_TOKEN = /^[\w-]{22}$/;

/** `bytes` random bytes in base64url. */
export function newToken(random: (bytes: number) => Uint8Array, bytes: number): string {
  const text = btoa(String.fromCharCode(...random(bytes)));
  return text.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/**
 * A new seat token: 16 random bytes in base64url, 22 characters. The player who joins draws it
 * and keeps it before asking for the seat, so that a join sent again finds the seat it took.
 */
export function newSeatToken(random: (bytes: number) => Uint8Array): string {
  return newToken(random, SEAT_TOKEN_BYTES);
}
