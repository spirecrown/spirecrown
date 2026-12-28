// A profile's chart of the rating by day, drawn by hand as the board is: one line in one color on
// a time axis, settled stretches solid and provisional ones dashed, the last point a labeled dot.
// The figure holds the chart's summary in words, a key, and the same numbers as a table, after
// W3C WAI's tutorial for complex images.
import { lazily } from "@spirecrown/protocol/lazily";
import type { RatingPoint } from "@spirecrown/protocol/profiles";
import { ratingText } from "@spirecrown/protocol/ratings";
import { gameDay } from "@spirecrown/protocol/words";
import { html, svg } from "./dom";

const WIDTH = 400;
const HEIGHT = 220;
/** The plot's edges, inside the labels. */
const PLOT = { left: 56, right: 392, top: 16, bottom: 184 };
/** Where the gridlines' labels end, left of the plot. */
const LABEL_X = 48;
/** The steps the gridlines may take, the first that gives at most MAX_LINES of them. */
const STEPS = [25, 50, 100, 200, 500];
const MAX_LINES = 5;
/** The gridlines either side of a rating with no other: a step of 50. */
const ALONE = 50;

const SUMMARY_ID = "rating-chart-summary";
const SOLID = "Solid line: a settled rating.";
const DASHED = "Dashed line: a provisional rating, shown with a question mark.";

// In UTC, as a rating point's day is.
const shortDayFormat = lazily(
  () =>
    new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }),
);

/** The gridlines' ratings, lowest first. */
function gridlines(points: RatingPoint[]): number[] {
  const ratings = points.map((point) => point.rating);
  const [low, high] = [Math.min(...ratings), Math.max(...ratings)];
  if (low === high) return [low - ALONE, low, low + ALONE];
  const lines = (step: number) => {
    const from = Math.floor(low / step) * step;
    const to = Math.ceil(high / step) * step;
    return Array.from({ length: (to - from) / step + 1 }, (_v, index) => from + index * step);
  };
  const fits = STEPS.map(lines).find((each) => each.length <= MAX_LINES);
  return fits ?? lines(STEPS.at(-1) ?? ALONE);
}

/** A number for an attribute, to a tenth. */
function at(value: number): number {
  return Math.round(value * 10) / 10;
}

/** "keltz's rating by day, from … Highest: … Lowest: …", ties to the earliest day. */
function summaryText(name: string, points: RatingPoint[]): string {
  const said = (point: RatingPoint) => `${ratingText(point)} on ${gameDay(point.at)}`;
  const [first] = points;
  const last = points.at(-1);
  if (!first || !last) return "";
  if (points.length === 1) return `${name}'s rating after one day of rated games: ${said(first)}.`;
  const highest = points.reduce((best, point) => (point.rating > best.rating ? point : best));
  const lowest = points.reduce((best, point) => (point.rating < best.rating ? point : best));
  return `${name}'s rating by day, from ${said(first)} to ${said(last)}. Highest: ${said(highest)}. Lowest: ${said(lowest)}.`;
}

