// The leaderboard, /leaderboard: the players the list holds, in a table with each one's rank,
// name, and rating, and when the list was made; or the words for a list with no one on it, or one
// not made yet; or the problem that kept it from loading, with a way to try again. It imports only
// the protocol's modules that load neither Zod nor the rules engine, as the profile page does.
import { REFRESH_MINUTES } from "@spirecrown/protocol/leaderboard";
import type { Leaderboard } from "@spirecrown/protocol/leaderboard";
import { profilePath } from "@spirecrown/protocol/profiles";
import { dayAndTime } from "@spirecrown/protocol/words";
import { leaderboard } from "./api";
import { find, html, setText } from "./dom";
import { loadedPage } from "./loaded-page";
import { siteAddress } from "./site";

const BEING_MADE = `The leaderboard is being made. Come back in ${REFRESH_MINUTES} minutes.`;

const NO_ONE =
  "No one is on the leaderboard yet. Play rated games in the arenas: once your rating settles, you are listed for every week in which you play one.";

/**
 * Loads the list and shows it, the words for an empty one, or why it couldn't load. The heading is
 * in the page as built, so the focus stays where it is, except on a Try again that loads: the
 * alert holding it is hidden, so the focus goes to the heading.
 */
export async function showLeaderboard(doc: Document): Promise<void> {
  const table = find<HTMLElement>(doc, ".leaderboard");
  const empty = find<HTMLElement>(doc, ".leaderboard-empty");
  const updated = find<HTMLElement>(doc, ".leaderboard-updated");
  const failed = find<HTMLElement>(doc, ".leaderboard-failed");
  const { only, fail } = loadedPage(doc, { shown: table, missing: empty, failed });

  /** Shows the section; the focus leaves a Try again that is being hidden for the heading. */
  function show(section: HTMLElement): void {
    const retried = failed.contains(doc.activeElement);
    only(section);
    if (retried) find<HTMLElement>(doc, "h1").focus();
  }

  function present({ refreshedAt, players }: Leaderboard): void {
    updated.hidden = refreshedAt === null;
    if (refreshedAt !== null) {
      const time = find(updated, "time");
      time.setAttribute("datetime", new Date(refreshedAt).toISOString());
      setText(time, dayAndTime(refreshedAt));
    }
    if (players.length === 0) {
      setText(find(empty, "p"), refreshedAt === null ? BEING_MADE : NO_ONE);
      return show(empty);
    }
    find(table, "tbody").replaceChildren(
      ...players.map(({ name, rating }, index) =>
        html(
          doc,
          "tr",
          {},
          html(doc, "td", {}, String(index + 1)),
          html(
            doc,
            "th",
            { scope: "row" },
            html(doc, "a", { href: siteAddress(profilePath(name)) }, name),
          ),
          html(doc, "td", {}, String(rating)),
        ),
      ),
    );
    show(table);
  }

  async function load(): Promise<void> {
    const answer = await leaderboard();
    if (!answer.ok) return fail(answer.problem, load);
    present(answer.data);
  }

  await load();
}
