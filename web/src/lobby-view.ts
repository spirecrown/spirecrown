import type { Side } from "@spirecrown/engine";
import type { TurnTime } from "@spirecrown/protocol";
import type { Status } from "./connection";
import { announce, html, nextFrame, setText } from "./dom";
import { SIDE_NAMES } from "./names";
import { REOPEN } from "./online";
import type { OnlineGame, Screen } from "./online";
import { turnText } from "./panel";
import { teamOptions } from "./setup";
import { inApp } from "./site";
import { findTeam } from "./team-store";
import type { SavedTeam } from "./team-store";

export const TURN_TIMES: Record<TurnTime, string> = {
  standard: "Standard turns",
  long: "Long turns, three times as long",
};

const HEADINGS: Partial<Record<Screen["kind"], (turnTime: TurnTime) => string>> = {
  connecting: () => "Connecting to the game",
  waiting: () => "Waiting for your opponent",
  join: (turnTime) => `Join this game: ${TURN_TIMES[turnTime]}`,
};

const NOTICES: Partial<Record<Screen["kind"], string>> = {
  full: "This game already has two players.",
  expired: "This game link has expired. Start a new game.",
  outdated: "Spirecrown was updated during your game. Reload to carry on.",
  replaced:
    "This game is open in another tab or window, which now has your seat. Reload to play here instead.",
};

/** The notices a reload mends; the rest need a new game. */
const RELOADED: Screen["kind"][] = ["outdated", "replaced"];

/**
 * The out-of-date notice in the desktop app, where a reload shows the same old pages: reopening
 * the app offers the update as it opens.
 */
const APP_OUTDATED = `This copy of Spirecrown is too old to play this game online. ${REOPEN}`;

function connectionText(connection: Status, attempt: number): string {
  switch (connection) {
    case "connecting":
      return "Connecting";
    case "open":
      return "Connected";
    case "reconnecting":
      return `Reconnecting, try ${attempt}`;
    case "offline":
      return "Offline: waiting for the network";
    case "closed":
    case "replaced":
    case "outdated":
      return "Disconnected";
  }
}

function other(side: Side): Side {
  return side === "north" ? "south" : "north";
}

function find<E extends Element>(root: ParentNode, selector: string): E {
  const found = root.querySelector<E>(selector);
  if (!found) throw new Error(`play.html has no ${selector}`);
  return found;
}

/**
 * The online game's screens in play.html: the line saying the player's side, the connection, and
 * the opponent's; the waiting, joining, and connecting panels; and the notices. `update` shows the
 * game as it is now. When the game starts, focus moves to the board and the announcer says who
 * the player is and who moves first. The join panel offers the default team and `offered`, with
 * `chosen` first. `leave` unwires the screens, for the page's next game.
 */
