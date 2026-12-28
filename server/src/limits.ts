// The limits that keep one client from overloading a room or the lobby, after OWASP's WebSocket
// Security Cheat Sheet. Every number is a guess, generous for two people playing one game. Room
// creation, error reports, and game counts are limited too, to 10, 10, and 60 a minute per
// address, in wrangler.jsonc's CREATE_LIMIT, REPORT_LIMIT, and COUNT_LIMIT bindings. So are lobby
// connections, 20 a minute per address in LOBBY_LIMIT: a pairing closes two of them, so the rooms
// the lobby makes for one address stay within CREATE_LIMIT's 10. And so are watching sockets, 30
// a minute per address in WATCH_LIMIT, account requests, 30 a minute per address in AUTH_LIMIT,
// syncs, push subscription posts, and daily game starts, 30 a minute per account in SYNC_LIMIT,
// and reads of saved games, profiles, the leaderboard, and the daily arenas' counts, 60 a minute
// per address in ARCHIVE_LIMIT. The numbers for reports and moderation follow the accounts'.
import {
  GUEST_GAME_DAYS,
  LISTED_DAYS,
  REFRESH_MINUTES,
  SEAT_KEEP_DAYS,
} from "@spirecrown/protocol";

/** A command is under 200 bytes and a join under 1 KiB; anything larger closes the socket (1009). */
export const MESSAGE_BYTES = 4 * 1024;

/** The window over which a socket's messages are counted. */
export const RATE_WINDOW_MS = 10_000;

/** A turn needs a handful of messages; past this many in a window each is refused with `rate`. */
export const RATE_REFUSE = 20;

/** A socket that reaches this many in a window is closed (1008). */
export const RATE_CLOSE = 40;

/**
 * A player may say at most this many phrases in any window; Hearthstone allows an emote once
 * every few seconds.
 */
export const PHRASES_PER_WINDOW = 3;

/** The window over which a seat's phrases are counted. */
export const PHRASE_WINDOW_MS = 10_000;

/** One socket a seat, and room for visitors and for reconnecting while an old socket lingers. */
export const SOCKETS_PER_ROOM = 6;

/**
 * Spectators a room takes beside its SOCKETS_PER_ROOM; every message in the room goes to each of
 * them.
 */
export const WATCHERS_PER_ROOM = 50;

/**
 * Spectators' sockets one address may hold open in a room, so that one client can't fill it: a
 * household watching on a few screens stays well under it (a guess).
 */
export const WATCHERS_PER_ADDRESS = 10;

/** A socket that has not said hello in this long is closed, so idle sockets cannot fill a room. */
export const HELLO_MS = 10_000;

/**
 * The bodies of `POST /api/rooms` and `POST /api/counts` are under 200 bytes; anything over this
 * is refused (413).
 */
export const BODY_BYTES = 1024;

/**
 * A socket this quiet is closed. The client pings every 20 seconds, but Chrome runs the timers of
 * a tab hidden for five minutes only once a minute (intensive throttling), so a player waiting in
 * another tab pings a minute apart; this allows that minute and half a minute of slack.
 */
export const HEARTBEAT_MS = 90_000;

/**
 * A room the lobby made whose two players haven't both joined this long after it was made is
 * deleted, as a game nobody starts is aborted (a guess, in Chess.com's 15 to 60 seconds). The
 * notice that someone sat at an arena lives as long.
 */
export const ARRIVAL_MS = 60 * 1000;

/** A seat nobody takes in this long closes, so a stranger isn't paired with an empty chair. */
export const SEEK_LIFE_MS = 30 * 60 * 1000;

/** The lobby's alarm sweeps quiet sockets and old seats this often while any socket is open. */
export const SWEEP_MS = 30_000;

/** Changed counts go out at most this often: a count ten seconds old is good enough for a lobby. */
export const COUNTS_MS = 10_000;

/** More open seats than the lobby's list needs; past this many a new one is refused `busy`. */
export const LOBBY_SEEKS = 200;

/** A third of Cloudflare's 32,768 sockets an object, for memory and the cost of broadcasts. */
export const LOBBY_SOCKETS = 10_000;

