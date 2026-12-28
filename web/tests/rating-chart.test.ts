// @vitest-environment jsdom
//
// The profile's chart of a rating by day, from the profiles plan's interface
// (web/src/rating-chart.ts): ratingChart(doc, name, points), a figure that holds a hand-drawn SVG,
// its summary in words, its key, and its numbers as a table. Each test names the test of the
// profiles plan it is.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { day, ratingText } from "@spirecrown/protocol";
import type { RatingPoint } from "@spirecrown/protocol";
import { ratingChart } from "../src/rating-chart";

/** The plot's edges in the SVG's own units: x from 56 to 392, y from 16 to 184. */
const PLOT = { left: 56, right: 392, top: 16, bottom: 184 };
const SOLID = "Solid line: a settled rating.";
const DASHED = "Dashed line: a provisional rating, shown with a question mark.";

/** A rating point at noon UTC on this day; the month counts from 1. */
function point(year: number, month: number, date: number, rating: number, provisional = false) {
  return { at: Date.UTC(year, month - 1, date, 12), rating, provisional } satisfies RatingPoint;
}

/** The plan's example: a provisional first day, then three settled ones. */
const EXAMPLE: RatingPoint[] = [
  point(2026, 12, 10, 1742, true),
  point(2026, 12, 20, 1420),
  point(2027, 2, 1, 1650),
  point(2027, 3, 3, 1612),
];

function chart(points: RatingPoint[]): HTMLElement {
  return ratingChart(document, "keltz", points);
}

function find<E extends Element = Element>(root: ParentNode, selector: string): E {
  const found = root.querySelector<E>(selector);
  if (!found) throw new Error(`the chart has no ${selector}`);
  return found;
}

