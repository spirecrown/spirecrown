import type { Counts, LiveView, SeekOptions, SeekView } from "@spirecrown/protocol";
import { playerText, ratingText } from "@spirecrown/protocol/ratings";
import { count } from "@spirecrown/protocol/words";
import { OPENS_LATER } from "./arenas";
import type { Arenas, ArenasState } from "./arenas";
import { announce, createNotice, find, html, setText } from "./dom";
import { connectionText, TURN_TIMES } from "./lobby-view";
import { reloadLatest } from "./offline";
import { UNREADABLE, watchLink } from "./online";
import { outdatedText } from "./rooms";
import { offerTeams } from "./setup";
import { inApp, shell } from "./site";
import type { SavedTeam } from "./team-store";

/** What a row says of a game's mode, after its turn time. */
export const MODES = { rated: "Rated", casual: "Casual" };

/** How a rated arena is paired, as its waiting panel says. */
const PAIRING =
  "Quick game pairs you with the nearest rating waiting, and the range widens the longer you wait.";

/** Said when the player's own arena closes by their choice. */
export const CLOSED = "Your arena is closed.";

/**
 * Arenas opened within this long are told in one line, so that a busy lobby doesn't drown a
 * screen reader (a guess).
 */
const ARENA_NEWS_MS = 5000;

/** "Standard turns. Rated.", "… Casual.": what a row says of a game, after Sit or Watch. */
function gameText({ turnTime, rated }: SeekOptions): string {
  return `${TURN_TIMES[turnTime]}. ${rated ? MODES.rated : MODES.casual}.`;
}

type Choice = "rated" | "standard" | "long";

/** The Game choice's radios: their values, and the game each offers. */
const GAMES: Record<Choice, SeekOptions> = {
  rated: { turnTime: "standard", rated: true },
  standard: { turnTime: "standard", rated: false },
  long: { turnTime: "long", rated: false },
};

/** The Game choice's value for a game. */
function choiceOf({ turnTime, rated }: SeekOptions): Choice {
  return rated ? "rated" : turnTime;
}

/**
 * Draws one row an item, in order, keyed by `key`. Rows that stay are kept, so that a focused
 * control in one keeps the focus, and with `hold`, the focused row stays even once its item has
 * gone. Whether a row taken away held the focus.
 */
function drawRows<T>(
  list: HTMLElement,
  rows: Map<string, HTMLLIElement>,
  items: T[],
  key: (item: T) => string,
  row: (item: T) => HTMLLIElement,
  hold = false,
): boolean {
  const kept = new Set(items.map(key));
  let focusLost = false;
  for (const [id, gone] of rows) {
    const focused = gone.contains(list.ownerDocument.activeElement);
    if (!kept.has(id) && !(hold && focused)) {
      focusLost ||= focused;
      gone.remove();
      rows.delete(id);
    }
  }
  items.forEach((item, index) => {
    const each = rows.get(key(item)) ?? row(item);
    rows.set(key(item), each);
    if (list.children[index] !== each) list.insertBefore(each, list.children[index] ?? null);
  });
  return focusLost;
}

/** "1 player online, 1 game in play", "12 players online, 3 games in play". */
export function countsText({ players, games }: Counts): string {
  return `${count(players, "player")} online, ${count(games, "game")} in play`;
}

/**
 * The arenas in play.html, with the arena games in play to watch. `update` draws the state; the
 * start form offers the default team and `teams.offered`, with `teams.chosen` first, and the game
 * `game`, which falls back to casual Standard turns while the player is a guest. Until the lobby
 * says who the player is, they count as signed in if `signedIn`, as the device remembers. A guest
 * is told to sign in for Rated outside the apps, which can't sign in yet. `onChoice` hears a
 * change of team or game, to keep in the stored setup. `waitWithComputer` is pressed from the
 * waiting panel; `beside(true)` turns the view into the bar above the board, and `leave` unwires
 * it.
 */
