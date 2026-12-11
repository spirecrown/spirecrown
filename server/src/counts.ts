// How the server writes a count of a game to Analytics Engine, and whose games it counts.
import type { GameCount } from "@spirecrown/protocol";

/** The dataset `wrangler.jsonc` binds as GAMES, which the summary queries. */
export const DATASET = "spirecrown_games";

/**
 * A data point's blobs, in order: the summary reads them back by position. The event is its
 * index, and the turns its one double.
 */
export const BLOBS = ["mode", "level", "ending", "winner", "language"] as const;

export interface CountRow extends GameCount {
  language: string;
}

interface Dataset {
  writeDataPoint(point: { indexes: string[]; blobs: string[]; doubles: number[] }): void;
}

const LANGUAGE = /^([a-z]{2,3})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?(?:-|$)/i;

/**
 * The browser's first language, reduced to a language, a script, and a region at most, for
 * counting its games; `und` when it names none, and null when it objects to being counted with
 * Global Privacy Control or Do Not Track.
 */
export function languageFor(headers: Headers): string | null {
  if (headers.get("Sec-GPC") === "1" || headers.get("DNT") === "1") return null;
  const first = (headers.get("Accept-Language") ?? "").split(",")[0] ?? "";
  const match = LANGUAGE.exec(first.split(";")[0]?.trim() ?? "");
  if (!match) return "und";
  const [, language = "", script, region] = match;
  const parts = [language.toLowerCase()];
  if (script) parts.push(script.charAt(0).toUpperCase() + script.slice(1).toLowerCase());
  if (region) parts.push(region.toUpperCase());
  return parts.join("-");
}

/** Writes one count, and prints it too when LOG_COUNTS is on. */
export function countIn(env: { GAMES: Dataset; LOG_COUNTS: string }, row: CountRow): void {
  env.GAMES.writeDataPoint({
    indexes: [row.event],
    blobs: BLOBS.map((name) => row[name]),
    doubles: [row.turns],
  });
  if (env.LOG_COUNTS === "1") console.log(`count ${JSON.stringify(row)}`);
}
