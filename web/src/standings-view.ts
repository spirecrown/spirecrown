// A page of a tournament's standings, drawn into its table: one row a player, with their rank,
// their name linked to their profile, their rating, each game's points, and their points.
import type { StandingRow } from "@spirecrown/protocol";
import { profilePath } from "@spirecrown/protocol/profiles";
import { ratingText } from "@spirecrown/protocol/ratings";
import { resultsText } from "@spirecrown/protocol/tournament-words";
import { playerName } from "@spirecrown/protocol/words";
import { drawRows, find, html, setText } from "./dom";

/** The streak's mark, which reads as words, since the mark alone says nothing to a screen reader. */
function fireMark(doc: Document): HTMLElement {
  return html(doc, "span", { class: "fire", role: "img", "aria-label": "on a streak" }, "×2");
}

/**
 * Draws the player into a row, changing only what differs: the link to a profile stays the same
 * element when another player takes the rank, so that the focus on it stays.
 */
function fill(tr: HTMLTableRowElement, row: StandingRow, own: boolean): void {
  const doc = tr.ownerDocument;
  const { rank, name, rating, points, results, fire, paused } = row;
  if (own) tr.setAttribute("aria-current", "true");
  else tr.removeAttribute("aria-current");
  setText(find(tr, ".rank"), String(rank));
  const player = find(tr, ".player");
  const link = player.querySelector("a");
  if (name === null) {
    setText(player, playerName({ kind: "deleted" }));
  } else if (link) {
    link.setAttribute("href", profilePath(name));
    setText(link, name);
  } else {
    player.replaceChildren(html(doc, "a", { href: profilePath(name) }, name));
  }
  const marks = find(tr, ".marks");
  if (marks.textContent !== `${fire ? " ×2" : ""}${paused ? " (paused)" : ""}`) {
    marks.replaceChildren(...(fire ? [" ", fireMark(doc)] : []), ...(paused ? [" (paused)"] : []));
  }
  setText(find(tr, ".rating"), ratingText(rating));
  setText(find(tr, ".results"), resultsText(results));
  setText(find(tr, ".points"), String(points));
}

function rowOf(doc: Document, row: StandingRow, own: boolean): HTMLTableRowElement {
  const tr = html(
    doc,
    "tr",
    {},
    html(doc, "td", { class: "rank" }),
    html(
      doc,
      "th",
      { scope: "row" },
      html(doc, "span", { class: "player" }),
      html(doc, "span", { class: "marks" }),
    ),
    html(doc, "td", { class: "rating" }),
    html(doc, "td", { class: "results" }),
    html(doc, "td", { class: "points" }),
  );
  fill(tr, row, own);
  return tr;
}

/**
 * Draws the rows into the table's body, one a rank: a row whose player or numbers change is
 * changed in place, so that a focused link in it keeps the focus. `own` is the reader's name,
 * whose row is marked as theirs. Whether a row taken away held the focus.
 */
export function createStandingsView(
  body: HTMLTableSectionElement,
): (rows: StandingRow[], own: string | null) => boolean {
  const doc = body.ownerDocument;
  const drawn = new Map<string, HTMLTableRowElement>();
  return (rows, own) => {
    const mine = (row: StandingRow) => row.name !== null && row.name === own;
    return drawRows(
      body,
      drawn,
      rows,
      ({ rank }) => String(rank),
      (row) => rowOf(doc, row, mine(row)),
      { update: (tr, row) => fill(tr, row, mine(row)) },
    );
  };
}