/**
 * Lobby sockets open at once from one address (429), as many as LOBBY_LIMIT lets it open in a
 * minute: room for a household or a shared network, while one address can neither fill the lobby
 * nor make more than a few dozen seat changes a second for everyone to hear.
 */
export const LOBBY_SOCKETS_PER_ADDRESS = 20;

/** A failed report to the lobby or write to the archive is tried again this long after. */
export const RETRY_MS = 10_000;

/** Arena games in play listed for watching, newest first; lichess's current-games page shows 15. */
export const LIVE_GAMES = 15;

/**
 * The client's address, the key of every limit per address: a request's account is known
 * only after its limit is checked.
 */
export function addressOf(request: Request): string {
  return request.headers.get("cf-connecting-ip") ?? "";
}

const MINUTE = 60 * 1000;

/** How long a session lasts from sign-in: NIST SP 800-63B-4's overall timeout at AAL1. */
export const SESSION_MS = 30 * 24 * 60 * MINUTE;

/**
 * How long a proof lets a session remove a passkey, renew codes, or delete the account (a guess:
 * long enough to read the deletion dialog).
 */
export const FRESH_MS = 5 * MINUTE;

/** How long a WebAuthn challenge lasts: the ceremonies' timeout. */
export const CHALLENGE_MS = 5 * MINUTE;

/** An app's one-time code is exchanged at once. */
export const APP_CODE_MS = 60 * 1000;

/** A registration response is under 2 KiB; an account request's body over this is refused (413). */
export const ACCOUNT_BYTES = 8 * 1024;

/**
 * How long a passkey proof with user verification opens the moderator routes: NIST SP 800-63B-4's
 * AAL2 inactivity timeout; asking every hour also meets its 24-hour overall timeout.
 */
export const MOD_VERIFIED_MS = 60 * MINUTE;

/** A day: the window REPORTS_PER_DAY counts over, and the unit of a mute. */
export const DAY_MS = 24 * 60 * MINUTE;

/** A game with no signed-in player is deleted this long after it ends. */
export const GUEST_GAME_MS = GUEST_GAME_DAYS * DAY_MS;

/**
 * A guest seat's token hash is kept this long after its game ends, as long as a browser keeps the
 * token: no sign-up could claim the game with it after.
 */
export const SEAT_HASH_MS = SEAT_KEEP_DAYS * DAY_MS;

/** Lichess caches a finished game's thumbnail for 10 days; the picture's max-age, in seconds. */
export const PICTURE_MAX_AGE = 10 * 24 * 60 * 60;

/** The reports one account may send in a day (a guess: room for several bad opponents). */
export const REPORTS_PER_DAY = 10;

/** A resolved report and its game, past the six months an appeal has (a guess). */
export const REPORT_KEEP_MS = 365 * DAY_MS;

/**
 * How long the moderation log keeps a row: BGB §195's three years, inside which an action could be
 * disputed. migrations/0002_moderation.sql's mod_log_kept trigger holds the same number.
 */
export const MOD_LOG_MS = 3 * 365 * DAY_MS;

/**
 * A sync's body: the Fetch standard's 64 KiB for keepalive requests, so a sync can outlive its
 * page.
 */
export const SYNC_BYTES = 64 * 1024;

/**
 * How long a deleted team is remembered, against an older copy on a device unused that long (a
 * guess).
 */
export const TOMBSTONE_MS = 365 * DAY_MS;

/** The leaderboard lists an account while its last rated game ended less than this long ago. */
export const LISTED_MS = LISTED_DAYS * DAY_MS;

// The Cron Triggers, as wrangler.jsonc lists them; a test holds the two equal.
export const SWEEP_CRON = "0 4 * * *";
export const LEADERBOARD_CRON = `*/${REFRESH_MINUTES} * * * *`;

/** A rated arena's wait bonus a step: lichess's pool score, lila `MatchMaking.scala`. */
export const WAIT_BONUS = 12;

/** The most a wait bonus grows to: lichess's pool score, lila `MatchMaking.scala`. */
export const WAIT_BONUS_MAX = 400;

