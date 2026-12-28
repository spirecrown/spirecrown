// The words the server and the pages both write about a game, so that a link preview's description
// and the page's facts are one function. It takes only types from the engine, so that the
// account page, which loads no engine, can use it.
import type { Side } from "@spirecrown/engine";
import { lazily } from "./lazily";

export const SIDE_NAMES: Record<Side, string> = { north: "North", south: "South" };

const DAY_PARTS = { day: "numeric", month: "long", year: "numeric" } as const;
const dayFormat = lazily(() => new Intl.DateTimeFormat("en-GB", DAY_PARTS));
// In UTC, the Worker's zone, so that a link preview and the page name the same day for a game.
const gameDayFormat = lazily(
  () => new Intl.DateTimeFormat("en-GB", { ...DAY_PARTS, timeZone: "UTC" }),
);

const dayOfYearFormat = lazily(
  () =>
    new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    }),
);

/** "10 December 2026", in the reader's own time zone. */
export function day(at: number): string {
  return dayFormat().format(new Date(at));
}

/**
 * "10 December 2026" in UTC: the day an archived game or a profile names, the same on its page and
 * its link preview.
 */
export function gameDay(at: number): string {
  return gameDayFormat().format(new Date(at));
}

/** "10 December" in UTC, as gameDay names the day, for a date in the year at hand. */
export function dayOfYear(at: number): string {
  return dayOfYearFormat().format(new Date(at));
}

/** The zone option for Intl: `timeZone`, or the device's zone when it is left out. */
export function zoned(timeZone: string | undefined): { timeZone?: string } {
  return timeZone === undefined ? {} : { timeZone };
}

/** "17:00", on a 24-hour clock, in `timeZone`, or the device's zone when it is left out. */
export function clockTime(at: number, timeZone?: string): string {
  const time = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    ...zoned(timeZone),
  });
  return time.format(at);
}

/** "10 December 2026 at 14:30 UTC": when something on the site was made, in UTC as gameDay is. */
export function dayAndTime(at: number): string {
  return `${gameDay(at)} at ${clockTime(at, "UTC")} UTC`;
}

/** "1 turn", "42 turns": the count and its word, plural but for one; `many` is `one` and an "s". */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Who sat in a seat of an archived game, as the archive reads it now. */
export type Player = { kind: "account"; name: string } | { kind: "guest" } | { kind: "deleted" };

/** The account's name, "Guest", or "Deleted player". */
export function playerName(player: Player): string {
  if (player.kind === "account") return player.name;
  return player.kind === "guest" ? "Guest" : "Deleted player";
}

const MINUTE_MS = 60_000;

/**
 * Time left in words, rounded down to the minute: "2 days 3 hours" at a day or more, "5 hours 12
 * minutes" at an hour or more, "12 minutes", or "less than a minute".
 */
export function timeLeftText(ms: number): string {
  const minutes = Math.floor(ms / MINUTE_MS);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return withSmaller(count(days, "day", "days"), hours % 24, "hour", "hours");
  if (hours > 0)
    return withSmaller(count(hours, "hour", "hours"), minutes % 60, "minute", "minutes");
  return minutes > 0 ? count(minutes, "minute", "minutes") : "less than a minute";
}

/** "2 days 3 hours", or "2 days" when there are no hours. */
function withSmaller(larger: string, n: number, one: string, many: string): string {
  return n > 0 ? `${larger} ${count(n, one, many)}` : larger;
}
