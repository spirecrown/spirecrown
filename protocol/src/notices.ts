// What a push notification says, from the notice the server sends. It loads neither the engine
// nor Zod, so the service worker can import it (`@spirecrown/protocol/notices`).
import { isRoomId } from "./ids";

/**
 * What the server sends a device: a turn begun in a game whose page the player closed, or someone
 * sitting at the player's arena. The device writes the words.
 */
export type PushNotice =
  | { kind: "turn"; room: string; opponent: string | null; deadline: number }
  | { kind: "sat"; room: string; opponent: string | null; rated: boolean };

/** The route a page and the service worker post a subscription to. */
export const PUSH_PATH = "/api/push";

/** The words for a push whose payload can't be read: every push shows something. */
export const UNREAD = { title: "Spirecrown", body: "Something happened in one of your games." };

/** A notice's title and body; `clock` writes the deadline as the device tells the time. */
export function noticeWords(
  notice: PushNotice,
  clock: (at: number) => string,
): { title: string; body: string } {
  if (notice.kind === "turn") {
    return {
      title: `Your turn against ${notice.opponent ?? "a guest"}`,
      // Rule 3.17.
      body: `Give a command by ${clock(notice.deadline)}, or you surrender the game.`,
    };
  }
  return {
    title: `${notice.opponent ?? "A guest"} sat at your arena`,
    body: `Your ${notice.rated ? "rated" : "casual"} game is starting.`,
  };
}

/** The notice in this text, or null for anything that isn't exactly one. */
export function readNotice(text: string): PushNotice | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const { kind, room, opponent, deadline, rated } = data as Record<string, unknown>;
  const keys = Object.keys(data).length;
  if (typeof room !== "string" || !isRoomId(room)) return null;
  if (typeof opponent !== "string" && opponent !== null) return null;
  if (kind === "turn" && typeof deadline === "number" && keys === 4) {
    return { kind, room, opponent, deadline };
  }
  if (kind === "sat" && typeof rated === "boolean" && keys === 4) {
    return { kind, room, opponent, rated };
  }
  return null;
}
