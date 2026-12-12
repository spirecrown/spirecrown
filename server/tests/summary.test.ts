import { describe, expect, it } from "vitest";
import { lessonEnded, lessonStarted, startedCount } from "@spirecrown/protocol";
import type { GameCount } from "@spirecrown/protocol";
import { fromApi, fromLog, query, summarize } from "../scripts/summary";
import type { SummaryRow } from "../scripts/summary";

const STARTED = { event: "game-started", ending: "", winner: "", turns: 0 } as const;
const ENDED = { event: "game-ended", winner: "" } as const;

/** The rows of the plan's example, whose summary is under "What the developer sees". */
const ROWS: SummaryRow[] = [
  { ...STARTED, mode: "computer", level: "easy", language: "en-US", count: 3 },
  { ...STARTED, mode: "computer", level: "hard", language: "es", count: 1 },
  { ...STARTED, mode: "screen", level: "", language: "pt-BR", count: 1 },
  { ...STARTED, mode: "online", level: "", language: "en-US", count: 2 },
  {
    ...ENDED,
    mode: "computer",
    level: "easy",
    ending: "units",
    winner: "player",
    turns: 12,
    language: "en-US",
    count: 2,
  },
  {
    ...ENDED,
    mode: "computer",
    level: "easy",
    ending: "left",
    turns: 4,
    language: "en-US",
    count: 1,
  },
  {
    ...ENDED,
    mode: "screen",
    level: "",
    ending: "draw-passes",
    turns: 20,
    language: "pt-BR",
    count: 1,
  },
  { ...ENDED, mode: "online", level: "", ending: "timeout", turns: 7, language: "en-US", count: 2 },
];

const EXPECTED = `Spirecrown game counts: From dev.log

Against the computer: 4 started (beginner 0, easy 3, normal 0, hard 1); 2 finished, 1 left, 1 not heard from.
At one screen: 1 started; 1 finished, 0 left, 0 not heard from.
Online, counted by seat: 2 started; 2 finished, 0 left, 0 not heard from.

Finished games ended by: units 2, surrender 0, timeout 2, draw-units 0, draw-passes 1, draw-no-contact 0.
The player beat the computer: beginner 0 of 0, easy 2 of 2 (100%), normal 0 of 0, hard 0 of 0.
Left games stopped on turn: 1-2: 0, 3-5: 1, 6-10: 0, 11-20: 0, 21 or more: 0.
Languages, by games started: en-US 5, es 1, pt-BR 1; by language alone: en 5, es 1, pt 1.

Lessons, with the steps done when each was left:
moving: 0 started, 0 finished, 0 left.
attacking: 0 started, 0 finished, 0 left.
blocking: 0 started, 0 finished, 0 left.
recovery: 0 started, 0 finished, 0 left.
opening: 0 started, 0 finished, 0 left.
focus: 0 started, 0 finished, 0 left.
poison: 0 started, 0 finished, 0 left.
specials: 0 started, 0 finished, 0 left.
ending: 0 started, 0 finished, 0 left.
first-game: 0 started, 0 finished, 0 left.
`;

/** A fetcher that keeps its one request and gives this answer. */
function stub(status: number, body: string) {
  const seen: { url: string; init: RequestInit | undefined }[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    seen.push({ url, init });
    return new Response(body, { status });
  }) as unknown as typeof fetch;
  return { seen, fetcher };
}

