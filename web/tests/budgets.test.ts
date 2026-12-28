// The performance budgets in lighthouserc.json, checked through Lighthouse CI's own assertion code
// on made-up results, so no browser runs: every page is measured, every page has every budget,
// and 100 KB more JavaScript fails each page. Then the table scripts/budgets.ts prints of a run.
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import {
  budgetsFor,
  config,
  getAllAssertionResults,
  kib,
  limit,
  report,
  ROOM,
} from "../scripts/budgets";
import { startsAGame } from "../scripts/lighthouse";
import { pagePath } from "../scripts/pages";
import { builtPage } from "./dom-helpers";

const WEB = `${import.meta.dirname}/..`;
const read = (path: string) => readFileSync(`${WEB}/${path}`, "utf8");

const { ci } = config;
const urls = ci.collect.url;

const TYPES = [
  "document",
  "script",
  "stylesheet",
  "font",
  "image",
  "media",
  "other",
  "total",
] as const;
type Type = (typeof TYPES)[number];
const TIMINGS = [
  "largest-contentful-paint",
  "cumulative-layout-shift",
  "total-blocking-time",
] as const;

const pathOf = (url: string) => new URL(url).pathname;
const urlAt = (path: string) => urls.find((url) => pathOf(url) === path) ?? "";

/**
 * A Lighthouse result for `url` with every measure at its budget, and `change` more of some: bytes
 * of a type of file, or a timing.
 */
function resultAt(
  url: string,
  change: Partial<Record<Type | (typeof TIMINGS)[number], number>> = {},
) {
  const budgets = budgetsFor(url);
  const timing = (id: (typeof TIMINGS)[number]) => ({
    score: 1,
    numericValue: limit(budgets, id) + (change[id] ?? 0),
  });
  const items = TYPES.map((resourceType) => ({
    resourceType,
    transferSize:
      limit(budgets, `resource-summary:${resourceType}:size`) + (change[resourceType] ?? 0),
    requestCount: 1,
  }));
  return {
    requestedUrl: url,
    finalUrl: url,
    environment: { benchmarkIndex: 4023.4 },
    categories: { accessibility: { score: 1 }, seo: { score: 1 } },
    audits: {
      ...Object.fromEntries(TIMINGS.map((id) => [id, timing(id)])),
      "resource-summary": {
        score: null,
        details: {
          items: [...items, { resourceType: "third-party", transferSize: 0, requestCount: 0 }],
        },
      },
    },
  };
}

/** The assertions that fail on these results, as "<url> <audit>.<property>". */
const failures = (results: unknown[]) =>
  getAllAssertionResults(ci.assert, results).map(
    ({ url, auditId, auditProperty }) => `${url} ${auditId}.${auditProperty}`,
  );

describe("budgets: what Lighthouse measures", () => {
  it("budgets: every page the build makes is measured by Lighthouse", () => {
    const measured = urls.map(pathOf);
    const pages = readdirSync(WEB).filter((file) => file.endsWith(".html"));
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) {
      expect(measured, `${page} has no address in ci.collect.url`).toContain(pagePath(page));
    }
  });

  // Review: Play now's address was measured only as a first visit, where the lessons are offered
  // and no game starts, so the game and the computer's worker were never measured.
  it("budgets: the play page is measured as a first visit at /play, and at Play now's address, which alone starts a game, as a later visit", () => {
    const playNow = [...builtPage("index.html").querySelectorAll("a")].find(
      (link) => link.textContent?.trim() === "Play now",
    );
    const address = (url: string) => new URL(url).pathname + new URL(url).search;
    expect(urls.filter(startsAGame).map(address)).toEqual([playNow?.getAttribute("href")]);
    expect(urls.map(address)).toContain("/play");
  });

  it("budgets: every measured page has a budget for each kind of file, for third parties, and for the three timings", () => {
    for (const url of urls) {
      const budgets = budgetsFor(url);
      const keys = [
        ...TYPES.map((type) => `resource-summary:${type}:size`),
        "resource-summary:third-party:count",
        ...TIMINGS,
        "categories:accessibility",
      ];
      for (const key of keys) expect(budgets[key]?.[0], `${url} ${key}`).toBe("error");
      expect(limit(budgets, "resource-summary:third-party:count"), url).toBe(0);
      expect(budgets["categories:accessibility"]?.[1].minScore, url).toBe(1);
    }
  });

  it("budgets: the timings are the Core Web Vitals' good lines, over the median of three runs", () => {
    expect(ci.collect.numberOfRuns).toBe(3);
    const lines = {
      "largest-contentful-paint": 2500,
      "cumulative-layout-shift": 0.1,
      "total-blocking-time": 200,
    };
    for (const url of urls) {
      for (const [id, line] of Object.entries(lines)) {
        expect(budgetsFor(url)[id]?.[1], `${url} ${id}`).toEqual({
          maxNumericValue: line,
          aggregationMethod: "median",
        });
      }
    }
  });

  it("budgets: every byte budget is a whole number of 5 KiB", () => {
    for (const { assertions } of ci.assert.assertMatrix) {
      for (const [key, [, { maxNumericValue }]] of Object.entries(assertions)) {
        if (/^resource-summary:.*:size$/.test(key)) {
          expect(maxNumericValue, key).toBeGreaterThanOrEqual(0);
          expect((maxNumericValue ?? NaN) % 5120, key).toBe(0);
        }
      }
    }
  });

  // Review: CI retries the browser tests once, and a test that passes on its retry passes CI, so a
  // slow first run of the interaction test would pass.
  it("budgets: the interaction test is never retried", () => {
    expect(read("e2e/interaction-time.spec.ts")).toMatch(
      /^test\.describe\.configure\(\{ retries: 0 \}\);$/m,
    );
  });

  it("budgets: SEO is asserted on the pages search engines index and on no other", () => {
    const pages = readdirSync(WEB).filter((file) => file.endsWith(".html"));
    for (const page of pages) {
      const seo = budgetsFor(urlAt(pagePath(page)))["categories:seo"];
      if (read(page).includes('<meta name="robots" content="noindex"')) {
        expect(seo, page).toBeUndefined();
      } else {
        expect(seo, page).toEqual(["error", { minScore: 1 }]);
      }
    }
  });
});

