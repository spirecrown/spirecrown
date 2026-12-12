// Prints the totals of the game and lesson counts: from Analytics Engine's SQL API, or from the `count`
// lines of a saved `pnpm dev` output.
//
//   CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… pnpm --filter @spirecrown/server summary [--days 7]
//   pnpm --filter @spirecrown/server summary --log dev.log
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { consistent, ENDINGS, LESSON_IDS, LEVELS } from "@spirecrown/protocol/counts";
import type { GameMode } from "@spirecrown/protocol/counts";
import { BLOBS, DATASET } from "../src/counts.ts";
import type { CountRow } from "../src/counts.ts";

export type SummaryRow = CountRow & { count: number };

/** Analytics Engine keeps three months of data, so no more can be asked for. */
const MOST_DAYS = 92;

/** How many languages each list shows before saying how many more there are. */
const LANGUAGES_SHOWN = 10;

const MODES: [GameMode, string][] = [
  ["computer", "Against the computer"],
  ["screen", "At one screen"],
  ["online", "Online, counted by seat"],
];

/** The turns a left game stopped on, in buckets from its lowest turn up to the next bucket's. */
const TURN_BUCKETS: [number, string][] = [
  [1, "1-2"],
  [3, "3-5"],
  [6, "6-10"],
  [11, "11-20"],
  [21, "21 or more"],
];

/** The SQL that totals the last `days` days of counts, one row for each distinct count. */
export function query(days: number): string {
  const columns = BLOBS.map((_name, index) => `blob${index + 1}`);
  const blobs = BLOBS.map((name, index) => `${columns[index]} AS ${name}`).join(", ");
  // Grouped by the columns, not their aliases, and summed into `total`, not `count`, as the SQL
  // API's own examples do.
  return [
    `SELECT index1 AS event, ${blobs}, double1 AS turns, SUM(_sample_interval) AS total`,
    `FROM ${DATASET}`,
    `WHERE timestamp > NOW() - INTERVAL '${days}' DAY`,
    `GROUP BY index1, ${columns.join(", ")}, double1`,
    "FORMAT JSON",
  ].join("\n");
}

