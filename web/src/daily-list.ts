// My games' daily games: the account's, refreshed while the page is shown. Its turn comes first,
// then the opponent's, then the games waiting for one; each game is one link to its room. The page
// loads this only on a device signed in, so the section's markup is made here. The offline copy
// keeps it with the page, so a page kept from one version never asks for another's; offline, the
// read fails and says so. It loads neither Zod nor the rules engine.
import { lazily } from "@spirecrown/protocol/lazily";
import type { DailyGames, DailyListing } from "@spirecrown/protocol/daily";
import { timeLeftText } from "@spirecrown/protocol/words";
import { rememberName, showAccountLink } from "./account-link";
import { dailyGames, PROBLEMS } from "./api";
import type { Result } from "./api";
import { byClock } from "./clock";
import { announce, drawRows, html, setText } from "./dom";
import { TURN_TIMES } from "./names";
import { playPath } from "./site";
import type { SiteStore } from "./storage";

/** How often the page reads the games again while it is shown. */
export const DAILY_REFRESH_MS = 60_000;

/** The day a seat was taken, in the device's zone: "9 December". */
const sinceFormat = lazily(
  () => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" }),
);

type Group = "your-turn" | "their-turn" | "waiting";

const GROUPS: Group[] = ["your-turn", "their-turn", "waiting"];

function groupOf({ begun, yourTurn }: DailyListing): Group {
  if (!begun) return "waiting";
  return yourTurn ? "your-turn" : "their-turn";
}

/** "You're in 3 of at most 20 daily games.", or at the limit, that it is the most at once. */
function countText({ games, limit }: DailyGames): string {
  const { length } = games;
  return length >= limit
    ? `You're in ${length} daily games, the most at once.`
    : `You're in ${length} of at most ${limit} daily games.`;
}

const GROUP_HEADINGS: Record<Group, string> = {
  "your-turn": "Your turn",
  "their-turn": "Their turn",
  waiting: "Waiting for an opponent",
};

/** A link with these words. */
function link(doc: Document, href: string, words: string): HTMLAnchorElement {
  return html(doc, "a", { href }, words);
}

interface Options {
  storage: SiteStore;
  read?: () => Promise<Result<DailyGames>>;
  now?: () => number;
}

/**
 * Shows the account's daily games above the games kept in the browser, read at once, every
 * DAILY_REFRESH_MS while the page is shown, and again whenever it is shown. Rows are kept by room,
 * so a focused link keeps the focus across a refresh, and a refresh announces nothing; a failed
 * read announces its problem and offers Try again, keeping the list as it was, and a refresh that
 * fails as the last read did says nothing more. A read the server answers as signed out says the
 * games are for signed-in players and stops the refreshes.
 */