describe("budgets: the room kept for what a script draws", () => {
  it("budgets: each list only a script draws keeps a screen's room while it can still arrive or is still being written", () => {
    for (const [page, list] of [
      ["team.html", "#roster"],
      ["units.html", "#units"],
      ["learn.html", "#lessons"],
    ] as const) {
      expect(builtPage(page).querySelector(`main ${list}:empty`), page).not.toBeNull();
    }
    expect(read("src/play.css")).toMatch(
      /@media \(scripting: enabled\)\s*\{\s*main:not\(:has\(> \.loading\[role="alert"\]\)\)\s+:is\(#roster, #units, #lessons\):is\(:empty, \[aria-busy="true"\]\)\s*\{[^}]*min-height:\s*100svh/,
    );
  });

  it("budgets: the account page, My games, a profile, the leaderboard, the tournaments, and a tournament keep a screen's room for what their scripts show", () => {
    expect(read("src/play.css")).toMatch(
      /@media \(scripting: enabled\)\s*\{\s*:is\(\s*\.account-main,\s*\.games-main,\s*\.profile-main,\s*\.leaderboard-main,\s*\.tournaments-main,\s*\.tournament-main\s*\)\s*\{[^}]*min-height:\s*100svh/,
    );
  });
});

describe("budgets: what LHCI makes of them", () => {
  it("budgets: a page exactly at its budgets passes", () => {
    expect(failures(urls.map((url) => resultAt(url)))).toEqual([]);
  });

  it("budgets: 100 KB more JavaScript fails every measured page", () => {
    for (const heavier of urls) {
      const results = urls.map((url) =>
        url === heavier ? resultAt(url, { script: 100_000, total: 100_000 }) : resultAt(url),
      );
      expect(failures(results).sort()).toEqual([
        `${heavier} resource-summary.script.size`,
        `${heavier} resource-summary.total.size`,
      ]);
    }
  });

  // Review: whether the play page loaded the computer's worker depended on which side moved first,
  // and LHCI's default took the lightest of the three runs, so the worker's code was asserted in
  // about one CI run in eight. The bytes are asserted on the heaviest run.
  it("budgets: a page heavier in one run of three fails", () => {
    for (const url of urls) {
      const runs = [resultAt(url), resultAt(url, { script: 1, total: 1 }), resultAt(url)];
      expect(failures(runs).sort(), url).toEqual([
        `${url} resource-summary.script.size`,
        `${url} resource-summary.total.size`,
      ]);
    }
  });

  it("budgets: an image or a sound on a page that loads none today fails", () => {
    const play = urlAt("/play");
    expect(failures([resultAt(play, { image: 1 })])).toEqual([
      `${play} resource-summary.image.size`,
    ]);
    const home = urlAt("/");
    expect(failures([resultAt(home, { media: 1 })])).toEqual([
      `${home} resource-summary.media.size`,
    ]);
  });
});

/** A folder as LHCI's filesystem upload leaves it, with these results as its runs. */
function lastRun(results: unknown[]): string {
  const folder = mkdtempSync(`${tmpdir()}/lighthouseci-`);
  const runs = results.map((result, index) => {
    const jsonPath = `${folder}/run-${index}.report.json`;
    writeFileSync(jsonPath, JSON.stringify(result));
    return { url: "", isRepresentativeRun: index === 0, jsonPath };
  });
  writeFileSync(`${folder}/manifest.json`, JSON.stringify(runs));
  return folder;
}

/** The table's lines for these runs. */
const table = (results: unknown[]) => report(lastRun(results), "").text.split("\n");

describe("budgets: the table of a run", () => {
  it("budgets: the table shows each page's measures beside its budgets", () => {
    const lines = table([resultAt(urlAt("/")), resultAt(urlAt("/play"))]);
    expect(lines[0]).toBe(
      "Performance budgets: Lighthouse on `vite preview`, mobile emulation, 3 runs a page (benchmarkIndex 4,023), each measure taken over the runs as it is asserted: the median of the timings, and the largest of the bytes. Bytes are uncompressed, as `vite preview` serves them.",
    );
    expect(lines.slice(2, 4)).toEqual([
      "| Page | LCP | CLS | TBT | HTML | JavaScript | CSS | Fonts | Images | Audio | Other | Total |",
      "|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|",
    ]);
    const script = kib(limit(budgetsFor(urlAt("/")), "resource-summary:script:size"));
    expect(lines[4]).toMatch(/^\| \/ \| 2\.5 s of 2\.5 s \| 0\.1 of 0\.1 \| 200 ms of 200 ms \| /);
    expect(lines[4]).toContain(`| ${script} of ${script} |`);
    expect(lines[5]).toMatch(/^\| \/play \(a first visit\) \| /);
    expect(lines[5]).toContain("| 0.0 KiB of 0.0 KiB |");
    expect(lines.join("\n")).not.toContain("Over");
  });

  it("budgets: a measure over its budget is marked Over", () => {
    const play = urlAt("/play");
    const line = table([resultAt(play, { script: 77_000 })])[4];
    const budget = limit(budgetsFor(play), "resource-summary:script:size");
    expect(line).toContain(`| **Over:** ${kib(budget + 77_000)} of ${kib(budget)} |`);
    expect(line?.match(/Over/g)).toHaveLength(1);
  });

  // Review: the measures were rounded to the nearest, so a CLS of 0.104 printed as "Over: 0.1 of
  // 0.1". They are rounded up, so a measure just over its budget prints above it.
  it("budgets: a measure just over its budget prints above it", () => {
    const play = urlAt("/play");
    const result = resultAt(play, {
      "largest-contentful-paint": 0.4,
      "cumulative-layout-shift": 0.0004,
      "total-blocking-time": 0.4,
      script: 1,
      total: 1,
    });
    const line = table([result])[4];
    const script = limit(budgetsFor(play), "resource-summary:script:size");
    expect(line).toContain(
      "| **Over:** 2.51 s of 2.5 s | **Over:** 0.101 of 0.1 | **Over:** 201 ms of 200 ms |",
    );
    expect(line).toContain(`| **Over:** ${kib(script + 1)} of ${kib(script)} |`);
    expect(kib(script + 1)).not.toBe(kib(script));
  });

  it("budgets: the table is added to the run's summary when there is one", () => {
    const summary = `${mkdtempSync(`${tmpdir()}/summary-`)}/summary.md`;
    writeFileSync(summary, "Before\n");
    const { text } = report(lastRun([resultAt(urlAt("/team"))]), summary);
    expect(readFileSync(summary, "utf8")).toBe(`Before\n${text}`);
  });

  // Review: the table showed the run nearest the median load, not the values LHCI asserted: a
  // timing is the median of the runs, which the middle run need not have.
  it("budgets: the table shows each measure as LHCI asserts it, over all of a page's runs", () => {
    const play = urlAt("/play");
    const lcp = (change: number) => resultAt(play, { "largest-contentful-paint": change });
    const runs = [lcp(-300), resultAt(play, { script: 2048, total: 2048 }), lcp(-100)];
    const script = limit(budgetsFor(play), "resource-summary:script:size");
    const line = table(runs)[4];
    expect(line).toMatch(/^\| \/play \(a first visit\) \| 2\.4 s of 2\.5 s \| /);
    expect(line).toContain(`| **Over:** ${kib(script + 2048)} of ${kib(script)} |`);
    expect(table(runs)[5]).toBe("");
  });

  // Review: the team page's budgets were set before it stopped loading the rules' setup chunk, and
  // left it 130 KB of room, so 100 KB more JavaScript passed it.
  it("budgets: a JavaScript budget with 100 KB or more of room fails the script, naming the page", () => {
    const team = urlAt("/team");
    const at = report(lastRun([resultAt(team, { script: 1 - ROOM })]), "");
    expect(at.roomy).toEqual([]);
    const roomy = report(lastRun([resultAt(team, { script: -ROOM })]), "");
    expect(roomy.roomy).toHaveLength(1);
    expect(roomy.roomy[0]).toMatch(/^\*\*Too much room:\*\* the JavaScript budget of \/team, /);
    expect(roomy.text).toContain(roomy.roomy[0]);
  });

  it("budgets: with no run, the script says to run Lighthouse first", () => {
    expect(() => report(mkdtempSync(`${tmpdir()}/lighthouseci-`), "")).toThrow(
      "No Lighthouse run in web/.lighthouseci: run pnpm --filter @spirecrown/web lighthouse first.",
    );
  });
});
