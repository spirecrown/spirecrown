// The pages' calls to the API routes, and the words for everything that can go wrong. It loads
// neither the rules engine nor SimpleWebAuthn, so the play page's report dialog, the profile
// page, the leaderboard, and the service worker can use it. Each call answers `{ ok: true, data }`
// or `{ ok: false, problem }`, and never throws.
import type {
  AccountProblem,
  DailyArenas,
  DailyGames,
  DailyRequest,
  DailyStart,
  GameHistory,
  Leaderboard,
  Profile,
  TournamentList,
  TournamentPage,
  TournamentRequest,
} from "@spirecrown/protocol";
import { DAILY_GAMES } from "@spirecrown/protocol/daily";
import { PUSH_PATH } from "@spirecrown/protocol/notices";
import { TOURNAMENTS_PER_DAY } from "@spirecrown/protocol/tournament-words";
import { apiAddress } from "./address";
import { jsonPost } from "./post";

/** What the server refused, or what went wrong on the way: no network, or a ceremony refused. */
export type Problem =
  | AccountProblem
  | "network"
  /** The player closed the passkey sheet, or it timed out: making a passkey, or using one. */
  | "cancelled"
  | "sign-in-cancelled"
  /** This device already holds a passkey for the account. */
  | "exists"
  /** Another account took the name between its check and the passkey. */
  | "taken-late"
  /** The server serves a newer version of the protocol than this page's. */
  | "outdated";

/** What only the page finds wrong, or adds to a problem's words. */
type Noticed = "remove-it" | "remove-new" | "unsaved" | "unsupported" | "copy-failed";

export type Result<T> =
  | { ok: true; data: T }
  /**
   * `id`: the passkey, when the server doesn't know it. `over`: how many teams are past the
   * account's ceiling.
   */
  | { ok: false; problem: Problem; id?: string; over?: number };

/** Said when the account is in as many daily games as it may be, as the room's refusal says too. */
export const DAILY_LIMIT_TEXT = `You're in ${DAILY_GAMES} daily games, the most at once. Finish one, or call off one that hasn't begun, to start another.`;

/** The words for each problem, as the page shows them, beside a field or in the status line. */
export const PROBLEMS: Record<Problem | Noticed, string> = {
  length: "The name must be 2 to 20 characters.",
  start: "The name must start with a letter.",
  end: "The name must end with a letter or a number.",
  characters:
    "The name can only have letters, numbers, underscores, and hyphens, with no two underscores or hyphens in a row.",
  taken: "That name is taken. Try another.",
  "taken-late": "That name was just taken. Choose another.",
  unacceptable: "That name isn't allowed. Choose another.",
  terms: "Agree to the Terms of service to make an account.",
  cancelled: "The passkey wasn't made: it was cancelled or took too long. Try again.",
  "sign-in-cancelled": "Sign-in was cancelled or took too long. Try again.",
  exists: "This device already has a passkey for your account.",
  "unknown-passkey":
    "That passkey isn't for any Spirecrown account. It may be one you removed, or from an account that was deleted.",
  "remove-it": "Remove it from your password manager.",
  "remove-new": "Remove the passkey you just made from your password manager.",
  expired: "That took too long. Try again.",
  unverified: "The passkey couldn't be checked. Try again, or use another passkey.",
  "wrong-code": "That recovery code isn't right, or it has been used. Check it and try again.",
  unsaved: "Save the codes first: copy or download them, then tick the box.",
  unsupported: "This browser can't use passkeys. Use a recent Safari, Chrome, Edge, or Firefox.",
  rate: "Too many tries from your network. Wait a minute and try again.",
  network: "Spirecrown couldn't be reached. Check your connection and try again.",
  outdated: "This version of Spirecrown is out of date. Reload the page to update it.",
  "signed-out": "You were signed out. Sign in again.",
  "last-passkey": "This is your only passkey. Add another before removing it.",
  confirm: "Confirm it's you with your passkey.",
  "copy-failed": "Copying didn't work here. Select the codes and copy them, or download them.",
  closed: "Your account is closed.",
  "not-moderator": "This page is for Spirecrown's moderators.",
  verify:
    "That passkey didn't check your fingerprint, face, or PIN. Use one that does, or turn on its PIN.",
  self: "You can't act on your own account.",
  guest: "Only a player with an account can be reported.",
  "no-seat": "This browser didn't play in this game, so it can't report it.",
  gone: "This game's room has closed, so it can't be reported from here.",
  reported: "You've already reported this player for this game.",
  "reports-today": "You've sent 10 reports today. You can send more tomorrow.",
  "not-due": "Your name can't be changed. Reload the page.",
  "not-found": "That player or report no longer exists.",
  state: "The account changed since you opened it. Here it is now.",
  "teams-full": "Your account can keep 100 teams.",
  "no-game": "There's no game at this link.",
  "push-off": "Notifications aren't available on Spirecrown yet.",
  "push-service":
    "This browser sends notifications through a service Spirecrown doesn't know, so it can't notify you here.",
  "daily-limit": DAILY_LIMIT_TEXT,
  "tournament-limit": `You've created ${TOURNAMENTS_PER_DAY} tournaments today, the most in a day. Try again tomorrow.`,
  started: "It has already started, so it can't be cancelled.",
  // The page never sends these: the server's answer to a request it didn't expect.
  malformed: "Something went wrong. Reload the page and try again.",
  origin: "Something went wrong. Reload the page and try again.",
  "other-account": "Something went wrong. Reload the page and try again.",
};

