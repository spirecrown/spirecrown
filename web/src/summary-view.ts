import { SIDES } from "@spirecrown/engine";
import type { Side, Summary, Totals } from "@spirecrown/engine";
import { count } from "@spirecrown/protocol/words";
import { html, svg } from "./dom";
import { figure, SIDE_NAMES, tenths } from "./names";

// The game summary in the result dialog: what each side did, from the engine's `tally`. Expected
// values come in hundredths and are shown with one decimal; nothing here is worked out afresh.

const OWN_DAMAGE = "Damage to own units";

/** The table's rows: each measure's label, and how it reads from a side's totals. */
const MEASURES: [string, (totals: Totals) => string][] = [
  ["Attacks made", (totals) => figure(totals.attacks)],
  ["Damage dealt", (totals) => figure(totals.damageDealt)],
  ["Expected damage", (totals) => tenths(totals.expectedDamage)],
  ["Damage taken", (totals) => figure(totals.damageTaken)],
  [OWN_DAMAGE, (totals) => figure(totals.ownDamage)],
  ["Units lost", (totals) => figure(totals.unitsLost)],
  ["Blocks made", (totals) => figure(totals.blocks)],
  ["Expected blocks", (totals) => tenths(totals.expectedBlocks)],
];

const DEFINITION =
  "Expected is what the chances were worth on average: each attack's damage times its chance to hit, and each chance to block, added up.";

const NO_ATTACK = "Neither side attacked, so there is nothing to sum up.";

const CHART_NAME =
  "Chart of each side's damage dealt and blocks made against what was expected; the numbers are in the table above.";

const CAPTION =
  "Each bar is what a side did, and the line across it is what its chances were worth. A bar that ends past its line means the dice favored that side.";

/**
 * The chart's geometry, in the units of its viewBox. Each bar's label goes under it rather than
 * beside it, so the chart is narrow enough that its text is not shrunk on a small screen.
 */
const CHART = {
  width: 200,
  title: 20,
  /** A side's row: the band its bar is drawn in, then the bar's label. */
  row: 40,
  band: 24,
  gap: 8,
  barStart: 56,
  barLength: 140,
  bar: 8,
  /** How far the expected line stops short of its band's top and bottom. */
  inset: 2,
};

/** A side's bar: what it did and what was expected, both in hundredths. */
export interface ChartRow {
  side: Side;
  value: number;
  expected: number;
  label: string;
}

export interface ChartPanel {
  title: string;
  rows: ChartRow[];
}

/** The table's rows, as label, North, and South; own damage only when a side has some. */
export function summaryRows(summary: Summary): [string, string, string][] {
  const ownDamage = SIDES.some((side) => summary[side].ownDamage > 0);
  return MEASURES.filter(([label]) => ownDamage || label !== OWN_DAMAGE).map(([label, read]) => [
    label,
    read(summary.north),
    read(summary.south),
  ]);
}

/**
 * "North dealt 19 damage, more than the 16.1 expected from its chances to hit.": a whole number
 * against an expected value in hundredths, compared as both are shown.
 */
function compared(head: string, done: number, expected: number, less: string, aim: string): string {
  const shown = tenths(expected);
  const from = `expected from its chances to ${aim}.`;
  const worth = Number(shown);
  if (done === worth) return `${head}, as ${from}`;
  return `${head}, ${done > worth ? "more" : less} than the ${shown} ${from}`;
}

/** For each side, North first, what its damage and its blocks made of its chances. */
export function luckLines(summary: Summary): string[] {
  return SIDES.flatMap((side) => {
    const { attacks, damageDealt, expectedDamage, blocks, expectedBlocks } = summary[side];
    const name = SIDE_NAMES[side];
    const dealt = `${name} dealt ${damageDealt} damage`;
    const blocked = `${name} blocked ${count(blocks, "attack")}`;
    return [
      attacks === 0
        ? `${name} made no attack.`
        : compared(dealt, damageDealt, expectedDamage, "less", "hit"),
      expectedBlocks === 0
        ? `${name} never had a chance to block an attack.`
        : compared(blocked, blocks, expectedBlocks, "fewer", "block"),
    ];
  });
}

/** The chart's panels: each one's title, the count it draws, and what that was expected to be. */
const PANELS: [string, keyof Totals, keyof Totals][] = [
  ["Damage dealt", "damageDealt", "expectedDamage"],
  ["Blocks made", "blocks", "expectedBlocks"],
];

/** The chart's panels that have something to draw: damage dealt, then blocks made. */
export function chartPanels(summary: Summary): ChartPanel[] {
  const panels = PANELS.map(([title, done, worth]) => ({
    title,
    rows: SIDES.map((side) => {
      const [value, expected] = [summary[side][done], summary[side][worth]];
      return {
        side,
        value: 100 * value,
        expected,
        label: `${figure(value)} (${tenths(expected)} expected)`,
      };
    }),
  }));
  return panels.filter(({ rows }) => rows.some(({ value, expected }) => value > 0 || expected > 0));
}

