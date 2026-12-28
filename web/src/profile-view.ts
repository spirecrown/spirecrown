// An open profile on its page: the day the account was made, its rating and deviation, its rating
// chart, its totals, the units it fields most, its games, its tournaments' results, and a button to
// report its name.
// profile-page.ts loads it once the server has answered with an open profile, so that No such
// player and a closed account need none of it.
import type { Profile } from "@spirecrown/protocol/profiles";
import { ratingText } from "@spirecrown/protocol/ratings";
import { nameKeys } from "@spirecrown/protocol/sign-up";
import { ordinal, tournamentPath } from "@spirecrown/protocol/tournament-words";
import { count, dayOfYear, gameDay } from "@spirecrown/protocol/words";
import { signedInName } from "./account-link";
import { playerGames } from "./api";
import { find, html, setText } from "./dom";
import { createGameList } from "./game-list";
import { UNIT_NAMES } from "./names";
import { ratingChart } from "./rating-chart";
import { createNameReport } from "./report-dialog";
import type { SiteStore } from "./storage";

const DEVIATION =
  "The lower it is, the surer the rating; above 110 the rating is provisional and shown with a question mark.";

export type Open = Extract<Profile, { kind: "open" }>;

/** "1612, from 48 rated games.", with ", provisional" after a provisional rating. */
function ratingWords({ rating }: Open): string {
  if (!rating) return "Not rated yet. Rated games in the arenas give a rating.";
  const provisional = rating.provisional ? ", provisional" : "";
  return `${ratingText(rating)}${provisional}, from ${count(rating.games, "rated game", "rated games")}.`;
}

/** "120 games: 64 won, 50 lost, 6 drawn.", or "No games yet." */
function totalsWords({ totals }: Open): string {
  const { games, won, lost, drew } = totals;
  if (games === 0) return "No games yet.";
  return `${count(games, "game", "games")}: ${won} won, ${lost} lost, ${drew} drawn.`;
}

/**
 * Fills `article` with the open profile `shown`, its games asked for by the name as the address
 * gives it, `asked`. The Report button is hidden for the device's own name and in the apps, which
 * can't sign in yet (see account-link.ts).
 */
export function showOpen(
  doc: Document,
  article: HTMLElement,
  storage: SiteStore,
  shown: Open,
  asked: string,
  app: boolean,
): void {
  const opened = find<HTMLElement>(article, ".profile-open");
  setText(find(article, ".profile-joined"), `Joined ${gameDay(shown.joinedAt)}.`);
  setText(find(opened, ".profile-rating"), ratingWords(shown));
  const deviation = find<HTMLElement>(opened, ".profile-deviation");
  deviation.hidden = !shown.rating;
  setText(
    deviation,
    shown.rating ? `Rating deviation: ${shown.rating.deviation}. ${DEVIATION}` : "",
  );
  find(opened, ".rating-chart").replaceChildren(
    ...(shown.history.length > 0 ? [ratingChart(doc, shown.name, shown.history)] : []),
  );
  setText(find(opened, ".profile-totals"), totalsWords(shown));
  const units = find<HTMLElement>(opened, ".profile-units");
  const { games } = shown.totals;
  units.replaceChildren(
    ...shown.units.map(({ unit, games: fielded }) =>
      html(
        doc,
        "li",
        {},
        `${UNIT_NAMES[unit].name}, in ${fielded} of ${count(games, "game", "games")}`,
      ),
    ),
  );
  units.hidden = shown.units.length === 0;
  find<HTMLElement>(opened, ".units-heading").hidden = units.hidden;

  const report = find<HTMLButtonElement>(opened, ".profile-report button");
  const own = signedInName(storage);
  report.hidden = app || (own !== null && nameKeys(own)[0] === nameKeys(shown.name)[0]);
  createNameReport(doc, storage, shown.name, report, find(opened, ".report-said"));
  // An account closed since the profile loaded says so in the closed profile's words.
  const closed = find(article, ".profile-closed").textContent;
  const read = (before?: string) => playerGames(asked, before);
  void createGameList(doc, find(opened, ".games"), read, { closed }).show();

  const results = find<HTMLElement>(opened, ".tournaments");
  results.hidden = shown.tournaments.length === 0;
  find(results, ".tournament-results").replaceChildren(
    ...shown.tournaments.map(({ id, name, endedAt, rank, players, points }) => {
      const words = `${ordinal(rank)} of ${players} in ${name}, ${dayOfYear(endedAt)}: ${count(points, "point", "points")}`;
      return html(doc, "li", {}, html(doc, "a", { href: tournamentPath(id) }, words));
    }),
  );
}