/**
 * Wraps a page's actions so that one runs at a time: a second press while a request or a
 * ceremony is under way does nothing.
 */
export function oneAtATime(): (run: () => Promise<void>) => () => void {
  let busy = false;
  return (run) => () => {
    if (busy) return;
    busy = true;
    run().finally(() => (busy = false));
  };
}

/**
 * A request to an API route, at the protocol's version, its body as JSON for a `POST`; with
 * `keepalive`, it outlives the page that sends it.
 */
export async function api<T>(
  path: string,
  {
    method = "POST",
    body = {},
    keepalive = false,
  }: { method?: string; body?: object; keepalive?: boolean } = {},
): Promise<Result<T>> {
  let response: Response;
  try {
    const init = method === "POST" ? jsonPost(body) : { method };
    response = await fetch(apiAddress(path), keepalive ? { ...init, keepalive } : init);
  } catch {
    return { ok: false, problem: "network" };
  }
  const data = (await response.json().catch(() => ({}))) as T & {
    problem?: Problem;
    id?: string;
    over?: number;
  };
  if (response.ok) return { ok: true, data };
  // A 429 with no words of its own is the rate limit's, and a 410 the server's version's.
  const problem =
    data.problem ??
    (response.status === 429 ? "rate" : response.status === 410 ? "outdated" : "malformed");
  return {
    ok: false,
    problem,
    ...(data.id && { id: data.id }),
    ...(data.over !== undefined && { over: data.over }),
  };
}

/** A page of games from this route, newest first; `before` is the cursor the last page gave. */
export function gamesAt(path: string, before?: string): Promise<Result<GameHistory>> {
  const after = before === undefined ? "" : `?before=${encodeURIComponent(before)}`;
  return api(`${path}${after}`, { method: "GET" });
}

/** The profile of the player with this name. */
export function profile(name: string): Promise<Result<Profile>> {
  return api(`/api/players/${name}`, { method: "GET" });
}

/** The leaderboard: the list, highest first, and when it was made. */
export function leaderboard(): Promise<Result<Leaderboard>> {
  return api("/api/leaderboard", { method: "GET" });
}

/** A page of the named player's games. */
export function playerGames(name: string, before?: string): Promise<Result<GameHistory>> {
  return gamesAt(`/api/players/${name}/games`, before);
}

/** The server's public key for notifications, in base64url; `push-off` on a server with none. */
export function pushKey(): Promise<Result<{ key: string }>> {
  return api(PUSH_PATH, { method: "GET" });
}

/** Keeps this browser's push subscription with the sign-in. */
export function subscribePush(subscription: PushSubscriptionJSON): Promise<Result<null>> {
  return api(PUSH_PATH, { body: subscription });
}

/** Forgets the sign-in's push subscription. */
export function unsubscribePush(): Promise<Result<null>> {
  return api(PUSH_PATH, { method: "DELETE" });
}

/** Starts a daily game: the room the player opened, or the arena Quick game sat them at. */
export function startDaily(request: DailyRequest): Promise<Result<DailyStart>> {
  return api("/api/daily", { body: request });
}

/** The account's daily games, its turns first, and how many it may be in. */
export function dailyGames(): Promise<Result<DailyGames>> {
  return api("/api/daily", { method: "GET" });
}

/** How many daily arenas wait at each turn time. */
export function dailyArenas(): Promise<Result<DailyArenas>> {
  return api("/api/daily/arenas", { method: "GET" });
}

/** Creates a tournament: its id. */
export function createTournament(request: TournamentRequest): Promise<Result<{ id: string }>> {
  return api("/api/tournaments", { body: request });
}

/** The listed tournaments: in progress, upcoming, and the last finished. */
export function tournaments(): Promise<Result<TournamentList>> {
  return api("/api/tournaments", { method: "GET" });
}

/** The tournament, and once it has finished, this page of its standings. */
export function tournamentPage(id: string, page = 1): Promise<Result<TournamentPage>> {
  return api(`/api/tournaments/${id}${page > 1 ? `?page=${page}` : ""}`, { method: "GET" });
}

/** Cancels the tournament, which its creator may do before the start. */
export function cancelTournament(id: string): Promise<Result<null>> {
  return api(`/api/tournaments/${id}`, { method: "DELETE" });
}