export function createLobby(
  doc: Document,
  game: OnlineGame,
  board: { focus(): void },
  teams: { offered: SavedTeam[]; chosen: string } = { offered: [], chosen: "default" },
): { update(): void; leave(): void } {
  const main = find<HTMLElement>(doc, ".play-main");
  const bar = find<HTMLElement>(doc, "#online");
  const seat = find(bar, "#seat");
  const line = find(bar, "#connection");
  const away = find(bar, "#opponent");
  const lobby = find<HTMLElement>(doc, "#lobby");
  const heading = find<HTMLElement>(lobby, "#lobby-heading");
  const panels = {
    connecting: find<HTMLElement>(lobby, ".lobby-connecting"),
    waiting: find<HTMLElement>(lobby, ".lobby-waiting"),
    join: find<HTMLElement>(lobby, ".lobby-join"),
  };
  const turnTime = find(lobby, ".turn-time");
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
  const announcer = find(doc, "#announcer");
  const app = inApp();
  const notices = app ? { ...NOTICES, outdated: APP_OUTDATED } : NOTICES;
  const reloaded = app ? RELOADED.filter((kind) => kind !== "outdated") : RELOADED;

  // The last room's "Link copied" is not this one's.
  copied.textContent = "";
  team.replaceChildren(...teamOptions(doc, teams.offered));
  team.value = teams.offered.some(({ id }) => id === teams.chosen) ? teams.chosen : "default";
  share.hidden = typeof navigator.share !== "function";

  const wiring = new AbortController();
  const { signal } = wiring;
  copy.addEventListener(
    "click",
    () => {
      const shown = () => announce(copied, "Link copied");
      const failed = () => {
        invite.select();
        announce(copied, "Copying didn't work here. The link is selected for you to copy.");
      };
      if (navigator.clipboard) navigator.clipboard.writeText(invite.value).then(shown, failed);
      else failed();
    },
    { signal },
  );
  share.addEventListener(
    "click",
    () => {
      const shared = { title: "Spirecrown", text: "Play Spirecrown with me.", url: invite.value };
      // Closing the share sheet rejects, which needs no answer.
      navigator.share(shared).catch(() => undefined);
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
  reload.addEventListener("click", () => location.reload(), { signal });

  let shown: Screen["kind"] | null = null;
  /** The words the notice's alert is to hold, put in a frame after the notice is shown. */
  let alerted = "";

  /** Who the player is and who moves first, said as the game begins. */
  function begun(from: Screen["kind"] | null): void {
    const { side, first, match } = game;
    if (!side || !first || !match) return;
    const you = `You are ${SIDE_NAMES[side]}.`;
    const opening = `${SIDE_NAMES[first]} moves first.`;
    const said =
      from === "waiting" || from === "join"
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
    else if (kind in notices) newGame.focus();
  }

  /** What the join panel says of a join asked for: on its way, or waiting for the connection. */
  function joinText(): string {
    if (!game.joining) return "";
    return game.status.connection === "open"
      ? "Joining…"
      : "Not connected. You will join once the connection is back.";
  }

  /**
   * The notice: a screen's own, or what the room refused before the game began. Its alert goes
   * in a frame after the notice is shown, and focus moves after it, so that it is read whole.
   */
  function showNotice(kind: Screen["kind"], words: string, focus: boolean): void {
    if (words !== alerted) {
      alerted = words;
      notice.replaceChildren();
    }
    nextFrame(doc, () => {
      if (alerted !== words || shown !== kind) return;
      if (words && notice.textContent !== words) {
        notice.replaceChildren(html(doc, "p", { role: "alert" }, words));
      }
      if (focus) focusOn(kind);
    });
  }

  function update(): void {
    const { screen, side, status, problem } = game;
    const { kind } = screen;
    const board = kind === "playing" || kind === "over";
    const note = notices[kind];
    const refused = (kind === "join" || kind === "connecting") && problem ? problem : "";
    main.dataset["screen"] = kind;

    bar.hidden = note !== undefined;
    setText(seat, side ? `You are ${SIDE_NAMES[side]}` : "");
    setText(line, connectionText(status.connection, status.attempt));
    const gone =
      board && side && status.connection === "open" && !status.opponentConnected
        ? `${SIDE_NAMES[other(side)]} lost connection.`
        : "";
    setText(away, gone && kind === "playing" ? `${gone} Their turn timer keeps running.` : gone);

    lobby.hidden = board;
    const title = HEADINGS[kind];
    const time = "turnTime" in screen ? screen.turnTime : "standard";
    heading.hidden = !title;
    setText(heading, title?.(time) ?? "");
    panels.connecting.hidden = kind !== "connecting";
    panels.waiting.hidden = kind !== "waiting";
    panels.join.hidden = kind !== "join";
    if (screen.kind === "waiting") invite.value = screen.link;
    setText(turnTime, TURN_TIMES[time]);
    join.setAttribute("aria-disabled", String(game.joining));
    setText(joinStatus, joinText());
    // A host refused on the way to its seat can only start again.
    actions.hidden = !note && !(refused && kind === "connecting");
    reload.hidden = !reloaded.includes(kind);

    const changed = kind !== shown;
    const from = shown;
    shown = kind;
    showNotice(kind, note ?? refused, changed && note !== undefined);
    if (changed && kind === "playing") begun(from);
    else if (changed && !board && note === undefined) focusOn(kind);
  }

  function leave(): void {
    wiring.abort();
    bar.hidden = true;
    lobby.hidden = true;
  }

  return { update, leave };
}