/**
 * One panel at `top`: its title, then for each side its name, its expected line and, over it, its
 * bar, and the bar's label under them.
 */
function drawPanel(doc: Document, { title, rows }: ChartPanel, top: number): SVGElement[] {
  const most = Math.max(...rows.flatMap(({ value, expected }) => [value, expected]));
  const along = (hundredths: number) => (CHART.barLength * hundredths) / most;
  const marks: SVGElement[] = [
    svg(
      doc,
      "text",
      { class: "panel-title", x: 0, y: top + CHART.title / 2, "dominant-baseline": "middle" },
      title,
    ),
  ];
  for (const [index, { side, value, expected, label }] of rows.entries()) {
    const row = top + CHART.title + index * CHART.row;
    const middle = row + CHART.band / 2;
    const at = CHART.barStart + along(expected);
    const text = (x: number, y: number, words: string) =>
      svg(doc, "text", { x, y, "dominant-baseline": "middle" }, words);
    marks.push(
      text(0, middle, SIDE_NAMES[side]),
      svg(doc, "line", {
        class: "expected",
        x1: at,
        x2: at,
        y1: row + CHART.inset,
        y2: row + CHART.band - CHART.inset,
      }),
    );
    if (value > 0) {
      marks.push(
        svg(doc, "rect", {
          class: "bar",
          x: CHART.barStart,
          y: middle - CHART.bar / 2,
          width: along(value),
          height: CHART.bar,
        }),
      );
    }
    marks.push(text(CHART.barStart, row + (CHART.band + CHART.row) / 2, label));
  }
  return marks;
}

/** The bullet chart, one panel per measure, with its caption; null when no panel has anything. */
function drawChart(doc: Document, summary: Summary): HTMLElement | null {
  const panels = chartPanels(summary);
  if (panels.length === 0) return null;
  const tall = CHART.title + 2 * CHART.row;
  const height = panels.length * tall + (panels.length - 1) * CHART.gap;
  const chart = svg(
    doc,
    "svg",
    { viewBox: `0 0 ${CHART.width} ${height}`, role: "img", "aria-label": CHART_NAME },
    ...panels.flatMap((panel, index) => drawPanel(doc, panel, index * (tall + CHART.gap))),
  );
  return html(
    doc,
    "figure",
    { class: "summary-chart" },
    chart,
    html(doc, "figcaption", {}, CAPTION),
  );
}

function drawTable(doc: Document, summary: Summary): HTMLTableElement {
  const head = html(
    doc,
    "tr",
    {},
    html(doc, "th", { scope: "col" }, html(doc, "span", { class: "visually-hidden" }, "Measure")),
    ...SIDES.map((side) => html(doc, "th", { scope: "col" }, SIDE_NAMES[side])),
  );
  const rows = summaryRows(summary).map(([label, ...cells]) =>
    html(
      doc,
      "tr",
      {},
      html(doc, "th", { scope: "row" }, label),
      ...cells.map((cell) => html(doc, "td", {}, cell)),
    ),
  );
  return html(
    doc,
    "table",
    {},
    html(doc, "caption", {}, "Totals for each side"),
    html(doc, "thead", {}, head),
    html(doc, "tbody", {}, ...rows),
  );
}

/** What the summary's body holds: the table, the definition, the sentences, and the chart. */
function parts(doc: Document, summary: Summary): HTMLElement[] {
  if (SIDES.every((side) => summary[side].attacks === 0)) return [html(doc, "p", {}, NO_ATTACK)];
  const lines = luckLines(summary).map((line) => html(doc, "li", {}, line));
  const chart = drawChart(doc, summary);
  return [
    drawTable(doc, summary),
    html(doc, "p", {}, DEFINITION),
    html(doc, "ul", { class: "luck" }, ...lines),
    ...(chart ? [chart] : []),
  ];
}

/**
 * The game summary's section. `show` fills it with a game's summary, or hides it for null, when
 * the match has no summary of the whole game.
 */
export function createSummary(doc: Document): {
  element: HTMLElement;
  show(summary: Summary | null): void;
} {
  const body = html(doc, "div");
  const element = html(
    doc,
    "section",
    { class: "game-summary", "aria-labelledby": "summary-heading" },
    html(doc, "h3", { id: "summary-heading" }, "Game summary"),
    body,
  );
  return {
    element,
    show(summary) {
      element.hidden = summary === null;
      body.replaceChildren(...(summary ? parts(doc, summary) : []));
    },
  };
}
