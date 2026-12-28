// The words of arena tournaments that the server and the pages both write, and the limits they
// name. It loads neither Zod nor the engine, so the profile page can import it
// (`@spirecrown/protocol/tournament-words`).
import type { TournamentInfo, TournamentKind } from "./tournaments";
import { clockTime, count, zoned } from "./words";

/** How far ahead a start may be chosen: as far as the Weekly Arena is announced (a guess). */
export const STARTS_WITHIN_DAYS = 7;
/** The tournaments an account may create in a day: lichess's 240 cost a day at 20 each. */
export const TOURNAMENTS_PER_DAY = 12;
/** Nobody is paired this close to the end: lila's `pairingsClosed` for turns of 300 seconds. */
export const PAIRINGS_CLOSE_MS = 2 * 60_000;
/** The standings rows a page shows, as lichess pages its arena standings. */
export const STANDINGS_PAGE = 10;

/** A tournament's page. */
export function tournamentPath(id: string): string {
  return `/t/${id}`;
}

/** "Weekly Arena", "Arena by mira", or "Arena by a deleted player": a tournament has no free text. */
export function tournamentName(kind: TournamentKind, creator: string | null): string {
  return kind === "weekly" ? "Weekly Arena" : `Arena by ${creator ?? "a deleted player"}`;
}

/** "1st", "2nd", "3rd", "4th", "11th", "21st", "111th". */
export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th");
  return `${n}${suffix}`;
}

/** When the tournament ends: its length after the start. */
export function endsAt({
  startsAt,
  minutes,
}: Pick<TournamentInfo, "startsAt" | "minutes">): number {
  return startsAt + minutes * 60_000;
}

type Facts = Pick<TournamentInfo, "minutes" | "turnTime" | "rated">;

/** "4 hours, Standard turns, rated" or "90 minutes, Long turns, casual". */
export function tournamentTerms({ minutes, turnTime, rated }: Facts): string {
  const length =
    minutes % 60 === 0 ? count(minutes / 60, "hour", "hours") : count(minutes, "minute", "minutes");
  const turns = turnTime === "standard" ? "Standard" : "Long";
  return `${length}, ${turns} turns, ${rated ? "rated" : "casual"}`;
}

/** "4 hours, Standard turns, rated." or "90 minutes, Long turns, casual." */
export function tournamentFacts(facts: Facts): string {
  return `${tournamentTerms(facts)}.`;
}

/** "Saturday 12 December at 17:00", in `timeZone`, or the device's zone when it is left out. */
export function weekdayAndTime(at: number, timeZone?: string): string {
  const day = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...zoned(timeZone),
  });
  return `${day.format(at)} at ${clockTime(at, timeZone)}`;
}

/** Each game's points, oldest first, separated by spaces: "2 2 4 0". */
export function resultsText(results: number[]): string {
  return results.join(" ");
}
