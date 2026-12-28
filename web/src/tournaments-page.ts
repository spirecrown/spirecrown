// The list of tournaments, /tournaments, and the form that creates one: the tournaments in
// progress, upcoming, and finished, each one link to its page, and for a signed-in player a
// tournament of their own, which opens its page once made.
import type { TournamentList, TournamentListing, TournamentRequest } from "@spirecrown/protocol";
import {
  endsAt,
  STARTS_WITHIN_DAYS,
  tournamentPath,
  tournamentTerms,
  weekdayAndTime,
} from "@spirecrown/protocol/tournament-words";
import { clockTime, count } from "@spirecrown/protocol/words";
import { signedInName } from "./account-link";
import { oneAtATime, PROBLEMS } from "./api";
import type { Result } from "./api";
import { find, html, setText } from "./dom";
import { siteAddress } from "./site";
import type { Store } from "./storage";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const WHEN = `Choose a start time from now to ${STARTS_WITHIN_DAYS} days ahead.`;

export interface TournamentsPageOptions {
  read: () => Promise<Result<TournamentList>>;
  create: (request: TournamentRequest) => Promise<Result<{ id: string }>>;
  now: () => number;
  storage: Store;
  /** Leaves for another page. */
  go: (url: string) => void;
  /** The zone the times are written in; the device's when it is left out. */
  zone?: string;
}

/**
 * A listing as one link's words, its whole name (WCAG 2.4.4): "Weekly Arena, Saturday 12 December
 * at 17:00, 4 hours, Standard turns, rated: 23 players joined."
 */
function listingText(listing: TournamentListing, zone: string | undefined): string {
  const { name, startsAt, status, players, winner } = listing;
  const named = `${name}, ${weekdayAndTime(startsAt, zone)}, ${tournamentTerms(listing)}`;
  const counted = count(players, "player", "players");
  switch (status) {
    case "created":
      return `${named}: ${counted} joined.`;
    case "started":
      return `${named}: in progress, ${counted}, ends at ${clockTime(endsAt(listing), zone)}.`;
    case "finished": {
      // A finished tournament had a game, or it would have been deleted, so it has a winner.
      const { name: won, points } = winner ?? { name: null, points: 0 };
      const scored = count(points, "point", "points");
      return `${named}: won by ${won ?? "a deleted player"} with ${scored}, ${counted}.`;
    }
  }
}

/** Wires tournaments.html: reads the list once, and offers the form to a signed-in player. */
export function createTournamentsPage(doc: Document, options: TournamentsPageOptions): void {
  const { read, create, now, storage, go, zone } = options;
  const status = find(doc, ".tournaments-status");
  const signedOut = find<HTMLElement>(doc, ".create-signed-out");
  const form = find<HTMLFormElement>(doc, ".create-tournament");
  const length = find<HTMLSelectElement>(form, "#tournament-length");
  const startTime = find<HTMLElement>(form, ".start-time");
  const chosenTime = find<HTMLInputElement>(form, "#tournament-start");
  const rated = find<HTMLInputElement>(form, 'input[name="rated"]');
  const listed = find<HTMLInputElement>(form, 'input[name="listed"]');
  const formStatus = find(form, ".create-status");
  const checked = (name: string) =>
    find<HTMLInputElement>(form, `input[name="${name}"]:checked`).value;

  const signedIn = signedInName(storage) !== null;
  signedOut.hidden = signedIn;
  form.hidden = !signedIn;

  /** Shows the form's choices: the time input for a chosen time, Rated only where it can be. */
  function drawForm(): void {
    startTime.hidden = checked("starts") !== "chosen";
    const ratable = checked("turn-time") === "standard" && listed.checked;
    rated.disabled = !ratable;
    if (!ratable) rated.checked = false;
  }

  /** When the chosen start is, or null if it is outside the time a tournament may start in. */
  function startsAt(): number | null {
    const starts = checked("starts");
    const at =
      starts === "chosen" ? new Date(chosenTime.value).getTime() : now() + Number(starts) * MINUTE;
    return at >= now() && at <= now() + STARTS_WITHIN_DAYS * DAY ? at : null;
  }

  async function submit(): Promise<void> {
    const at = startsAt();
    if (at === null) return setText(formStatus, WHEN);
    setText(formStatus, "");
    const made = await create({
      startsAt: at,
      minutes: Number(length.value) as TournamentRequest["minutes"],
      turnTime: checked("turn-time") === "long" ? "long" : "standard",
      rated: rated.checked,
      listed: listed.checked,
    });
    if (!made.ok) return setText(formStatus, PROBLEMS[made.problem]);
    go(siteAddress(tournamentPath(made.data.id)));
  }

  form.addEventListener("change", drawForm);
  const once = oneAtATime();
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    once(submit)();
  });
  drawForm();

  function drawList(list: TournamentList): void {
    for (const section of ["started", "upcoming", "finished"] as const) {
      const shown = find<HTMLUListElement>(doc, `.tournament-list.${section}`);
      const items = list[section].map((listing) =>
        html(
          doc,
          "li",
          {},
          html(
            doc,
            "a",
            { href: siteAddress(tournamentPath(listing.id)) },
            listingText(listing, zone),
          ),
        ),
      );
      shown.replaceChildren(...items);
      shown.hidden = items.length === 0;
      find<HTMLElement>(shown.parentElement ?? doc, ".tournament-none").hidden = items.length > 0;
    }
  }

  void read().then((answer) => {
    if (!answer.ok) return setText(status, PROBLEMS[answer.problem]);
    drawList(answer.data);
  });
}