/** The SVG: gridlines, the first and last days, the line in runs of one kind, and the last dot. */
function drawing(doc: Document, points: RatingPoint[]): SVGSVGElement {
  const lines = gridlines(points);
  const [low = 0, high = 0] = [lines[0], lines.at(-1)];
  const [start = 0, end = 0] = [points[0]?.at, points.at(-1)?.at];
  const x = (time: number) =>
    end === start
      ? (PLOT.left + PLOT.right) / 2
      : at(PLOT.left + ((time - start) / (end - start)) * (PLOT.right - PLOT.left));
  const y = (rating: number) =>
    at(PLOT.bottom - ((rating - low) / (high - low)) * (PLOT.bottom - PLOT.top));
  const chart = svg(doc, "svg", {
    viewBox: `0 0 ${WIDTH} ${HEIGHT}`,
    width: "100%",
    role: "img",
    "aria-labelledby": SUMMARY_ID,
  });

  for (const rating of lines) {
    chart.append(
      svg(doc, "line", {
        class: "grid",
        x1: PLOT.left,
        x2: PLOT.right,
        y1: y(rating),
        y2: y(rating),
      }),
      svg(doc, "text", { x: LABEL_X, y: y(rating) + 5, "text-anchor": "end" }, String(rating)),
    );
  }
  const below = PLOT.bottom + 28;
  const first = shortDayFormat().format(start);
  if (end === start) {
    chart.append(svg(doc, "text", { x: x(start), y: below, "text-anchor": "middle" }, first));
  } else {
    chart.append(
      svg(doc, "text", { x: PLOT.left, y: below, "text-anchor": "start" }, first),
      svg(
        doc,
        "text",
        { x: PLOT.right, y: below, "text-anchor": "end" },
        shortDayFormat().format(end),
      ),
    );
  }

  // A segment is provisional when the point it ends at is; each run of one kind is one path.
  let run: RatingPoint[] = [];
  const draw = () => {
    const [from, ...to] = run;
    if (!from || to.length === 0) return;
    const d = run.map(
      (point, index) => `${index === 0 ? "M" : "L"}${x(point.at)} ${y(point.rating)}`,
    );
    const provisional = to[0]?.provisional ? " provisional" : "";
    chart.append(svg(doc, "path", { class: `line${provisional}`, d: d.join(" ") }));
  };
  for (const point of points) {
    const previous = run.at(-1);
    if (previous && run.length > 1 && previous.provisional !== point.provisional) {
      draw();
      run = [previous];
    }
    run.push(point);
  }
  draw();

  const last = points.at(-1);
  if (last) {
    const [cx, cy] = [x(last.at), y(last.rating)];
    const before = points.at(-2);
    // Beside the dot, on the side with room, and away from the line coming into it: above it, or
    // below where the line comes down, unless that leaves the plot.
    const right = cx <= (PLOT.left + PLOT.right) / 2;
    const fromAbove = before !== undefined && y(before.rating) < cy;
    const under = fromAbove ? cy + 22 <= PLOT.bottom : cy - 10 < PLOT.top + 12;
    chart.append(
      svg(doc, "circle", { class: "last", cx, cy, r: 5 }),
      svg(
        doc,
        "text",
        {
          class: "last-label",
          x: right ? cx + 10 : cx - 10,
          y: under ? cy + 22 : cy - 10,
          "text-anchor": right ? "start" : "end",
        },
        ratingText(last),
      ),
    );
  }
  return chart;
}

/** The numbers of the chart, newest first, under a disclosure. */
function table(doc: Document, points: RatingPoint[]): HTMLDetailsElement {
  const rows = [...points]
    .reverse()
    .map((point) =>
      html(
        doc,
        "tr",
        {},
        html(doc, "td", {}, gameDay(point.at)),
        html(doc, "td", {}, ratingText(point)),
      ),
    );
  return html(
    doc,
    "details",
    {},
    html(doc, "summary", {}, "Rating by day, as a table"),
    html(
      doc,
      "table",
      {},
      html(doc, "caption", {}, "Rating at the end of each day with a rated game, newest first"),
      html(
        doc,
        "thead",
        {},
        html(
          doc,
          "tr",
          {},
          html(doc, "th", { scope: "col" }, "Day"),
          html(doc, "th", { scope: "col" }, "Rating"),
        ),
      ),
      html(doc, "tbody", {}, ...rows),
    ),
  );
}

/**
 * The chart of `name`'s rating by day, as a figure: its caption, the drawing, named by its summary
 * in words, the key, and the table of the same numbers. With one point, no key.
 */
export function ratingChart(doc: Document, name: string, points: RatingPoint[]): HTMLElement {
  const kinds = new Set(points.slice(1).map((point) => point.provisional));
  const key = [...(kinds.has(false) ? [SOLID] : []), ...(kinds.has(true) ? [DASHED] : [])];
  return html(
    doc,
    "figure",
    { class: "chart" },
    html(
      doc,
      "figcaption",
      {},
      "Rating at the end of each day with a rated game. Higher is stronger.",
    ),
    drawing(doc, points),
    html(doc, "p", { id: SUMMARY_ID, class: "chart-summary" }, summaryText(name, points)),
    ...(key.length > 0 ? [html(doc, "p", { class: "chart-key" }, key.join(" "))] : []),
    table(doc, points),
  );
}
