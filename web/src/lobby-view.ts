import { otherSide, SIDES } from "@spirecrown/engine";
import type { Side } from "@spirecrown/engine";
import { isDaily } from "@spirecrown/protocol";
import { playerText } from "@spirecrown/protocol/ratings";
import { tournamentPath } from "@spirecrown/protocol/tournament-words";
import type { TurnTime } from "@spirecrown/protocol";
import { count } from "@spirecrown/protocol/words";
import { connectionText } from "./connection";
import { announce, copyField, createNotice, find, html, setText } from "./dom";
import type { Match } from "./match";
import { SIDE_NAMES, TURN_TIMES } from "./names";
import { reloadLatest } from "./offline";
import { watchLink } from "./online";
import type { OnlineGame, Screen } from "./online";
import { turnText } from "./panel";
import { phone } from "./phone";
import type { NotificationState, Phone } from "./phone";
import { updateAdvice } from "./rooms";
import { offerTeams } from "./setup";
import { shell, siteAddress } from "./site";
import { siteStorage } from "./storage";
import type { SiteStore } from "./storage";
import { findTeam } from "./team-code";
import type { SavedTeam } from "./team-store";
import { openNow, pairedText } from "./tournament-lines";
import type { Paired } from "./tournament-lines";

const HEADINGS: Partial<Record<Screen["kind"], (turnTime: TurnTime, arena: boolean) => string>> = {
  connecting: () => "Connecting to the game",
  waiting: (turnTime, arena) =>
    isDaily(turnTime) && arena ? "Your daily arena is open" : "Waiting for your opponent",
  arriving: (turnTime) => `Opponent found: ${TURN_TIMES[turnTime]}`,
  join: (turnTime) => `Join this game: ${TURN_TIMES[turnTime]}`,
  "watch-waiting": () => "This game hasn't begun",
  cancelled: () => "Game called off",
};

type Notices = Partial<Record<Screen["kind"], string>>;

const NOTICES: Notices = {
  full: "This game already has two players.",
  expired: "This game link has expired. Start a new game.",
  outdated: "Spirecrown was updated during your game. Update to carry on.",
  replaced:
    "This game is open in another tab, window, or device, which now has your seat. Reload to play here instead.",
  cancelled: "This game was called off before it began.",
  absent: "Your opponent didn't arrive, so there was no game. You're still in the tournament.",
};

/** What a paired player reads while the opponent the arenas found opens the room. */
const ARRIVING =
  "Waiting for them to arrive. The game starts when you are both in; if they aren't within a minute, you go back to the arenas.";

/** What a player in a tournament's room reads while the opponent opens it. */
function tournamentArriving(opponent: string): string {
  return `Waiting for ${opponent} to arrive. The game starts when you are both in. If they aren't here within a minute, there's no game and they're paused.`;
}

/** What a daily host's waiting panel adds: the game needn't keep the page open. */
const LEAVE =
  "You don't need to keep this page open: the game is in My games, and if notifications are on, you'll be told when it begins.";

/** How a daily room's game starts, as its host's waiting panel says: an invite, or an arena. */
const DAILY_WAITING = {
  invite: `The game starts when they open the link, sign in, and join. You will be North. ${LEAVE}`,
  arena: `The game starts when someone sits through Quick game, or opens this link. ${LEAVE}`,
};

/** A spectator's notices. */
const WATCHER_NOTICES: Notices = {
  expired: "This game is over and no longer kept.",
  outdated: "Spirecrown was updated during this game. Update to carry on watching.",
  crowded: "This game has as many spectators as it can take. Try again in a few minutes.",
};

/** The notices a reload mends; the rest need a new game. */
const RELOADED: Screen["kind"][] = ["outdated", "replaced", "crowded"];

/** What a spectator in a game marked delayed reads in place of the clock. */
const BEHIND = "You see this game one round behind the players, so that no one can coach them.";

/**
 * The spectators' line: "2 spectators", and for a player of a delayed game, "2 spectators.
 * Spectators see this game one round behind."; nothing while there are none.
 */
function watchersText(game: OnlineGame): string {
  const { watchers, delayed, side } = game;
  if (watchers === 0) return "";
  const watching = count(watchers, "spectator");
  return delayed && side ? `${watching}. Spectators see this game one round behind.` : watching;
}