describe("summary: the week's totals", () => {
  it("summary: the totals of a fixed set of rows, exactly", () => {
    expect(summarize(ROWS, "From dev.log")).toBe(EXPECTED);
  });

  it("summary: lessons are listed in order with started, finished, left, and the steps left at", () => {
    const row = (count: GameCount, times: number): SummaryRow => ({
      ...count,
      language: "en",
      count: times,
    });
    const rows = [
      row(lessonStarted("recovery"), 40),
      row(lessonEnded("recovery", 5, true), 31),
      row(lessonEnded("recovery", 4, false), 1),
      row(lessonEnded("recovery", 0, false), 2),
      row(lessonEnded("recovery", 2, false), 3),
      row(lessonStarted("moving"), 2),
    ];
    const lines = summarize(rows, "x").split("\n");
    const listed = lines.slice(
      lines.indexOf("Lessons, with the steps done when each was left:") + 1,
    );
    expect(listed.slice(0, 4)).toEqual([
      "moving: 2 started, 0 finished, 0 left.",
      "attacking: 0 started, 0 finished, 0 left.",
      "blocking: 0 started, 0 finished, 0 left.",
      "recovery: 40 started, 31 finished, 6 left (step 0: 2, step 2: 3, step 4: 1).",
    ]);
    // Lessons are not games.
    expect(summarize(rows, "x")).toContain("Against the computer: 0 started");
  });

  it("summary: no rows say no games were counted", () => {
    expect(summarize([], "The 7 days to 2026-12-17 (UTC)")).toBe(
      "Spirecrown game counts: The 7 days to 2026-12-17 (UTC)\n\nNo games were counted.\n",
    );
  });

  it("summary: more than 10 languages end with how many more", () => {
    const languages = ["ar", "bn", "cs", "da", "de", "el", "en", "es", "fi", "fr", "he", "hi"];
    const rows = languages.map((language): SummaryRow => ({
      ...startedCount("screen", ""),
      language,
      count: 1,
    }));
    const shown = languages
      .slice(0, 10)
      .map((language) => `${language} 1`)
      .join(", ");
    expect(summarize(rows, "x")).toContain(
      `Languages, by games started: ${shown}, and 2 more; by language alone: ${shown}, and 2 more.`,
    );
  });

  it("summary: fromLog reads the count lines among other output, and skips what isn't a count", () => {
    const first: GameCount = startedCount("screen", "");
    const second: GameCount = { ...first, mode: "computer", level: "hard" };
    const text = [
      "  VITE v8.3.4  ready in 812 ms",
      `count ${JSON.stringify({ ...first, language: "es-MX" })}`,
      `{ event: 'page-error', kind: 'error', message: 'Error: x' }`,
      "count {",
      `[wrangler] count ${JSON.stringify({ ...second, language: "en" })}`,
      `{ event: 'page-error', message: 'count {}' }`,
      `page-error count {"a":1}`,
      `count ${JSON.stringify(second)}`,
      `count ${JSON.stringify({ ...first, turns: 4, language: "fr" })}`,
    ].join("\n");
    expect(fromLog(text)).toEqual([
      { ...first, language: "es-MX", count: 1 },
      { ...second, language: "en", count: 1 },
    ]);
  });

  it("summary: the query reads the blobs in BLOBS's order, groups by the columns, and weights by the sample interval", () => {
    const sql = query(7);
    const blobs = ["mode", "level", "ending", "winner", "language"];
    for (const [index, name] of blobs.entries())
      expect(sql).toContain(`blob${index + 1} AS ${name}`);
    expect(sql).toContain("index1 AS event");
    expect(sql).toContain("double1 AS turns");
    expect(sql).toContain("SUM(_sample_interval) AS total");
    expect(sql).toContain("GROUP BY index1, blob1, blob2, blob3, blob4, blob5, double1");
    expect(sql).toContain("FROM spirecrown_games");
    expect(sql).toContain("INTERVAL '7' DAY");
    expect(query(92)).toContain("INTERVAL '92' DAY");
  });

  it("summary: fromApi posts the query with the token and reads numbers given as strings", async () => {
    const answer = {
      meta: [],
      data: [
        {
          event: "game-started",
          mode: "screen",
          level: "",
          ending: "",
          winner: "",
          language: "es",
          turns: "0",
          total: "3",
        },
      ],
      rows: 1,
    };
    const { seen, fetcher } = stub(200, JSON.stringify(answer));
    expect(await fromApi(7, "acc", "tok", fetcher)).toEqual([
      { ...startedCount("screen", ""), language: "es", count: 3 },
    ]);
    expect(seen).toHaveLength(1);
    const [{ url, init } = { url: "", init: undefined }] = seen;
    expect(url).toBe("https://api.cloudflare.com/client/v4/accounts/acc/analytics_engine/sql");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer tok");
    expect(init?.body).toBe(query(7));
  });

  it("summary: an error from Cloudflare names its status", async () => {
    const body = JSON.stringify({ errors: [{ code: 10000, message: "Authentication error" }] });
    const { fetcher } = stub(403, body);
    await expect(fromApi(7, "acc", "bad", fetcher)).rejects.toThrow(/^Cloudflare answered 403: /);
  });
});
