// What a push notification says, from the notice the server sends. It loads neither the engine
// nor Zod, so the service worker can import it (`@spirecrown/protocol/notices`).
import type { Result, Side } from "@spirecrown/engine";
import { isGameId, isRoomId, isTournamentId } from "./ids";

/**
 * What the server sends a device: a turn begun in a game whose page the player closed, or someone
 * sitting at the player's arena; in a daily game, also a turn almost out with no command given,
 * an opponent who joined and moves first, and the game's end; in a tournament, a game paired while
 * the player's page is hidden, and the start. The device writes the words.
 */
export type PushNotice =
  | { kind: "turn" | "hurry" | "begun"; room: string; opponent: string | null; deadline: number }
  | { kind: "sat"; room: string; opponent: string | null; rated: boolean }
  | { kind: "over"; room: string; opponent: string | null; game: string; outcome: Outcome }
  | { kind: "paired"; room: string; opponent: string; tournament: string }
  | { kind: "started"; tournament: string; name: string };

/** How a game ended for one side. */
export type Outcome = "won" | "lost" | "drew";

export function outcomeFor(side: Side, result: Result): Outcome {
  if (result.kind === "draw") return "drew";
  return result.winner === side ? "won" : "lost";
}

const OUTCOMES: Outcome[] = ["won", "lost", "drew"];

/** The longest tournament name a notice carries: "Arena by " and the longest account name. */
const NAME_CHARS = 40;

/** The route a page and the service worker post a subscription to. */
export const PUSH_PATH = "/api/push";

/** The words for a push whose payload can't be read: every push shows something. */
export const UNREAD = { title: "Spirecrown", body: "Something happened in one of your games." };

/** A notice's title and body; `clock` writes the deadline as the device tells the time. */
export function noticeWords(
  notice: PushNotice,
  clock: (at: number) => string,
): { title: string; body: string } {
  if (notice.kind === "started") return { title: `${notice.name} has begun`, body: STARTED_BODY };
  // A daily opponent is always an account, so one with no name has deleted it.
  const daily = notice.opponent ?? "a deleted player";
  switch (notice.kind) {
    case "paired":
      return {
        title: `Your tournament game against ${notice.opponent} is ready`,
        body: "Open it within a minute to play.",
      };
    case "turn":
      return {
        title: `Your turn against ${notice.opponent ?? "a guest"}`,
        body: surrenderBy(clock(notice.deadline)),
      };
    case "hurry":
      return {
        title: `Time is almost up against ${daily}`,
        body: surrenderBy(clock(notice.deadline)),
      };
    case "begun":
      return {
        title: `${daily} joined your game`,
        body: `${daily} moves first. You'll be told when it's your turn.`,
      };
    case "over":
      return { title: OVER_TITLES[notice.outcome](daily), body: OVER_BODY };
    case "sat":
      return {
        title: `${notice.opponent ?? "A guest"} sat at your arena`,
        body: `Your ${notice.rated ? "rated" : "casual"} game is starting.`,
      };
  }
}

/** A turn's body. Rule 3.17. */
function surrenderBy(deadline: string): string {
  return `Give a command by ${deadline}, or you surrender the game.`;
}

const OVER_TITLES: Record<Outcome, (opponent: string) => string> = {
  won: (opponent) => `You won against ${opponent}`,
  lost: (opponent) => `You lost against ${opponent}`,
  drew: (opponent) => `Your game against ${opponent} was a draw`,
};

const OVER_BODY = "Your daily game is over. Open it to see how it ended.";

const STARTED_BODY = "Open it to be paired.";

/**
 * What a notice is about, so that a newer notice of it replaces an unread older one: its game's
 * room, or a start's tournament.
 */
export function noticeTopic(notice: PushNotice): string {
  return notice.kind === "started" ? notice.tournament : notice.room;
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
  const { kind, room, opponent, deadline, rated, game, outcome, tournament, name } = data as Record<
    string,
    unknown
  >;
  const keys = Object.keys(data).length;
  const inTournament = typeof tournament === "string" && isTournamentId(tournament);
  if (kind === "started") {
    const named = typeof name === "string" && name.length <= NAME_CHARS;
    return inTournament && named && keys === 3 ? { kind, tournament, name } : null;
  }
  if (typeof room !== "string" || !isRoomId(room)) return null;
  if (kind === "paired") {
    const named = typeof opponent === "string";
    return inTournament && named && keys === 4 ? { kind, room, opponent, tournament } : null;
  }
  if (typeof opponent !== "string" && opponent !== null) return null;
  if (
    (kind === "turn" || kind === "hurry" || kind === "begun") &&
    typeof deadline === "number" &&
    keys === 4
  ) {
    return { kind, room, opponent, deadline };
  }
  if (kind === "sat" && typeof rated === "boolean" && keys === 4) {
    return { kind, room, opponent, rated };
  }
  if (
    kind === "over" &&
    typeof game === "string" &&
    isGameId(game) &&
    OUTCOMES.includes(outcome as Outcome) &&
    keys === 5
  ) {
    return { kind, room, opponent, game, outcome: outcome as Outcome };
  }
  return null;
}
