import { isTile, UNITS } from "@spirecrown/engine";
import type { Command, GameState, Placement, Side, UnitType } from "@spirecrown/engine";
import * as z from "zod";
import { consistent, ENDINGS, LESSON_IDS, LEVELS, MAX_TURNS } from "./counts";
import type { GameCount } from "./counts";
import { PHRASES } from "./phrases";
import type { Phrase } from "./phrases";
import { REPORT_LIMITS, scrubbed } from "./report";
import type { ErrorReport } from "./report";

// Parsers are interpreted, never compiled with `Function`, which the site's CSP forbids.
z.config({ jitless: true });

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

const turnTime = z.enum(["standard", "long"]);
export type TurnTime = z.infer<typeof turnTime>;

export const roomOptions = z.strictObject({ turnTime });
export type RoomOptions = z.infer<typeof roomOptions>;

const onBoard = ({ x, y }: { x: number; y: number }) => isTile(x, y);

const tile = z.strictObject({ x: z.int(), y: z.int() }).refine(onBoard);

const placement = z
  .strictObject({ type: z.enum(Object.keys(UNITS) as UnitType[]), x: z.int(), y: z.int() })
  .refine(onBoard);

const unit = z.string().regex(/^[ns]\d{1,2}$/);

/**
 * The services a phone's notification address belongs to: Apple's, its sandbox for builds Xcode
 * installs, and Firebase Cloud Messaging on Android.
 */
export const PUSH_SERVICES = ["apns", "apns-sandbox", "fcm"] as const;

const pushTarget = z.strictObject({
  service: z.enum(PUSH_SERVICES),
  token: z.string().regex(/^[\w:-]{1,1024}$/),
});
/** Where a phone app is told it's the player's turn while it is in the background. */
export type PushTarget = z.infer<typeof pushTarget>;

/** The services the server can send to, as the room tells the page: the sandbox is Apple's too. */
export type PushSender = Exclude<PushTarget["service"], "apns-sandbox">;

/** What a player may send as a command: no `timeout`, and `surrender` names no side. */
const playerCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("move"), unit, to: tile }),
  z.strictObject({ type: z.literal("attack"), unit, target: tile }),
  z.strictObject({ type: z.literal("special"), unit }),
  z.strictObject({ type: z.literal("face"), unit, direction: z.enum(["N", "E", "S", "W"]) }),
  z.strictObject({ type: z.literal("pass") }),
  z.strictObject({ type: z.literal("surrender") }),
]);
export type PlayerCommand = z.infer<typeof playerCommand>;

const clientMessage = z.discriminatedUnion("type", [
  // The first message on every socket.
  z.strictObject({ type: z.literal("hello"), token: z.string().nullable() }),
  // Takes the free seat under the player's own token, or finds the seat that token already took.
  // Rule 2.1 allows at most ten units; validateTeam checks the rest.
  z.strictObject({
    type: z.literal("join"),
    team: z.array(placement).max(10),
    token: z.string().regex(SEAT_TOKEN),
  }),
  // `at` is the length of the record the player saw.
  z.strictObject({ type: z.literal("command"), command: playerCommand, at: z.int().nonnegative() }),
  z.strictObject({ type: z.literal("rematch") }),
  // The seat's notification address in a phone app, or null to stop notifications.
  z.strictObject({ type: z.literal("push"), target: pushTarget.nullable() }),
  // One of the six fixed phrases; there is no free text.
  z.strictObject({ type: z.literal("phrase"), phrase: z.enum(PHRASES) }),
]);
export type ClientMessage = z.infer<typeof clientMessage>;

const errorReport: z.ZodType<ErrorReport> = z.strictObject({
  kind: z.enum(["error", "rejection"]),
  message: z.string().min(1).max(REPORT_LIMITS.message).transform(scrubbed),
  stack: z.string().max(REPORT_LIMITS.stack).transform(scrubbed),
  build: z
    .string()
    .regex(/^[\w.-]+$/)
    .max(REPORT_LIMITS.build),
  page: z
    .string()
    .regex(/^\/[^?#\s\p{Cc}]*$/u)
    .max(REPORT_LIMITS.page),
});

const gameCount: z.ZodType<GameCount> = z
  .strictObject({
    event: z.enum(["game-started", "game-ended", "lesson-started", "lesson-ended"]),
    // Online games are counted by their room, never by a page.
    mode: z.enum(["computer", "screen", "lesson"]),
    level: z.enum([...LEVELS, ...LESSON_IDS, ""]),
    ending: z.enum([...ENDINGS, ""]),
    winner: z.enum(["player", "computer", ""]),
    turns: z.int().min(0).max(MAX_TURNS),
  })
  .refine(consistent);

/** The JSON in this text if the schema accepts it exactly, else null. */
export function parseWith<T>(schema: z.ZodType<T>, text: string): T | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = schema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

/** The message in this text, or null for anything that is not exactly one of ClientMessage. */
export function parseClientMessage(text: string): ClientMessage | null {
  return parseWith(clientMessage, text);
}

/** The body of `POST /api/rooms`, or null for anything that is not exactly RoomOptions. */
export function parseRoomOptions(text: string): RoomOptions | null {
  return parseWith(roomOptions, text);
}

/** The body of `POST /api/errors`, or null for anything that is not exactly an ErrorReport. */
export function parseErrorReport(text: string): ErrorReport | null {
  return parseWith(errorReport, text);
}

/**
 * The body of `POST /api/counts`: a game at a page's own screen or a lesson, or null for anything
 * that is not exactly one.
 */
export function parseGameCount(text: string): GameCount | null {
  return parseWith(gameCount, text);
}

export interface Setup {
  north: Placement[];
  south: Placement[];
  first: Side;
}

/** One applied command: who sent it ("clock" for a timeout), and the draws it used, in order. */
export interface Played {
  by: Side | "clock";
  command: Command;
  rolls: number[];
}

export type Phase = "waiting" | "playing" | "over";

export type Refusal =
  | "malformed"
  | "rate"
  | "no-room"
  | "full"
  | "not-seated"
  | "not-your-turn"
  | "stale"
  | "rule"
  | "team"
  | "over"
  | "phrase-rate"
  /** A moderator has muted this seat's phrases. */
  | "muted"
  /** A spectator's socket sent something other than its one hello. */
  | "watching"
  /** The room already has as many spectators as it takes. */
  | "crowded";

export interface SeatView {
  taken: boolean;
  connected: boolean;
  rematch: boolean;
  /** The account's name if the player is signed in, null for a guest. */
  name: string | null;
}

export type ServerMessage =
  | {
      type: "room";
      phase: Phase;
      options: RoomOptions;
      you: Side | null;
      seats: Record<Side, SeatView>;
      /** The services the server has the credentials to notify through. */
      push: PushSender[];
      /** Spectators connected now, the caller included if it is one. */
      watchers: number;
      /** Spectators see this game a full round behind. */
      delayed: boolean;
    }
  | {
      type: "sync";
      setup: Setup;
      commitment: string;
      record: Played[];
      state: GameState;
      timeLeftMs: number;
    }
  | { type: "played"; entry: Played; state: GameState; timeLeftMs: number }
  /** `rules`: the engine's rule for `rule`, or validateTeam's list for `team`. */
  | { type: "refused"; reason: Refusal; rules?: string[] }
  | { type: "reveal"; seed: string }
  | { type: "phrase"; side: Side; phrase: Phrase };
