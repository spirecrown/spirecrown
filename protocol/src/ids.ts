// The ids and tokens of rooms, games, tournaments, and seats, base64url, which writes the tokens, and the codes
// a room or a tournament closes a socket with. It imports nothing, so that the pages that only check an id never load the messages' schemas.

/** The codes a room or a tournament closes a socket with, from RFC 6455's range for applications, 4000 to 4999. */
export const CLOSE = {
  /** A newer connection took the socket's seat, as when the game is open in another tab. */
  seatTaken: 4000,
  /** The socket asked for a version of the protocol the server doesn't serve. */
  outdated: 4012,
  /**
   * A tournament's socket once the tournament is cancelled or gone, an hour after its end, or one
   * opened to a tournament that doesn't exist: there is nothing to come back to.
   */
  gone: 4004,
} as const;

/** Lowercase Crockford base32: no i, l, o, or u, so that an id reads aloud without confusion. */
const ID_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
/** The length of a room's id and a game's. */
export const ID_LENGTH = 10;
export const ROOM_ID = idPattern(ID_LENGTH);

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
  return newId(random, ID_LENGTH);
}

/** A game's id: 10 characters of lowercase Crockford base32, drawn as a room's id is. */
export const GAME_ID = idPattern(ID_LENGTH);

export function isGameId(text: string): boolean {
  return GAME_ID.test(text);
}

/** A new game id, drawn by newId when the game begins. */
export function newGameId(random: (bytes: number) => Uint8Array): string {
  return newId(random, ID_LENGTH);
}

const SEAT_TOKEN_BYTES = 16;
export const SEAT_TOKEN = /^[\w-]{22}$/;

/** The bytes in base64url (RFC 4648 section 5): `-` and `_` for `+` and `/`, and no padding. */
export function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** The bytes a base64url text holds, or null for any other character or an impossible length. */
export function fromBase64url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[\w-]*$/.test(text) || text.length % 4 === 1) return null;
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** `bytes` random bytes in base64url. */
export function newToken(random: (bytes: number) => Uint8Array, bytes: number): string {
  return base64url(random(bytes));
}

/**
 * A new seat token: 16 random bytes in base64url, 22 characters. The player who joins draws it
 * and keeps it before asking for the seat, so that a join sent again finds the seat it took.
 */
export function newSeatToken(random: (bytes: number) => Uint8Array): string {
  return newToken(random, SEAT_TOKEN_BYTES);
}

const TOURNAMENT_LENGTH = 8;
export const TOURNAMENT_ID = idPattern(TOURNAMENT_LENGTH);

/** Whether the text is a tournament id: 8 characters of the room ids' alphabet. */
export function isTournamentId(text: string): boolean {
  return TOURNAMENT_ID.test(text);
}

/** A new tournament id: 8 characters of the room ids' alphabet, 40 bits, as lichess's are 8. */
export function newTournamentId(random: (bytes: number) => Uint8Array): string {
  return newId(random, TOURNAMENT_LENGTH);
}