export function createArenas(
  doc: Document,
  arenas: Arenas,
  options: {
    teams: { offered: SavedTeam[]; chosen: string };
    game: SeekOptions;
    signedIn: boolean;
    onChoice: (team: string, game: SeekOptions) => void;
    waitWithComputer: () => void;
  },
  app = inApp(),
): {
  update(): void;
  beside(board: boolean): void;
  /** The team chosen now, by id. */
  team(): string;
  /** The game the Game choice shows now, which is casual for a guest. */
  game(): SeekOptions;
  leave(): void;
} {
  const section = find<HTMLElement>(doc, "#arenas");
  const heading = find<HTMLElement>(section, "#arenas-heading");
  const intro = find<HTMLElement>(section, ".arenas-intro");
  const other = find<HTMLElement>(section, ".arenas-other");
  const leaderboard = find<HTMLElement>(section, ".arenas-leaderboard");
  const you = find<HTMLElement>(section, ".arenas-you");
  const counts = find<HTMLElement>(section, ".arenas-counts");
  const line = find<HTMLElement>(section, ".connection");
  const start = find<HTMLElement>(section, ".arenas-start");
  const team = find<HTMLSelectElement>(start, "#arenas-team");
  const games = [...start.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  const ratedChoice = find<HTMLElement>(start, ".rated-choice");
  const signIn = find<HTMLElement>(start, ".arenas-sign-in");
  const quick = find<HTMLButtonElement>(start, ".quick");
  const waiting = find<HTMLElement>(section, ".arenas-waiting");
  const waitingHeading = find<HTMLElement>(waiting, "h3");
  const yours = find(waiting, ".arenas-yours");
  const computer = find<HTMLElement>(waiting, ".computer");
  const close = find<HTMLElement>(waiting, ".close-arena");
  const warning = find<HTMLElement>(waiting, ".arenas-warning");
  const listHeading = find<HTMLElement>(section, ".arenas-open");
  const list = find<HTMLOListElement>(section, ".arenas-list");
  const empty = find<HTMLElement>(section, ".arenas-empty");
  const liveHeading = find<HTMLElement>(section, "#live-heading");
  const liveList = find<HTMLOListElement>(section, ".live-list");
  const liveEmpty = find<HTMLElement>(section, ".live-empty");
  const news = find<HTMLElement>(section, ".arenas-news");
  const notice = find(section, ".arenas-notice");
  const actions = find<HTMLElement>(section, ".notice-actions");
  const reload = find<HTMLButtonElement>(actions, ".reload");
  /** What the bar beside the board leaves out. */
  const offBoard = [
    heading,
    intro,
    other,
    leaderboard,
    you,
    counts,
    listHeading,
    list,
    news,
    computer,
    warning,
  ];

  // The last visit's arenas and words are not this one's.
  list.replaceChildren();
  liveList.replaceChildren();
  news.textContent = "";
  notice.replaceChildren();
  offerTeams(team, options.teams.offered, options.teams.chosen);
  /** The game the player chose, which a guest is offered only if it is casual. */
  let wanted = options.game;

  /**
   * Whether the player is signed in: as the lobby says, once its first message has brought the
   * counts, and until then as the device remembers.
   */
  const signedIn = (): boolean => (arenas.counts ? arenas.you !== null : options.signedIn);
  const choice = (): SeekOptions =>
    GAMES[(games.find(({ checked }) => checked)?.value ?? "standard") as Choice];
  /** Checks the game wanted, or casual Standard turns for a guest who wanted Rated. */
  function showChoice(): void {
    const shown = wanted.rated && !signedIn() ? "standard" : choiceOf(wanted);
    for (const radio of games) radio.checked = radio.value === shown;
  }
  /** Marked unavailable while the room is made, not disabled, so that the focus stays on it. */
  const pressable = (button: Element) => button.getAttribute("aria-disabled") !== "true";
  const tell = createNotice(doc, notice);
  // In an app a reload shows the same old pages, so only the site reloads to update.
  const reloadMends = shell() === "site" ? [UNREADABLE, outdatedText("site")] : [UNREADABLE];

  let besideBoard = false;
  /** The state last drawn, so that focus moves only when it changes. */
  let drawn: ArenasState["kind"] | null = null;
  /** Whether the waiting panel shows; it stays while the player's arena, taken, becomes a room. */
  let waits = false;
  const rows = new Map<string, HTMLLIElement>();
  const liveRows = new Map<string, HTMLLIElement>();

  const wiring = new AbortController();
  const { signal } = wiring;
  // A change of team keeps the game wanted, which a guest's fallback may be standing in for.
  start.addEventListener(
    "change",
    ({ target }) => {
      if (games.some((radio) => radio === target)) wanted = choice();
      options.onChoice(team.value, wanted);
    },
    { signal },
  );
  quick.addEventListener(
    "click",
    () => {
      if (pressable(quick)) arenas.quickGame(choice());
    },
    { signal },
  );
  computer.addEventListener(
    "click",
    () => {
      if (pressable(computer)) options.waitWithComputer();
    },
    { signal },
  );
  close.addEventListener(
    "click",
    () => {
      if (!pressable(close)) return;
      arenas.close();
      if (!besideBoard) announce(news, CLOSED);
    },
    { signal },
  );
  reload.addEventListener("click", () => void reloadLatest(), { signal });

  /** The arenas opened since the news line last spoke, told together once ARENA_NEWS_MS is up. */
  let opened: SeekView[] = [];
  let newsTimer: ReturnType<typeof setTimeout> | undefined;
  function tellNews(): void {
    const [first] = opened;
    const many = opened.length;
    newsTimer = undefined;
    opened = [];
    // The board's own announcer speaks beside it, and lobby news would interrupt the game.
    if (besideBoard || !first) return;
    const { turnTime, rated } = first.options;
    const one = `${rated ? "A rated arena" : "An arena"} opened: ${TURN_TIMES[turnTime]}.`;
    announce(news, many === 1 ? one : `${many} arenas opened.`);
  }
  // A guest hears only of the arenas their list shows.
  arenas.onOpened((seek) => {
    if (seek.options.rated && !signedIn()) return;
    opened.push(seek);
    newsTimer ??= setTimeout(tellNews, ARENA_NEWS_MS);
  });

  /** "Sit: mira, 1540?. Standard turns. Rated.", or "Sit: Standard turns. Casual.". */
  function row(seek: SeekView): HTMLLIElement {
    const { player } = seek;
    const who = player ? `${playerText(player)}. ` : "";
    const sit = html(
      doc,
      "button",
      { type: "button", class: "sit" },
      `Sit: ${who}${gameText(seek.options)}`,
    );
    sit.addEventListener("click", () => {
      if (pressable(sit)) arenas.sit(seek.id);
    });
    return html(doc, "li", {}, sit);
  }

  /** A game in play, as a link to watch it: watching opens another page. */
  function liveRow({ room, options }: LiveView): HTMLLIElement {
    const watch = html(
      doc,
      "a",
      { class: "watch", href: watchLink(room) },
      `Watch: ${gameText(options)}`,
    );
    return html(doc, "li", {}, watch);
  }

  /**
   * One row an arena, oldest first, and one a game in play, newest first; a guest is shown no
   * rated arena, at which they could only be refused. Rows that stay are kept, so that a pressed
   * Sit or a focused Watch keeps the focus. While the room is made, the focused arena row stays
   * even once its arena has closed, as a sat-at arena does before the lobby pairs; when the
   * focused arena row goes, focus goes to Quick game, or to the player's own arena while it is
   * open, and when a focused game ends, to the Live games heading.
   */
  function showLists(seeks: SeekView[], pairing: boolean): void {
    if (drawRows(list, rows, seeks, ({ id }) => id, row, pairing)) {
      (start.hidden ? waitingHeading : quick).focus();
    }
    if (drawRows(liveList, liveRows, arenas.live, ({ room }) => room, liveRow)) liveHeading.focus();
  }

  /**
   * What the lobby refused, or why the arena closed, as an alert, with Reload after words that
   * only a reload mends. A wait for the connection is no failure: it is shown plainly and told
   * once in the polite news line.
   */
  function showNotice(problem: string | null): void {
    const words = problem ?? "";
    const wait = words === OPENS_LATER;
    if (wait && notice.textContent !== words) announce(news, words);
    actions.hidden = !reloadMends.includes(words);
    tell(words, { plain: wait });
  }

  /**
   * Focus follows the player's arena: to its panel as it opens, to Quick game as it closes. Beside
   * the board it moves only from the bar, so that the game keeps the focus.
   */
  function moveFocus(kind: ArenasState["kind"], focused: boolean): void {
    const was = drawn;
    drawn = kind;
    if ((besideBoard && !focused) || kind === was) return;
    if (kind === "waiting") waitingHeading.focus();
    else if (kind === "idle" && was !== null) quick.focus();
  }

  /** The player's rating and the games they are offered: Rated only when signed in. */
  function showPlayer(): void {
    const player = arenas.you;
    setText(you, player ? `Your rating: ${ratingText(player.rating)}` : "");
    ratedChoice.hidden = !signedIn();
    signIn.hidden = signedIn() || app;
    showChoice();
  }

  function update(): void {
    const { state, status, problem } = arenas;
    // Read before anything is hidden under the focus.
    const focused = section.contains(doc.activeElement);
    waits = state.kind === "waiting" || (state.kind === "pairing" && waits);
    for (const part of offBoard) part.hidden = besideBoard;
    showPlayer();
    setText(counts, arenas.counts ? countsText(arenas.counts) : "");
    setText(line, connectionText(status.connection, status.attempt));
    // Beside the board, the line shows only while the arena waits for the connection.
    line.hidden = besideBoard && status.connection === "open";
    // Beside the board, the form shows once the arena has closed, so that it can open again.
    start.hidden = besideBoard ? state.kind !== "idle" : waits;
    waiting.hidden = !waits;
    if (state.kind === "waiting") {
      const { turnTime, rated } = state.options;
      const time = TURN_TIMES[turnTime];
      const told = `${rated ? "Rated, " : ""}${time}. The game starts as soon as someone sits.`;
      setText(
        waitingHeading,
        besideBoard
          ? `Your arena is open: ${rated ? "rated, " : ""}${time}.`
          : "Your arena is open",
      );
      setText(
        yours,
        besideBoard
          ? "If someone sits, this game ends and yours begins."
          : `${told}${rated ? ` ${PAIRING}` : ""}`,
      );
    }
    const seeks = signedIn() ? arenas.seeks : arenas.seeks.filter(({ options }) => !options.rated);
    showLists(seeks, state.kind === "pairing");
    // The empty lines hold only once the lobby is heard on an open socket, and the open arenas'
    // offers Quick game only to an idle player.
    const known = status.connection === "open" && arenas.counts !== null;
    empty.hidden = besideBoard || state.kind !== "idle" || !known || list.childElementCount > 0;
    // Following a watch link would leave the page, and close the player's own arena with it.
    const watchable = !besideBoard && !waits;
    liveHeading.hidden = !watchable;
    liveList.hidden = !watchable;
    liveEmpty.hidden = !watchable || !known || arenas.live.length > 0;
    for (const button of [quick, computer, close, ...list.querySelectorAll("button")]) {
      button.setAttribute("aria-disabled", String(state.kind === "pairing"));
    }
    showNotice(problem);
    moveFocus(state.kind, focused);
  }

  section.hidden = false;
  heading.focus();

  return {
    update,
    beside(board: boolean): void {
      besideBoard = board;
      // What the notice said was about the arenas the player has just left for the board.
      if (board) arenas.tell(null);
      update();
    },
    team: () => team.value,
    game: choice,
    leave(): void {
      clearTimeout(newsTimer);
      wiring.abort();
      section.hidden = true;
    },
  };
}