/** The counts of the last `days` days, from the SQL API with a token holding Account Analytics Read. */
export async function fromApi(
  days: number,
  account: string,
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<SummaryRow[]> {
  const response = await fetcher(
    `https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`,
    { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: query(days) },
  );
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Cloudflare answered ${response.status}: ${text.slice(0, 200)}`);
  }
  const { data } = (await response.json()) as { data: (CountRow & { total: number })[] };
  // The API may give numbers as strings.
  return data.map(({ total, ...row }) => ({
    ...row,
    turns: Number(row.turns),
    count: Number(total),
  }));
}

/** The counts a `pnpm dev` output printed, one for each `count {…}` line that parses as one. */
export function fromLog(text: string): SummaryRow[] {
  const rows: SummaryRow[] = [];
  for (const [, json = ""] of text.matchAll(/count (\{.*)$/gm)) {
    try {
      const row = JSON.parse(json) as CountRow;
      // Another line can hold `count {`, such as a page error that quotes one.
      if (typeof row.language === "string" && consistent(row)) rows.push({ ...row, count: 1 });
    } catch {
      // A line cut short or mixed with other output.
    }
  }
  return rows;
}

function total(rows: SummaryRow[], where: (row: SummaryRow) => boolean = () => true): number {
  return rows.filter(where).reduce((sum, row) => sum + row.count, 0);
}

/** `name count` for each, most first, at most ten, then how many more there are. */
function ranked(counts: Map<string, number>): string {
  const sorted = [...counts].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0));
  const shown = sorted.slice(0, LANGUAGES_SHOWN).map(([name, count]) => `${name} ${count}`);
  const more = sorted.length - LANGUAGES_SHOWN;
  return `${shown.join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
}

function byKey(rows: SummaryRow[], key: (row: SummaryRow) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(key(row), (counts.get(key(row)) ?? 0) + row.count);
  return counts;
}

/** The plain-text summary of the counts, under the heading. */
export function summarize(rows: SummaryRow[], heading: string): string {
  const title = `Spirecrown game counts: ${heading}\n\n`;
  if (total(rows) === 0) return `${title}No games were counted.\n`;

  const started = rows.filter((row) => row.event === "game-started");
  const ended = rows.filter((row) => row.event === "game-ended");
  const finished = ended.filter((row) => row.ending !== "left");
  const left = ended.filter((row) => row.ending === "left");

  const modes = MODES.map(([mode, label]) => {
    const inMode = (row: SummaryRow) => row.mode === mode;
    const begun = total(started, inMode);
    const done = total(finished, inMode);
    const gone = total(left, inMode);
    const levels = LEVELS.map(
      (level) => `${level} ${total(started, (row) => inMode(row) && row.level === level)}`,
    );
    const byLevel = mode === "computer" ? ` (${levels.join(", ")})` : "";
    // A game started before the window can end inside it.
    const silent = Math.max(0, begun - done - gone);
    return `${label}: ${begun} started${byLevel}; ${done} finished, ${gone} left, ${silent} not heard from.`;
  });

  // A lesson, not a game, is finished.
  const endings = ENDINGS.filter((ending) => ending !== "left" && ending !== "finished")
    .map((ending) => `${ending} ${total(finished, (row) => row.ending === ending)}`)
    .join(", ");

  const beaten = LEVELS.map((level) => {
    const played = finished.filter((row) => row.mode === "computer" && row.level === level);
    const games = total(played);
    const wins = total(played, (row) => row.winner === "player");
    return `${level} ${wins} of ${games}${games > 0 ? ` (${Math.round((wins / games) * 100)}%)` : ""}`;
  }).join(", ");

  const stopped = TURN_BUCKETS.map(([from, label], index) => {
    const below = TURN_BUCKETS[index + 1]?.[0] ?? Infinity;
    return `${label}: ${total(left, (row) => row.turns >= from && row.turns < below)}`;
  }).join(", ");

  const lessons = LESSON_IDS.map((id) => {
    const ofLesson = (row: SummaryRow) => row.mode === "lesson" && row.level === id;
    const begun = total(rows, (row) => ofLesson(row) && row.event === "lesson-started");
    const ends = rows.filter((row) => ofLesson(row) && row.event === "lesson-ended");
    const done = total(ends, (row) => row.ending === "finished");
    const gone = ends.filter((row) => row.ending === "left");
    const steps = [...byKey(gone, (row) => String(row.turns))]
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([step, count]) => `step ${step}: ${count}`);
    const where = steps.length > 0 ? ` (${steps.join(", ")})` : "";
    return `${id}: ${begun} started, ${done} finished, ${total(gone)} left${where}.`;
  });

  const languages = ranked(byKey(started, (row) => row.language));
  const alone = ranked(byKey(started, (row) => row.language.split("-")[0] ?? ""));

  return [
    title,
    ...modes.map((line) => `${line}\n`),
    "\n",
    `Finished games ended by: ${endings}.\n`,
    `The player beat the computer: ${beaten}.\n`,
    `Left games stopped on turn: ${stopped}.\n`,
    `Languages, by games started: ${languages}; by language alone: ${alone}.\n`,
    "\n",
    "Lessons, with the steps done when each was left:\n",
    ...lessons.map((line) => `${line}\n`),
  ].join("");
}

/** The rows and the heading the command line asks for. */
async function asked(args: string[]): Promise<{ rows: SummaryRow[]; heading: string }> {
  const { values } = parseArgs({
    args,
    options: { days: { type: "string" }, log: { type: "string" } },
  });
  const days = Number(values.days ?? 7);
  if (!Number.isInteger(days) || days < 1 || days > MOST_DAYS) {
    throw new Error(`--days takes a whole number from 1 to ${MOST_DAYS}.`);
  }
  if (values.log !== undefined) {
    // From where pnpm was run, not from server/, where it runs the script.
    const file = resolve(process.env["INIT_CWD"] ?? ".", values.log);
    return { rows: fromLog(readFileSync(file, "utf8")), heading: `From ${values.log}` };
  }
  const account = process.env["CLOUDFLARE_ACCOUNT_ID"];
  const token = process.env["CLOUDFLARE_API_TOKEN"];
  if (!account || !token) {
    throw new Error(
      "Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (a token with Account Analytics Read) to read the counts, or pass --log with a saved pnpm dev output.",
    );
  }
  const today = new Date().toISOString().slice(0, 10);
  return {
    rows: await fromApi(days, account, token),
    heading: `The ${days} days to ${today} (UTC)`,
  };
}

if (import.meta.main) {
  try {
    const { rows, heading } = await asked(process.argv.slice(2));
    process.stdout.write(summarize(rows, heading));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