/**
 * Who plays, once both seats are taken: a player's opponent, "Playing against keltz" or "Playing
 * against a guest", and for a spectator both players, "North: keltz. South: a guest.". A rated
 * game adds each rating and says so: "Playing against keltz, 1612. Rated.".
 */
function playersText(game: OnlineGame, board: boolean): string {
  const { side, names, ratings, rated } = game;
  const named = (each: Side) => {
    const rating = ratings[each];
    const name = names[each] ?? "a guest";
    return rating ? playerText({ name, rating }) : name;
  };
  if (!board) return "";
  if (side) return `Playing against ${named(otherSide(side))}${rated ? ". Rated." : ""}`;
  const both = SIDES.map((each) => `${SIDE_NAMES[each]}: ${named(each)}.`);
  return [...both, ...(rated ? ["Rated."] : [])].join(" ");
}

/**
 * The line about the players away: the opponent for a player, either side for a spectator. A daily
 * game is played away, so it has none.
 */
function awayText(game: OnlineGame): string {
  const { side, screen, status } = game;
  const board = screen.kind === "playing" || screen.kind === "over";
  if (status.connection !== "open" || !board || game.daily) return "";
  const lost = game.away
    .filter((each) => each !== side)
    .map((each) => `${SIDE_NAMES[each]} lost connection.`)
    .join(" ");
  if (!lost || screen.kind !== "playing") return lost;
  return `${lost} ${side ? "Their" : "The"} turn timer keeps running.`;
}

/** The player's choice to be notified on their turn, kept on the device: "on", or nothing. */
const NOTIFY_KEY = "spirecrown.turn-notifications";

/** What the turn switch's status line says. */
const NOTIFY_TEXT = {
  on: "On. Spirecrown will notify you on your turn while it's in the background.",
  off: "Off. You won't get notifications on your turn.",
  denied: "Notifications for Spirecrown are off in your phone's settings.",
  failed: "Notifications couldn't be turned on. Check your connection and try again.",
} as const;

/**
 * The online game's screens in play.html: the line saying the player's side, the connection, and
 * the opponent's; the waiting, arriving, joining, and connecting panels; and the notices. `update`
 * shows the game as it is now, and, once a tournament's opponent didn't arrive, the tournament's
 * next pairing, `paired`, with the link that opens it at once. When the game starts, focus moves to the board and the announcer
 * says who the player is and who moves first. The join panel offers the default team and
 * `offered`, with `chosen` first. In a phone app whose server can notify it, the online bar has the
 * turn switch, whose choice is kept in `storage`, and Share opens the system's share sheet. A
 * notice's Update or Reload reloads through `latest`, onto a new version if one waits. `leave`
 * unwires the screens, for the page's next game.
 */