/**
 * Taken off the score when both ratings are provisional: lichess's pool score, lila
 * `MatchMaking.scala`.
 */
export const BOTH_PROVISIONAL = 30;

/** A rated arena's wait counts in sweeps, as lichess's counts in missed waves; a guess. */
export const WAIT_STEP_MS = SWEEP_MS;

/** A notice goes to this many of an account's devices, the most recently seen; lichess's number. */
export const PUSH_DEVICES = 5;

/**
 * A push service that hasn't answered in this long is given up on, so that the room or lobby that
 * sends the notice isn't held (a guess: the services answer in well under a second).
 */
export const PUSH_TIMEOUT_MS = 5 * 1000;

/**
 * A daily room whose second player hasn't come is deleted this long after it was made: lichess's
 * life for a challenge to a named player.
 */
export const DAILY_WAITING_MS = 14 * DAY_MS;

/** A daily turn's reminder goes when this share of it has passed: lichess's CorresAlarm rings at 8/10. */
export const HURRY_SHARE = 0.8;

/** How long a push service holds a game's end for a device that is offline (a guess: news worth a week). */
export const OVER_TTL_S = 7 * 24 * 60 * 60;

/** How long a VAPID token is good for; RFC 8292 allows at most 24. */
export const VAPID_HOURS = 12;

// Arena tournaments, after lichess's arena (lila's `modules/tournament`): the reasons are the
// tournaments plan's.

/** Waves are checked this often while two or more players wait: lila reaches a large arena every 2 seconds. */
export const PAIRING_MS = 2_000;

/** Two players who waited this long make a wave due: lila's `WaitingUsers` cap for a long clock. */
export const WAITED_MS = 50_000;

/** For this long after the start, players are paired in order of rating: lila's `isRecentlyStarted`. */
export const OPENING_MS = 15_000;

/** Under this many players, a tournament pairs at once when most are waiting: lila's small arena. */
export const SMALL_TOURNAMENT = 30;

/** A small tournament's wave is due while those not paused are at most this many times those waiting. */
export const SMALL_RATIO = 1.5;

/** Waiting players are matched in groups of at most this many: lila's `maxGroupSize`. */
export const GROUP_SIZE = 100;

/** A draw before this turn scores nothing: lila's quick draw, in turns as it counts plies. */
export const QUICK_DRAW_TURNS = 20;

/** A draw this long scores even after another draw: lila's long game. */
export const LONG_GAME_TURNS = 60;

/** A game's performance is the opponent's rating plus this for a win, minus it for a loss: lila's. */
export const PERFORMANCE_STEP = 500;

/** A top player's first pause lasts this long before they may resume: lila's `Pause`. */
export const PAUSE_FIRST_MS = 10_000;

/** A top player's later pauses last this long: lila's cap, which every Spirecrown game reaches. */
export const PAUSE_LATER_MS = 120_000;

/** After this long without a pause, the next is a first pause again: lila's `Pause`. */
export const PAUSE_RESET_MS = 20 * 60_000;

/** Only players this high in the standings wait to resume: lila's `ranking < 7`. */
export const PAUSE_RANKS = 6;

/** An account may join or resume this many times in JOIN_WINDOW_MS: lila's `tourJoinOrResume`. */
export const JOINS_PER_WINDOW = 30;
export const JOIN_WINDOW_MS = 10 * 60_000;

/** A tournament's standings go out at most this often: a table changing faster can't be read (a guess). */
export const STANDINGS_MS = 2_000;

/**
 * A tournament reads its players' names again this often while anyone looks, so that a rename or a
 * deleted account shows within it (a guess: a minute is soon enough for a name).
 */
export const NAMES_MS = 60_000;

/** The lobby's reason: a third of Cloudflare's 32,768 sockets an object. */
export const TOURNAMENT_SOCKETS = 10_000;

/**
 * A finished tournament's object keeps its sockets this long after D1 holds its results, as a room
 * keeps a finished game an hour.
 */
export const TOURNAMENT_FINISHED_MS = 60 * 60_000;