export function createDailyList(
  doc: Document,
  { storage, read = dailyGames, now = Date.now }: Options,
): void {
  const heading = html(doc, "h2", { id: "daily-heading", tabindex: -1 }, "Daily games");
  const signedOut = html(
    doc,
    "p",
    { class: "daily-signed-out", hidden: "" },
    "Daily games are for signed-in players. ",
    link(doc, "/account", "Sign in"),
    " to see yours.",
  );
  const count = html(doc, "p", { class: "daily-count" });
  const empty = html(
    doc,
    "p",
    { class: "daily-empty", hidden: "" },
    "You aren't in any daily games. Start one from ",
    link(doc, "/play?arenas", "the arenas"),
    ", or invite a friend from ",
    link(doc, "/play", "a new game"),
    ".",
  );
  const status = html(doc, "p", { class: "daily-status", role: "status" });
  const again = html(
    doc,
    "button",
    { type: "button", class: "daily-again", hidden: "" },
    "Try again",
  );
  const groups = GROUPS.map((group) => {
    const id = `${group}-heading`;
    // Drawn as the games kept in the browser are.
    const list = html(doc, "ol", { class: "games daily-list" });
    const section = html(
      doc,
      "section",
      { class: group, "aria-labelledby": id },
      html(doc, "h3", { id }, GROUP_HEADINGS[group]),
      list,
    );
    return { group, section, list, rows: new Map<string, HTMLLIElement>() };
  });
  const signedIn = html(
    doc,
    "div",
    { class: "daily-signed-in" },
    count,
    ...groups.map(({ section }) => section),
    empty,
    status,
    again,
  );
  // Above the games kept in the browser, which the heading now sets apart.
  doc
    .querySelector("#games-list")
    ?.prepend(
      html(
        doc,
        "section",
        { class: "daily", "aria-labelledby": "daily-heading" },
        heading,
        signedOut,
        signedIn,
      ),
      html(doc, "h2", { class: "finished-heading" }, "Finished games"),
    );

  /** The link's words, the deadline in a `<time>` as the device tells the time. */
  function linkWords(game: DailyListing): (Node | string)[] {
    const turnTime = TURN_TIMES[game.turnTime];
    const { opponent, deadline } = game;
    if (!game.begun || deadline === null) {
      const where = game.arena ? "open in the arenas" : "waiting for your friend";
      return [`${turnTime}, ${where} since ${sinceFormat().format(game.since)}.`];
    }
    const name = opponent?.kind === "account" ? opponent.name : "a deleted player";
    const against = `Against ${name}, ${turnTime.toLowerCase()}: `;
    const at = now();
    const time = html(
      doc,
      "time",
      { datetime: new Date(deadline).toISOString() },
      byClock(deadline, at),
    );
    return game.yourTurn
      ? [against, "your turn, by ", time, ` (${timeLeftText(deadline - at)} left).`]
      : [against, "their turn, until ", time, "."];
  }

  /** A game's row: one link to its room, whose words `present` writes. */
  const row = ({ room }: DailyListing) =>
    html(doc, "li", {}, html(doc, "a", { href: playPath("room", room) }));

  /**
   * Draws the games in their groups; a focused link whose game changed group gives way to the
   * heading.
   */
  function present(data: DailyGames): void {
    setText(count, countText(data));
    empty.hidden = data.games.length > 0;
    let focusLost = false;
    for (const { group, section, list, rows } of groups) {
      const games = data.games.filter((game) => groupOf(game) === group);
      section.hidden = games.length === 0;
      focusLost = drawRows(list, rows, games, ({ room }) => room, row) || focusLost;
      for (const game of games) {
        rows.get(game.room)?.firstElementChild?.replaceChildren(...linkWords(game));
      }
    }
    if (focusLost) heading.focus();
  }

  /** Counts the reads, so that one a later read overtook is dropped. */
  let reads = 0;
  const refreshes = new AbortController();

  /** Reads the games; `pressed` for Try again, which says its problem even when it is the same. */
  async function load(pressed = false): Promise<void> {
    const asked = ++reads;
    const answer = await read();
    if (asked !== reads || refreshes.signal.aborted) return;
    if (!answer.ok && answer.problem === "signed-out") {
      refreshes.abort();
      rememberName(storage, null);
      showAccountLink(doc, storage);
      signedOut.hidden = false;
      signedIn.hidden = true;
      return;
    }
    const retried = again.contains(doc.activeElement);
    again.hidden = answer.ok;
    if (!answer.ok) {
      const words = PROBLEMS[answer.problem];
      // `announce` may have told the same words apart by a trailing no-break space.
      if (pressed || status.textContent?.trimEnd() !== words) announce(status, words);
      return;
    }
    setText(status, "");
    present(answer.data);
    // Try again is hidden once it has worked, so the focus goes to the heading.
    if (retried) heading.focus();
  }

  again.addEventListener("click", () => void load(true));
  const visible = () => doc.visibilityState === "visible";
  const timer = setInterval(() => {
    if (visible()) void load();
  }, DAILY_REFRESH_MS);
  refreshes.signal.addEventListener("abort", () => clearInterval(timer));
  doc.addEventListener(
    "visibilitychange",
    () => {
      if (visible()) void load();
    },
    { signal: refreshes.signal },
  );
  void load();
}
