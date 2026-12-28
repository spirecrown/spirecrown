// A list of an account's finished online games, newest first, a page at a time, each a link to
// its page: the account page's "Your games" and a profile's "Recent games".
import { changeText } from "@spirecrown/protocol/ratings";
import { count, gameDay, playerName, SIDE_NAMES } from "@spirecrown/protocol/words";
import type { GameHistory, GameListing } from "@spirecrown/protocol";
import { oneAtATime, PROBLEMS } from "./api";
import type { Result } from "./api";
import { announce, find, html, setText } from "./dom";
import { gamePath } from "./site";

/**
 * "10 December 2026: won against mira as North", a link to the game, then ", 42 turns", and for a
 * game that changed the account's rating ". Rated: 1500? to 1742?, up 242."
 */
function gameItem(doc: Document, listing: GameListing): HTMLLIElement {
  const { id, endedAt, side, opponent, outcome, turns, rating } = listing;
  const words = `${gameDay(endedAt)}: ${outcome} against ${playerName(opponent)} as ${SIDE_NAMES[side]}`;
  const rated = rating ? `. Rated: ${changeText(rating)}.` : "";
  return html(
    doc,
    "li",
    {},
    html(doc, "a", { href: gamePath(id) }, words),
    `, ${count(turns, "turn", "turns")}${rated}`,
  );
}

/**
 * Wires the games list in `section`, whose pages `read` gives. `show` lists a page: the first in
 * place of the list, or with `before`, the next after those shown, with focus on its first. A page
 * that can't be read shows why, with Try again, and `closed` says that the account is closed. A
 * button pressed for it that is hidden after passes the focus on: to Try again, or to the first
 * game shown, or with none to the heading. Its buttons run under `act`, the page's own where the
 * page has other requests, so that one waits on another.
 */
export function createGameList(
  doc: Document,
  section: HTMLElement,
  read: (before?: string) => Promise<Result<GameHistory>>,
  { act = oneAtATime(), closed = PROBLEMS.closed } = {},
): { show(before?: string): Promise<void> } {
  const list = find(section, ".game-list");
  const empty = find<HTMLElement>(section, ".games-empty");
  const status = find(section, ".games-status");
  const older = find<HTMLButtonElement>(section, ".older-games");
  const again = find<HTMLButtonElement>(section, ".games-again");
  const heading = find<HTMLElement>(section, "#games-heading");
  /** The cursor of the next page, and of the page last asked for: none for the first. */
  let next: string | null = null;
  let asked: string | undefined;

  async function show(before?: string): Promise<void> {
    const pressed = doc.activeElement;
    asked = before;
    const page = await read(before);
    again.hidden = page.ok;
    older.hidden = !page.ok || page.data.next === null;
    if (!page.ok) {
      empty.hidden = true;
      if (pressed === older) again.focus();
      return announce(status, page.problem === "closed" ? closed : PROBLEMS[page.problem]);
    }
    setText(status, "");
    const items = page.data.games.map((listing) => gameItem(doc, listing));
    if (before === undefined) list.replaceChildren(...items);
    else list.append(...items);
    next = page.data.next;
    empty.hidden = list.children.length > 0;
    if (before !== undefined || pressed === again) {
      (items[0]?.querySelector("a") ?? heading).focus();
    }
  }

  older.addEventListener(
    "click",
    act(() => show(next ?? undefined)),
  );
  again.addEventListener(
    "click",
    act(() => show(asked)),
  );
  return { show };
}
