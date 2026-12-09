// The limits that keep one client from overloading a room, after OWASP's WebSocket Security
// Cheat Sheet. Every number is a guess, generous for two people playing one game. Room creation
// is limited too: 10 a minute per address, in wrangler.jsonc's CREATE_LIMIT binding.

/** A command is under 200 bytes and a join under 1 KiB; anything larger closes the socket (1009). */
export const MESSAGE_BYTES = 4 * 1024;

/** The window over which a socket's messages are counted. */
export const RATE_WINDOW_MS = 10_000;

/** A turn needs a handful of messages; past this many in a window each is refused with `rate`. */
export const RATE_REFUSE = 20;

/** A socket that reaches this many in a window is closed (1008). */
export const RATE_CLOSE = 40;

/** One socket a seat, and room for visitors and for reconnecting while an old socket lingers. */
export const SOCKETS_PER_ROOM = 6;

/** A socket that has not said hello in this long is closed, so idle sockets cannot fill a room. */
export const HELLO_MS = 10_000;

/** The body of `POST /api/rooms` is under 30 bytes; anything over this is refused (413). */
export const CREATE_BYTES = 1024;
