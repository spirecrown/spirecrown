// Prints each page's Lighthouse measures against its budgets in web/lighthouserc.json, as a Markdown
// table, from the last run in .lighthouseci: each measure taken over the runs as LHCI asserts it,
// by LHCI's own code. In CI it also writes the table to the run's summary. It fails when a page's
// JavaScript budget has 100 KB or more of room, so that 100 KB more JavaScript fails every page.
//
//   pnpm --filter @spirecrown/web lighthouse && pnpm --filter @spirecrown/web budgets
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

export type Assertion = [
  string,
  { maxNumericValue?: number; minScore?: number; aggregationMethod?: string },
];
export type Assertions = Record<string, Assertion>;

interface AssertOptions {
  assertMatrix: {
    matchingUrlPattern: string;
    aggregationMethod?: string;
    assertions: Assertions;
  }[];
}

export interface LighthouseConfig {
  ci: {
    collect: { url: string[]; numberOfRuns: number };
    assert: AssertOptions;
  };
}

/** An entry of the manifest LHCI's filesystem upload writes, one per run. */
interface Run {
  jsonPath: string;
}

/** One assertion on one page, over all of the page's runs. */
interface AssertionResult {
  url: string;
  auditId: string;
  auditProperty?: string;
  actual: number;
  expected: number;
  passed: boolean;
}

/** LHCI's assertion code, the version @lhci/cli runs. */
export const { getAllAssertionResults } = createRequire(import.meta.url)(
  "@lhci/utils/src/assertions.js",
) as {
  getAllAssertionResults(
    options: AssertOptions & { includePassedAssertions?: boolean },
    lhrs: unknown[],
  ): AssertionResult[];
};

export const config = JSON.parse(
  readFileSync(new URL("../lighthouserc.json", import.meta.url), "utf8"),
) as LighthouseConfig;

const LAST_RUN = fileURLToPath(new URL("../.lighthouseci", import.meta.url));

/** Every assertion on the page at `url`: those of each matrix entry whose pattern matches it, as LHCI matches. */
export function budgetsFor(url: string): Assertions {
  return Object.assign(
    {},
    ...config.ci.assert.assertMatrix
      .filter(({ matchingUrlPattern }) => new RegExp(matchingUrlPattern).test(url))
      .map(({ assertions }) => assertions),
  ) as Assertions;
}

/** The limit an assertion sets on the measure `key` names, NaN if it sets none. */
export const limit = (budgets: Assertions, key: string) => budgets[key]?.[1].maxNumericValue ?? NaN;

/**
 * `value` rounded up to `digits` decimals, so that a measure over its budget never shows as equal
 * to it. Its float error is rounded off first, so that a measure at its budget stays there.
 */
const up = (value: number, digits: number) =>
  Math.ceil(Number((value * 10 ** digits).toFixed(9))) / 10 ** digits;

const seconds = (ms: number) => `${up(ms / 1000, 2)} s`;
const shift = (value: number) => String(up(value, 3));
const ms = (value: number) => `${up(value, 0)} ms`;
export const kib = (bytes: number) => `${up(bytes / 1024, 1).toFixed(1)} KiB`;

const COLUMNS: [string, string, (value: number) => string][] = [
  ["LCP", "largest-contentful-paint", seconds],
  ["CLS", "cumulative-layout-shift", shift],
  ["TBT", "total-blocking-time", ms],
  ["HTML", "resource-summary:document:size", kib],
  ["JavaScript", "resource-summary:script:size", kib],
  ["CSS", "resource-summary:stylesheet:size", kib],
  ["Fonts", "resource-summary:font:size", kib],
  ["Images", "resource-summary:image:size", kib],
  ["Audio", "resource-summary:media:size", kib],
  ["Other", "resource-summary:other:size", kib],
  ["Total", "resource-summary:total:size", kib],
];

/** Pages whose address says less than a name. */
const NAMES: Record<string, string> = {
  "/play": "/play (a first visit)",
  "/play?opponent=computer&level=beginner&side=south&start": "/play (Play now, a later visit)",
};

/** The most room a JavaScript budget may leave, so that this much more JavaScript fails the page. */
export const ROOM = 100_000;

/** A page's name in the table. */
function pageName(url: string): string {
  const { pathname, search } = new URL(url);
  return NAMES[pathname + search] ?? pathname + search;
}

/** The assertion key a result is for, as "resource-summary:script:size". */
const keyOf = ({ auditId, auditProperty }: AssertionResult) =>
  [auditId, ...(auditProperty?.split(".") ?? [])].join(":");

function row(url: string, results: AssertionResult[]): string {
  const cells = COLUMNS.map(([, key, format]) => {
    const result = results.find((each) => keyOf(each) === key);
    if (!result) return "No budget";
    const over = result.passed ? "" : "**Over:** ";
    return `${over}${format(result.actual)} of ${format(result.expected)}`;
  });
  return `| ${[pageName(url), ...cells].join(" | ")} |`;
}

/**
 * The table for the run in `folder`, also appended to `summary` if given, and a line for each page
 * whose JavaScript budget has too much room.
 */
export function report(
  folder = LAST_RUN,
  summary = process.env["GITHUB_STEP_SUMMARY"],
): { text: string; roomy: string[] } {
  const manifest = `${folder}/manifest.json`;
  if (!existsSync(manifest)) {
    throw new Error(
      "No Lighthouse run in web/.lighthouseci: run pnpm --filter @spirecrown/web lighthouse first.",
    );
  }
  const lhrs = (JSON.parse(readFileSync(manifest, "utf8")) as Run[]).map(
    ({ jsonPath }) =>
      JSON.parse(readFileSync(jsonPath, "utf8")) as { environment: { benchmarkIndex: number } },
  );
  const results = getAllAssertionResults(
    { ...config.ci.assert, includePassedAssertions: true },
    lhrs,
  );
  const urls = [...new Set(results.map(({ url }) => url))];
  const roomy = results
    .filter((each) => keyOf(each) === "resource-summary:script:size")
    .filter(({ actual, expected }) => expected - actual >= ROOM)
    .map(
      ({ url, actual, expected }) =>
        `**Too much room:** the JavaScript budget of ${pageName(url)}, ${kib(expected)}, is ${ROOM / 1000} KB or more over its measure, ${kib(actual)}, so ${ROOM / 1000} KB more JavaScript would pass. Lower it by the rule in lighthouserc.json.`,
    );
  const benchmark = Math.round(lhrs[0]?.environment.benchmarkIndex ?? 0).toLocaleString("en-US");
  const text = [
    `Performance budgets: Lighthouse on \`vite preview\`, mobile emulation, ${config.ci.collect.numberOfRuns} runs a page (benchmarkIndex ${benchmark}), each measure taken over the runs as it is asserted: the median of the timings, and the largest of the bytes. Bytes are uncompressed, as \`vite preview\` serves them.`,
    "",
    `| Page | ${COLUMNS.map(([name]) => name).join(" | ")} |`,
    `|---|${COLUMNS.map(() => "--:").join("|")}|`,
    ...urls.map((url) =>
      row(
        url,
        results.filter((each) => each.url === url),
      ),
    ),
    "",
    ...roomy.flatMap((line) => [line, ""]),
  ].join("\n");
  if (summary) appendFileSync(summary, text);
  return { text, roomy };
}

if (import.meta.main) {
  try {
    const { text, roomy } = report();
    console.log(text);
    if (roomy.length > 0) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