export function createLobby(
  doc: Document,
  game: OnlineGame,
  board: { focus(): void },
  teams: { offered: SavedTeam[]; chosen: string } = { offered: [], chosen: "default" },
  device: Phone | null = phone(),
  storage: SiteStore = siteStorage(),
  latest: () => Promise<void> = reloadLatest,
): { update(paired?: Paired | null): void; leave(): void } {
  const main = find<HTMLElement>(doc, ".play-main");
  const bar = find<HTMLElement>(doc, "#online");
  const seat = find(bar, "#seat");
  const players = find(bar, "#players");
  const line = find(bar, "#connection");
  const away = find(bar, "#opponent");
  const watchers = find(bar, "#watchers");
  const delay = find<HTMLElement>(bar, ".delay");
  const flip = find<HTMLButtonElement>(bar, ".flip");
  const lobby = find<HTMLElement>(doc, "#lobby");
  const heading = find<HTMLElement>(lobby, "#lobby-heading");
  const panels = {
    connecting: find<HTMLElement>(lobby, ".lobby-connecting"),
    waiting: find<HTMLElement>(lobby, ".lobby-waiting"),
    arriving: find<HTMLElement>(lobby, ".lobby-arriving"),
    join: find<HTMLElement>(lobby, ".lobby-join"),
    "watch-waiting": find<HTMLElement>(lobby, ".lobby-watch-waiting"),
  };
  const turnTime = find(lobby, ".turn-time");
  const liveWaiting = find<HTMLElement>(lobby, ".live-waiting");
  const dailyWaiting = find<HTMLElement>(lobby, ".daily-waiting");
  const callOff = find<HTMLButtonElement>(lobby, ".call-off");
  const joinSignIn = find<HTMLElement>(lobby, ".join-sign-in");
  const joinChoice = find<HTMLElement>(lobby, ".join-choice");
  const invite = find<HTMLInputElement>(lobby, "#invite");
  const copy = find<HTMLButtonElement>(lobby, ".copy");
  const share = find<HTMLButtonElement>(lobby, ".share");
  const copied = find(lobby, ".copied");
  const team = find<HTMLSelectElement>(lobby, "#join-team");
  const join = find<HTMLButtonElement>(lobby, ".join");
  const joinStatus = find(lobby, ".join-status");
  const notice = find(lobby, ".notice");
  const actions = find<HTMLElement>(lobby, ".notice-actions");
  const reload = find<HTMLButtonElement>(lobby, ".reload");
  const newGame = find<HTMLElement>(lobby, ".new-game");
  const watchGame = find<HTMLAnchorElement>(lobby, ".watch-game");
  const watchOthers = find<HTMLElement>(lobby, ".watch-others");
  const openNowLink = find<HTMLAnchorElement>(lobby, ".open-now");
  const backToTournament = find<HTMLAnchorElement>(lobby, ".back-to-tournament");
  const arrivingText = find(lobby, ".arriving-text");
  const announcer = find(doc, "#announcer");
  const where = shell();
  const watcher = game.role === "watcher";
  const own = watcher ? WATCHER_NOTICES : NOTICES;
  // In an app a reload shows the same old pages, so the notice says how to update instead.
  const notices =
    where === "site"
      ? own
      : {
          ...own,
          outdated: `This copy of Spirecrown is too old to ${watcher ? "watch" : "play"} this game online. ${updateAdvice(where)}`,
        };
  const reloaded = where === "site" ? RELOADED : RELOADED.filter((kind) => kind !== "outdated");
  const notify = createSwitch(bar, game, device, storage);

  // The last room's "Link copied" is not this one's.
  copied.textContent = "";
  offerTeams(team, teams.offered, teams.chosen);
  share.hidden = !device && typeof navigator.share !== "function";

  const wiring = new AbortController();
  const { signal } = wiring;
  copy.addEventListener("click", async () => announce(copied, await copyField(invite, "Link")), {
    signal,
  });
  share.addEventListener(
    "click",
    () => {
      const shared = { title: "Spirecrown", text: "Play Spirecrown with me.", url: invite.value };
      // Closing the share sheet rejects, which needs no answer.
      (device ? device.share(shared) : navigator.share(shared)).catch(() => undefined);
    },
    { signal },
  );
  join.addEventListener(
    "click",
    () => {
      if (!game.joining) game.join(findTeam(team.value, teams.offered));
    },
    { signal },
  );
  callOff.addEventListener("click", () => void game.cancel(), { signal });
  reload.addEventListener("click", () => void latest(), { signal });

  let shown: Screen["kind"] | null = null;
  const tell = createNotice(doc, notice);
  watchGame.href = watchLink(game.room);

  /** Who moves first, or whose move it is, said to a spectator as the game shows. */
  function watched(from: Screen["kind"] | null, first: Side, match: Match): string {
    const opening = `${SIDE_NAMES[first]} moves first.`;
    if (from === "over") return `Rematch. ${opening}`;
    return `You are watching. ${match.played === 0 ? opening : `${turnText(match)}.`}`;
  }

  /** Who the player is and who moves first, said as the game begins. */
  function begun(from: Screen["kind"] | null): void {
    const { side, first, match } = game;
    if (watcher && first && match) {
      announce(announcer, watched(from, first, match));
      board.focus();
      return;
    }
    if (!side || !first || !match) return;
    const you = `You are ${SIDE_NAMES[side]}.`;
    const opening = `${SIDE_NAMES[first]} moves first.`;
    // A paired player may be seated as the game begins, straight from connecting.
    const joined =
      from === "waiting" ||
      from === "join" ||
      from === "arriving" ||
      (from === "connecting" && game.role === "paired");
    const said = joined
      ? `Your opponent joined. ${you} ${opening}`
      : from === "over"
        ? `Rematch. ${you} ${opening}`
        : `Back in the game. ${you} ${turnText(match)}.`;
    announce(announcer, said);
    board.focus();
  }

  /** Where focus goes on a screen other than the board's. */
  function focusOn(kind: Screen["kind"]): void {
    if (kind in HEADINGS) heading.focus();
    else if (reloaded.includes(kind)) reload.focus();
    else if (kind === "full") watchGame.focus();
    else if (kind === "absent") backToTournament.focus();
    else if (kind in notices) (watcher ? watchOthers : newGame).focus();
  }

  /** What the join panel says of a join asked for: on its way, or waiting for the connection. */
  function joinText(): string {
    if (!game.joining) return "";
    return game.status.connection === "open"
      ? "Joining…"
      : "Not connected. You will join once the connection is back.";
  }

  function update(paired: Paired | null = null): void {
    const { screen, side, status, problem } = game;
    const { kind } = screen;
    const board = kind === "playing" || kind === "over";
    const next = kind === "absent" ? paired : null;
    const note = next ? `${notices[kind]} ${pairedText(next.opponent)}` : notices[kind];
    // The waiting screen's problem is a call-off that couldn't be sent.
    const refused =
      (kind === "join" || kind === "connecting" || kind === "waiting") && problem ? problem : "";
    main.dataset["screen"] = kind;

    bar.hidden = note !== undefined;
    setText(seat, side ? `You are ${SIDE_NAMES[side]}` : watcher ? "You are watching" : "");
    setText(players, playersText(game, board));
    setText(line, connectionText(status.connection, status.attempt));
    setText(away, awayText(game));
    setText(watchers, watchersText(game));
    delay.hidden = !watcher || !game.delayed;
    setText(delay, delay.hidden ? "" : BEHIND);
    flip.hidden = !watcher || !board;
    flip.setAttribute("aria-pressed", String(game.match?.isFlipped ?? false));

    notify.update();

    lobby.hidden = board;
    const title = HEADINGS[kind];
    const time = "turnTime" in screen ? screen.turnTime : "standard";
    heading.hidden = !title;
    const { tournament } = game;
    const opponent = (side && game.names[otherSide(side)]) ?? "your opponent";
    if (tournament && kind === "arriving") {
      // The tournament's name links back to its page.
      const href = siteAddress(tournamentPath(tournament.id));
      const named = html(doc, "a", { href }, tournament.name);
      if (heading.textContent !== `${tournament.name}: your game against ${opponent}`) {
        heading.replaceChildren(named, `: your game against ${opponent}`);
      }
    } else {
      setText(heading, title?.(time, game.arena) ?? "");
    }
    setText(arrivingText, tournament ? tournamentArriving(opponent) : ARRIVING);
    panels.connecting.hidden = kind !== "connecting";
    panels.waiting.hidden = kind !== "waiting";
    panels.arriving.hidden = kind !== "arriving";
    panels.join.hidden = kind !== "join";
    panels["watch-waiting"].hidden = kind !== "watch-waiting";
    if (screen.kind === "waiting") invite.value = screen.link;
    setText(turnTime, TURN_TIMES[time]);
    const { daily } = game;
    liveWaiting.hidden = daily;
    dailyWaiting.hidden = !daily;
    setText(dailyWaiting, daily ? DAILY_WAITING[game.arena ? "arena" : "invite"] : "");
    callOff.hidden = !daily;
    // A daily seat is an account's, so a guest is asked to sign in instead of joining.
    const signIn = daily && !game.signedIn;
    joinSignIn.hidden = !signIn;
    joinChoice.hidden = signIn;
    join.setAttribute("aria-disabled", String(game.joining));
    setText(joinStatus, joinText());
    // A host refused on the way to its seat can only start again.
    actions.hidden = !note && !(refused && kind === "connecting");
    reload.hidden = !reloaded.includes(kind);
    // A reload onto the new version the server runs is an update.
    setText(reload, kind === "outdated" ? "Update" : "Reload");
    watchGame.hidden = kind !== "full";
    newGame.hidden = watcher || kind === "absent";
    watchOthers.hidden = !watcher;
    openNowLink.hidden = !next;
    if (next) openNowLink.href = openNow(next.room).href;
    backToTournament.hidden = kind !== "absent";
    if (tournament) backToTournament.href = siteAddress(tournamentPath(tournament.id));

    const changed = kind !== shown;
    const from = shown;
    shown = kind;
    // The notice: a screen's own, or what the room refused before the game began. Focus moves
    // after its alert, so that the alert is read whole.
    const focus = changed && note !== undefined;
    tell(note ?? refused, {
      then: () => {
        if (focus && shown === kind) focusOn(kind);
      },
    });
    if (changed && kind === "playing") begun(from);
    else if (changed && !board && note === undefined) focusOn(kind);
  }

  function leave(): void {
    wiring.abort();
    notify.leave();
    bar.hidden = true;
    lobby.hidden = true;
  }

  return { update, leave };
}

