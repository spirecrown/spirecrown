import * as z from "zod";
import { idPattern, newId } from "./ids";
import { liveTurnTime, parseWith } from "./messages";
import { isRatable } from "./ratings";
import type { RatedPlayer } from "./ratings";

const SEEK_LENGTH = 8;
const SEEK_ID = idPattern(SEEK_LENGTH);

/** Whether the text is a seek id: 8 characters of the room ids' alphabet, 40 bits. */
export function isSeekId(text: string): boolean {
  return SEEK_ID.test(text);
}

/** A new seek id, drawn by newId as a room id is. */
export function newSeekId(random: (bytes: number) => Uint8Array): string {
  return newId(random, SEEK_LENGTH);
}

/**
 * An arena's game: its turn time, and whether it is rated, which only isRatable allows. The lobby
 * pairs live games only; daily arenas are rooms listed in D1.
 */
const seekOptions = z
  .strictObject({ turnTime: liveTurnTime, rated: z.boolean() })
  .refine(({ turnTime, rated }) => !rated || isRatable(turnTime));
export type SeekOptions = z.infer<typeof seekOptions>;

const lobbyClientMessage = z.discriminatedUnion("type", [
  // Takes the oldest open seat with these options, or for a rated game the nearest rating, or opens
  // one.
  z.strictObject({ type: z.literal("seek"), options: seekOptions }),
  // Takes this seat.
  z.strictObject({ type: z.literal("sit"), seek: z.string().regex(SEEK_ID) }),
  // Closes the socket's own seat.
  z.strictObject({ type: z.literal("cancel") }),
  // The page holding this socket was hidden, or shown again.
  z.strictObject({ type: z.literal("away"), away: z.boolean() }),
]);
export type LobbyClientMessage = z.infer<typeof lobbyClientMessage>;

/** The message in this text, or null for anything that is not exactly one of LobbyClientMessage. */
export function parseLobbyMessage(text: string): LobbyClientMessage | null {
  return parseWith(lobbyClientMessage, text);
}

/** An open seat as every socket in the lobby sees it: who opened it only for a rated seat. */
export interface SeekView {
  id: string;
  options: SeekOptions;
  /** The player of a rated seat; a casual seat names no one. */
  player: RatedPlayer | null;
}

/** An arena game in play, as the lobby lists it for watching: nothing about who plays it. */
export interface LiveView {
  room: string;
  options: SeekOptions;
}

export type LobbyRefusal =
  | "malformed"
  | "rate"
  | "gone"
  | "own"
  | "busy"
  | "unavailable"
  /** A rated seat or seek from a socket with no account. */
  | "signed-out"
  /** The socket's player has been paired and its room is being made. */
  | "pairing";

/** Why a seat closed: someone sat in it, its owner closed it or left, or it grew old. */
export type SeekEnd = "taken" | "cancelled" | "left" | "expired";

/** Players are the open lobby sockets plus two for each game in play. */
export interface Counts {
  players: number;
  games: number;
}

export type LobbyServerMessage =
  /**
   * The first message on every socket: the open seats, the socket's own, the counts, and the
   * newest arena games in play, newest first, at most LIVE_GAMES.
   */
  | {
      type: "lobby";
      seeks: SeekView[];
      yours: string | null;
      counts: Counts;
      live: LiveView[];
      /** The socket's signed-in player, null for a guest. */
      you: RatedPlayer | null;
    }
  /** To its owner: the seat is open. */
  | { type: "seeking"; seek: SeekView }
  /** To everyone else: a seat opened. */
  | { type: "opened"; seek: SeekView }
  /** To everyone, the owner included. */
  | { type: "closed"; seek: string; why: SeekEnd }
  /** To the two players; their sockets then close, and each joins the room as with an invite. */
  | { type: "paired"; room: string; options: SeekOptions }
  /** The newest arena games in play, newest first, at most LIVE_GAMES, ride with the counts. */
  | { type: "counts"; counts: Counts; live: LiveView[] }
  | { type: "refused"; reason: LobbyRefusal };