function words(element: Element): string {
  return element.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function summaryOf(figure: HTMLElement): string {
  return words(find(figure, "#rating-chart-summary"));
}

/** The key's words, or null for a chart with no key. */
function keyOf(figure: HTMLElement): string | null {
  const key = figure.querySelector(".chart-key");
  return key && words(key);
}

function numberOf(element: Element, attribute: string): number {
  return Number(element.getAttribute(attribute));
}

/** The points a line's path passes through, in order. */
function through(path: Element): [number, number][] {
  const numbers = (path.getAttribute("d") ?? "").match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  return Array.from({ length: numbers.length / 2 }, (_v, index) => [
    numbers[2 * index] ?? NaN,
    numbers[2 * index + 1] ?? NaN,
  ]);
}

/** Each of the line's paths: whether it is a provisional stretch, and the points it draws. */
function lines(figure: HTMLElement) {
  return [...figure.querySelectorAll("svg path.line")].map((path) => ({
    provisional: path.classList.contains("provisional"),
    points: through(path),
  }));
}

/** The ratings the gridlines are labeled with, lowest first: the labels at x 48. */
function gridlines(figure: HTMLElement): number[] {
  return [...figure.querySelectorAll("svg text")]
    .filter((label) => numberOf(label, "x") === 48)
    .map((label) => Number(label.textContent))
    .sort((a, b) => a - b);
}

/** The dot on the last point, and the label beside it that reads these words. */
function lastOf(figure: HTMLElement, label: string) {
  const dots = [...figure.querySelectorAll("svg circle.last")];
  const labels = [...figure.querySelectorAll("svg text")].filter(
    (each) => each.textContent === label && numberOf(each, "x") !== 48,
  );
  const [dot] = dots;
  const [text] = labels;
  if (dots.length !== 1 || labels.length !== 1 || !dot || !text) {
    throw new Error(`expected one last dot and one label ${label}`);
  }
  return { dot, text };
}

describe("rating chart", () => {
  // Plan, test 32. The plan's example reads "Highest: 1650 on 1 February 2027" for these points,
  // which its own rule doesn't give: the first day's 1742? is the highest of the four. The test
  // holds the rule, the highest and the lowest of all the points, ties to the earliest day.
  it("rating chart: the summary names the first, last, highest, and lowest days", () => {
    const figure = chart(EXAMPLE);
    expect(figure.tagName).toBe("FIGURE");
    expect(summaryOf(figure)).toBe(
      "keltz's rating by day, from 1742? on 10 December 2026 to 1612 on 3 March 2027. Highest: 1742? on 10 December 2026. Lowest: 1420 on 20 December 2026.",
    );
    const svg = find(figure, "svg");
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-labelledby")).toBe("rating-chart-summary");
    expect(find(figure, "#rating-chart-summary").tagName).toBe("P");
    expect(words(find(figure, "figcaption"))).toBe(
      "Rating at the end of each day with a rated game. Higher is stronger.",
    );

    const tied = chart([
      point(2026, 12, 10, 1500),
      point(2026, 12, 11, 1600),
      point(2026, 12, 12, 1600),
      point(2026, 12, 13, 1500),
      point(2026, 12, 14, 1550),
    ]);
    expect(summaryOf(tied)).toBe(
      "keltz's rating by day, from 1500 on 10 December 2026 to 1550 on 14 December 2026. Highest: 1600 on 11 December 2026. Lowest: 1500 on 10 December 2026.",
    );
  });

  // Plan, test 33.
  it("rating chart: one point has a one-day summary and no key", () => {
    const figure = chart([point(2026, 12, 10, 1742, true)]);
    expect(summaryOf(figure)).toBe(
      "keltz's rating after one day of rated games: 1742? on 10 December 2026.",
    );
    expect(figure.querySelectorAll("svg circle")).toHaveLength(1);
    expect(keyOf(figure)).toBeNull();
  });

  // Plan, test 34. A segment is provisional when the point it ends at is, so the two kinds differ
  // by the line's style and never by a second color (WCAG 1.4.1).
  it("rating chart: provisional stretches are dashed and the key says so", () => {
    const mixed = chart([
      point(2026, 12, 10, 1742, true),
      point(2026, 12, 11, 1650, true),
      point(2026, 12, 12, 1600),
      point(2026, 12, 13, 1612),
    ]);
    const [dashed, solid, ...more] = lines(mixed);
    expect(more).toEqual([]);
    expect([dashed?.provisional, dashed?.points.length]).toEqual([true, 2]);
    expect([solid?.provisional, solid?.points.length]).toEqual([false, 3]);
    // The solid stretch begins where the dashed one ends, and the line runs left to right.
    expect(solid?.points[0]).toEqual(dashed?.points[1]);
    const across = [...(dashed?.points ?? []), ...(solid?.points.slice(1) ?? [])].map(([x]) => x);
    expect(across).toEqual([...across].sort((a, b) => a - b));
    expect(new Set(across).size).toBe(4);
    expect(keyOf(mixed)).toBe(`${SOLID} ${DASHED}`);

    const settled = chart(EXAMPLE.slice(1));
    expect(lines(settled).map((line) => [line.provisional, line.points.length])).toEqual([
      [false, 3],
    ]);
    expect(keyOf(settled)).toBe(SOLID);

    // A player with three rated games: the line is all dashed.
    const fresh = chart([
      point(2026, 12, 10, 1742, true),
      point(2026, 12, 11, 1650, true),
      point(2026, 12, 12, 1700, true),
    ]);
    expect(lines(fresh).map((line) => [line.provisional, line.points.length])).toEqual([[true, 3]]);
    expect(keyOf(fresh)).toBe(DASHED);

    const css = readFileSync(`${import.meta.dirname}/../src/profile.css`, "utf8");
    expect(css).toMatch(/\.provisional[^{}]*\{[^}]*stroke-dasharray:\s*6 4/);
  });

  // Plan, test 35. The table is the chart's long description: the same points, as text.
  it("rating chart: the table has the same numbers, newest first", () => {
    const figure = chart(EXAMPLE);
    const details = find<HTMLDetailsElement>(figure, "details");
    expect(details.open).toBe(false);
    expect(words(find(details, "summary"))).toBe("Rating by day, as a table");
    const table = find(details, "table");
    expect(words(find(table, "caption"))).toBe(
      "Rating at the end of each day with a rated game, newest first",
    );
    const headers = [...table.querySelectorAll('th[scope="col"]')].map(words);
    expect(headers).toEqual(["Day", "Rating"]);

    const rows = [...table.querySelectorAll("tr")]
      .filter((row) => row.querySelector("td"))
      .map((row) => [...row.children].map(words));
    expect(rows).toEqual([...EXAMPLE].reverse().map((each) => [day(each.at), ratingText(each)]));
    expect(rows[0]).toEqual(["3 March 2027", "1612"]);
    expect(rows.at(-1)).toEqual(["10 December 2026", "1742?"]);
  });

  // Plan, test 36. The step is the first of 25, 50, 100, 200, and 500 that gives at most five
  // gridlines; one rating has the gridlines 50 either side of it.
  it("rating chart: gridlines at a round step, at most five", () => {
    expect(gridlines(chart(EXAMPLE))).toEqual([1400, 1500, 1600, 1700, 1800]);
    expect(gridlines(chart([point(2026, 12, 10, 1500), point(2026, 12, 11, 1530)]))).toEqual([
      1500, 1525, 1550,
    ]);
    expect(gridlines(chart([point(2026, 12, 10, 1500)]))).toEqual([1450, 1500, 1550]);
  });

  // Plan, test 37. The last point of the example is at the plot's right edge, where a label
  // drawn to the right of its dot would leave the plot. One point sits in the middle.
  it("rating chart: the last point is labeled and drawn inside the plot", () => {
    const within = (value: number, low: number, high: number) => {
      expect(value).toBeGreaterThanOrEqual(low);
      expect(value).toBeLessThanOrEqual(high);
    };
    const charts: [RatingPoint[], string][] = [
      [EXAMPLE, "1612"],
      [EXAMPLE.slice(0, 3), "1650"],
      [[point(2026, 12, 10, 1742, true), point(2026, 12, 11, 1790, true)], "1790?"],
    ];
    for (const [points, label] of charts) {
      const { dot, text } = lastOf(chart(points), label);
      within(numberOf(dot, "cx"), PLOT.left, PLOT.right);
      within(numberOf(dot, "cy"), PLOT.top, PLOT.bottom);
      within(numberOf(text, "x"), PLOT.left, PLOT.right);
    }
    const alone = lastOf(chart([point(2026, 12, 10, 1742, true)]), "1742?");
    expect(numberOf(alone.dot, "cx")).toBe((PLOT.left + PLOT.right) / 2);
    within(numberOf(alone.text, "x"), PLOT.left, PLOT.right);
  });

  // The label sits on the side of the dot away from the line coming into it, so the last stretch
  // never runs through it: above after a rise or a level day, below after a fall, unless that
  // leaves the plot. An earlier stretch may still cross it, so it has a rim of the page's color.
  it("rating chart: the last label is away from the line coming into the last point", () => {
    const sideOf = (points: RatingPoint[]) => {
      const last = points.at(-1);
      if (!last) throw new Error("no points");
      const { dot, text } = lastOf(chart(points), ratingText(last));
      return numberOf(text, "y") < numberOf(dot, "cy") ? "above" : "below";
    };
    const days = (...ratings: number[]) =>
      ratings.map((rating, index) => point(2026, 12, 10 + index, rating));
    // A fall from 1700 to 1650 under gridlines up to 1700: there is room below.
    expect(sideOf(days(1600, 1700, 1650))).toBe("below");
    expect(sideOf(days(1600, 1650, 1680))).toBe("above");
    expect(sideOf(days(1650, 1650))).toBe("above");
    // A fall to the bottom gridline leaves no room below.
    expect(sideOf(days(1700, 1600))).toBe("above");
    // A rise to the top gridline leaves no room above.
    expect(sideOf(days(1600, 1700))).toBe("below");

    const css = readFileSync(`${import.meta.dirname}/../src/profile.css`, "utf8");
    expect(css).toMatch(/\.last-label\s*\{[^}]*paint-order:\s*stroke;[^}]*stroke:\s*var\(--bg\)/);
    expect(css).toMatch(
      /@media \(forced-colors: active\)[\s\S]*\.last-label\s*\{\s*stroke:\s*Canvas;/,
    );
  });
});