/**
 * The turn switch in the online bar, "Notify me on my turn". It is shown to a seated player in a
 * phone app that has a push service, when the room's server notifies through it. Turning it on
 * asks the system only if it hasn't been asked, then gives the room this phone's address; a
 * refusal offers the phone's settings. A yes kept from an earlier game applies without asking.
 */
function createSwitch(
  bar: ParentNode,
  game: OnlineGame,
  device: Phone | null,
  storage: SiteStore,
): { update(): void; leave(): void } {
  const block = find<HTMLElement>(bar, ".notify");
  const toggle = find<HTMLButtonElement>(block, ".notify-toggle");
  const status = find(block, ".notify-status");
  const settings = find<HTMLButtonElement>(block, ".notify-settings");
  const wiring = new AbortController();
  const { signal } = wiring;
  let state: NotificationState | null = null;
  let applied = false;
  let busy = false;

  const show = (on: boolean, words: string, refused = false) => {
    toggle.setAttribute("aria-pressed", String(on));
    setText(status, words);
    settings.hidden = !refused;
  };
  const remember = (on: boolean) => {
    try {
      if (on) storage.setItem(NOTIFY_KEY, "on");
      else storage.removeItem(NOTIFY_KEY);
    } catch {
      // Storage full or blocked: the choice holds for this game only.
    }
  };
  /** Gives the room this phone's address, or says it couldn't be had. */
  const give = async (on: Phone): Promise<boolean> => {
    try {
      game.setPush(await on.notificationTarget());
      return true;
    } catch {
      return false;
    }
  };

  async function turnOn(on: Phone): Promise<void> {
    let answer = await on.notificationState();
    if (answer === "prompt") answer = await on.requestNotifications();
    state = answer;
    if (answer !== "granted") return show(false, NOTIFY_TEXT.denied, true);
    if (!(await give(on))) return show(false, NOTIFY_TEXT.failed);
    remember(true);
    show(true, NOTIFY_TEXT.on);
  }

  function update(): void {
    const offered = device && state !== null && state !== "unavailable" && game.side !== null;
    block.hidden = !(offered && game.notifies.includes(device.sender));
    if (block.hidden || !device || applied) return;
    applied = true;
    if (state === "granted" && storage.getItem(NOTIFY_KEY) === "on") {
      void give(device).then((given) => given && show(true, ""));
    }
  }

  show(false, "");
  if (device) {
    device.notificationState().then(
      (found) => {
        state = found;
        update();
      },
      () => undefined,
    );
    toggle.addEventListener(
      "click",
      () => {
        if (busy) return;
        busy = true;
        if (toggle.getAttribute("aria-pressed") === "true") {
          game.setPush(null);
          remember(false);
          show(false, NOTIFY_TEXT.off);
          busy = false;
        } else {
          turnOn(device)
            .catch(() => show(false, NOTIFY_TEXT.failed))
            .finally(() => (busy = false));
        }
      },
      { signal },
    );
    settings.addEventListener("click", () => void device.openSettings().catch(() => undefined), {
      signal,
    });
  }

  return {
    update,
    leave() {
      wiring.abort();
      block.hidden = true;
    },
  };
}
