// What the pages say of a tournament's pairings and its end, apart from its socket's client, so
// that the play page's result dialog says it without loading online play.
import type { Entry, TournamentInfo } from "@spirecrown/protocol";
import { ordinal } from "@spirecrown/protocol/tournament-words";
import { count } from "@spirecrown/protocol/words";
import type { Link } from "./dom";
import { playPath } from "./site";

/** A pairing: the game's room, and the opponent's name. */
export interface Paired {
  room: string;
  opponent: string;
}

/** How long the page shows a pairing before it opens the game. */
export const PAIRED_PAGE_MS = 3_000;

export function pairedText(opponent: string): string {
  return `Paired against ${opponent}. Your game opens in ${PAIRED_PAGE_MS / 1000} seconds.`;
}

/** The link that opens the player's game at once. */
export function openNow(room: string): Link {
  return { href: playPath("room", room), text: "Open it now" };
}

export const OVER = "The tournament is over.";

/** "mira won with 24 points.", or nothing with no winner. */
function winnerText({ winner }: TournamentInfo): string {
  if (!winner) return "";
  const { name, points } = winner;
  return `${name ?? "A deleted player"} won with ${count(points, "point", "points")}.`;
}

/** "The tournament is over. mira won with 24 points." */
export function wonText(info: TournamentInfo): string {
  return `${OVER} ${winnerText(info)}`.trim();
}

/**
 * What the result dialog of the game in `room` says of its tournament: the next pairing, the
 * player's place, a pause, that the tournament is over, or that it ended before the game did;
 * nothing before it is heard. A game still in play at the end never counted, so its room stays on
 * the player's entry.
 */
export function afterGameText(
  info: TournamentInfo | null,
  entry: Entry | null,
  paired: Paired | null,
  room: string,
): string {
  if (paired) return pairedText(paired.opponent);
  if (!info || !entry) return "";
  if (info.status === "finished") {
    if (entry.room !== room) return wonText(info);
    return `The tournament ended while you played, so this game doesn't count. ${winnerText(info)}`.trim();
  }
  if (entry.state === "paused") return "Paused. Go back to the tournament to resume.";
  const { rank, points, fire } = entry;
  const place = `You're ${ordinal(rank)} of ${info.players} with ${count(points, "point", "points")}${fire ? ", on a streak" : ""}.`;
  return `${place} You'll be paired again as soon as an opponent is free.`;
}
