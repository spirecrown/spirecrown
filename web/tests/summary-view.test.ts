// @vitest-environment jsdom
//
// The game summary under the result dialog's buttons, from the game-summary plan's interface
// (web/src/summary-view.ts):
//   createSummary(doc: Document): { element: HTMLElement; show(summary: Summary | null): void }
//   summaryRows(summary): [string, string, string][], the label, North, and South of each row
//   luckLines(summary): string[], North's damage and blocks lines, then South's
//   chartPanels(summary), the panels drawn: { title, rows: { side, value, expected, label }[] }[]
// The summaries are literals: HAND is the hand-checked game's
// (crates/spirecrown-engine/tests/data/summary-game.json), and the others are built from it.
// Where the plan leaves the markup open, the tests read it as a reader would: the table by its
// rows and cells, the chart's name by whichever of aria-label, aria-labelledby, or a title gives
// it, and each chart row by its expected line and the bar drawn after it.
import type { Side, Summary, Totals } from "@spirecrown/engine";
import { describe, expect, it } from "vitest";
import { chartPanels, createSummary, luckLines, summaryRows } from "../src/summary-view";
import { shownText } from "./dom-helpers";

const HAND: Summary = {
  north: {
    attacks: 4,
    damageDealt: 19,
    expectedDamage: 1609,
    damageTaken: 11,
    ownDamage: 0,
    unitsLost: 0,
    blocks: 0,
    expectedBlocks: 0,
  },
  south: {
    attacks: 1,
    damageDealt: 11,
    expectedDamage: 1100,
    damageTaken: 19,
    ownDamage: 11,
    unitsLost: 1,
    blocks: 2,
    expectedBlocks: 263,
  },
};

/** A side that did nothing the summary counts. */
const NOTHING: Totals = {
  attacks: 0,
  damageDealt: 0,
  expectedDamage: 0,
  damageTaken: 0,
  ownDamage: 0,
  unitsLost: 0,
  blocks: 0,
  expectedBlocks: 0,
};

/** The table of "When it works", row by row. */
const TABLE: [string, string, string][] = [
  ["Attacks made", "4", "1"],
  ["Damage dealt", "19", "11"],
  ["Expected damage", "16.1", "11.0"],
  ["Damage taken", "11", "19"],
  ["Damage to own units", "0", "11"],
  ["Units lost", "0", "1"],
  ["Blocks made", "0", "2"],
  ["Expected blocks", "0.0", "2.6"],
];

const DEFINITION =
  "Expected is what the chances were worth on average: each attack's damage times its chance to hit, and each chance to block, added up.";

/** The four sentences of "When it works". */
const LINES = [
  "North dealt 19 damage, more than the 16.1 expected from its chances to hit.",
  "North never had a chance to block an attack.",
  "South dealt 11 damage, as expected from its chances to hit.",
  "South blocked 2 attacks, fewer than the 2.6 expected from its chances to block.",
];

const NO_ATTACK = "Neither side attacked, so there is nothing to sum up.";

const CHART_NAME =
  "Chart of each side's damage dealt and blocks made against what was expected; the numbers are in the table above.";

const CAPTION =
  "Each bar is what a side did, and the line across it is what its chances were worth. A bar that ends past its line means the dice favored that side.";

/** A summary with these fields of each side changed. */
function changed(changes: Partial<Record<Side, Partial<Totals>>>, from: Summary = HAND): Summary {
  return {
    north: { ...from.north, ...changes.north },
    south: { ...from.south, ...changes.south },
  };
}

/** HAND with no block and no chance of one, so that only the damage panel is drawn. */
const NO_BLOCKS = changed({ south: { blocks: 0, expectedBlocks: 0 } });

/** The summary's section, in the page and showing this summary. */
function shown(summary: Summary | null): HTMLElement {
  const view = createSummary(document);
  document.body.replaceChildren(view.element);
  view.show(summary);
  return view.element;
}

/** The one element under `root` that the selector finds, which must be there. */
function only<E extends Element = Element>(root: Element, selector: string): E {
  const found = root.querySelectorAll<E>(selector);
  if (found.length !== 1) throw new Error(`${found.length} of ${selector}, not 1`);
  return found[0] as E;
}

/** Whether `later` comes after `earlier` in the document. */
function follows(later: Element, earlier: Element): boolean {
  return Boolean(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);
}

/** The table's rows below its header row, each as the words of its cells. */
function bodyRows(section: Element): string[][] {
  const [, ...rows] = only<HTMLTableElement>(section, "table").rows;
  return rows.map((row) => [...row.cells].map((cell) => shownText(cell)));
}

/** An element's accessible name, from its aria-label, what aria-labelledby names, or its title. */
function nameOf(element: Element): string {
  const label = element.getAttribute("aria-label");
  if (label !== null) return label;
  const by = element.getAttribute("aria-labelledby");
  const named = by ? document.getElementById(by) : element.querySelector("title");
  return named?.textContent ?? "";
}

function number(element: Element, attribute: string): number {
  const value = element.getAttribute(attribute);
  if (value === null) throw new Error(`a ${element.tagName} has no ${attribute}`);
  return Number(value);
}

/**
 * The chart's rows, top to bottom: each expected line with the bar drawn after it. A row whose
 * value is 0 may have no bar. A bar with no line before it is not a row's, and throws.
 */
function chartRows(section: Element): { line: Element; bar: Element | undefined }[] {
  const rows: { line: Element; bar: Element | undefined }[] = [];
  for (const mark of section.querySelectorAll("figure svg :is(line.expected, rect.bar)")) {
    const row = rows.at(-1);
    if (mark.matches("line.expected")) rows.push({ line: mark, bar: undefined });
    else if (row && !row.bar) row.bar = mark;
    else throw new Error("a bar is drawn with no expected line before it");
  }
  return rows;
}

/** The width a value is drawn at, on a panel whose largest value is `most`. */
function scaled(value: number, most: number): number {
  return (140 * value) / most;
}

describe("summary-view: the table", () => {
  // Game-summary plan, test 20: "`show(HAND)`: the caption is "Totals for each side"; the column
  // headers are "North" and "South" with `scope="col"`; the eight rows' `th scope="row"` and cells
  // read exactly the table in "When it works"." The texts: "the first header cell is empty to the
  // eye and reads "Measure" to a screen reader (visually hidden)."
  it("summary-view: the table has a row for each measure and a column for each side", () => {
    const section = shown(HAND);
    expect(section.matches("section.game-summary")).toBe(true);
    const heading = document.getElementById(section.getAttribute("aria-labelledby") ?? "");
    expect(heading?.tagName).toBe("H3");
    expect(heading?.textContent).toBe("Game summary");

    const table = only<HTMLTableElement>(section, "table");
    expect(table.caption?.textContent).toBe("Totals for each side");
    const [head, ...rows] = table.rows;
    const [corner, ...sides] = head?.cells ?? [];
    expect(corner?.tagName).toBe("TH");
    expect(corner?.textContent).toBe("Measure");
    expect(corner?.querySelector(".visually-hidden")?.textContent).toBe("Measure");
    expect(
      sides.map((cell) => [cell.tagName, cell.getAttribute("scope"), cell.textContent]),
    ).toEqual([
      ["TH", "col", "North"],
      ["TH", "col", "South"],
    ]);

    expect(rows).toHaveLength(8);
    for (const row of rows) {
      const [label, ...values] = row.cells;
      expect([label?.tagName, label?.getAttribute("scope")]).toEqual(["TH", "row"]);
      expect(values.map((cell) => cell.tagName)).toEqual(["TD", "TD"]);
    }
    expect(bodyRows(section)).toEqual(TABLE);
    expect(summaryRows(HAND)).toEqual(TABLE);
  });

  // Game-summary plan, test 21: "with both `ownDamage` 0, there are seven rows and none reads
  // "Damage to own units"."
  it("summary-view: the own-damage row shows only when a side hurt its own units", () => {
    const unhurt = changed({ south: { ownDamage: 0 } });
    const rest = TABLE.filter(([label]) => label !== "Damage to own units");
    expect(rest).toHaveLength(7);
    expect(bodyRows(shown(unhurt))).toEqual(rest);
    expect(summaryRows(unhurt)).toEqual(rest);
  });
});

describe("summary-view: the sentences", () => {
  // Game-summary plan, test 22: "`luckLines(HAND)` equals the four lines of "When it works", and
  // the definition paragraph precedes the list." Decision: "the table, a sentence defining
  // "expected", the four luck sentences".
  it("summary-view: the sentences compare what each side did with what was expected", () => {
    expect(luckLines(HAND)).toEqual(LINES);

    const section = shown(HAND);
    const list = only(section, "ul");
    expect([...list.children].map((item) => [item.tagName, shownText(item)])).toEqual(
      LINES.map((line) => ["LI", line]),
    );
    const definition = [...section.querySelectorAll("p")].find(
      (each) => shownText(each) === DEFINITION,
    );
    if (!definition) throw new Error("no paragraph defines expected");
    expect(follows(definition, only(section, "table"))).toBe(true);
    expect(follows(list, definition)).toBe(true);
  });

  // Game-summary plan, test 23: "North `damageDealt` 3 against 1609 gives "North dealt 3 damage,
  // less than the 16.1 expected from its chances to hit."; South `blocks` 3 against 263 gives
  // "South blocked 3 attacks, more than the 2.6 expected from its chances to block."; `blocks` 1
  // against 100 gives "South blocked 1 attack, as expected from its chances to block.""
  it("summary-view: the sentences say less, fewer, and as expected, and use the singular", () => {
    const lines = luckLines(changed({ north: { damageDealt: 3 }, south: { blocks: 3 } }));
    expect(lines[0]).toBe(
      "North dealt 3 damage, less than the 16.1 expected from its chances to hit.",
    );
    expect(lines[3]).toBe(
      "South blocked 3 attacks, more than the 2.6 expected from its chances to block.",
    );
    expect(luckLines(HAND)[3]).toContain("blocked 2 attacks, fewer than the 2.6 expected");
    expect(luckLines(changed({ south: { blocks: 1, expectedBlocks: 100 } }))[3]).toBe(
      "South blocked 1 attack, as expected from its chances to block.",
    );
  });

  // Game-summary plan, test 24: "`damageDealt` 16 against 1604 gives "…dealt 16 damage, as
  // expected…", and against 1594 also." The texts: "The comparison is of the values as shown (the
  // whole number against the expected value rounded to one decimal)". 1594 is 15.94, which shows
  // as 15.9, so by that rule 16 is more than it; 1596 is the value below 16 that shows as 16.0.
  it("summary-view: values that round to what was expected read as expected", () => {
    const dealt = (expectedDamage: number) =>
      luckLines(changed({ north: { damageDealt: 16, expectedDamage } }))[0];
    for (const expected of [1604, 1596, 1595]) {
      expect(dealt(expected), `${expected}`).toBe(
        "North dealt 16 damage, as expected from its chances to hit.",
      );
    }
    expect(dealt(1594)).toBe(
      "North dealt 16 damage, more than the 15.9 expected from its chances to hit.",
    );
    expect(dealt(1605)).toBe(
      "North dealt 16 damage, less than the 16.1 expected from its chances to hit.",
    );
  });

  // Game-summary plan, test 25: "North `attacks` 0 gives "North made no attack." in place of its
  // damage line; HAND's North gives "North never had a chance to block an attack.""
  it("summary-view: a side that made no attack, and one that never had a chance to block", () => {
    const idle = changed({ north: { attacks: 0, damageDealt: 0, expectedDamage: 0 } });
    expect(luckLines(idle)).toEqual(["North made no attack.", ...LINES.slice(1)]);
    expect(luckLines(HAND)[1]).toBe("North never had a chance to block an attack.");
  });
});

describe("summary-view: nothing to show", () => {
  // Game-summary plan, test 26: "every field 0: the body is the one sentence "Neither side
  // attacked, so there is nothing to sum up.", with no table and no figure."
  it("summary-view: a game with no attack says so and shows nothing else", () => {
    const section = shown({ north: NOTHING, south: NOTHING });
    expect(section.hidden).toBe(false);
    expect(shownText(section)).toBe(`Game summary ${NO_ATTACK}`);
    expect([...section.querySelectorAll("p")].map((each) => shownText(each))).toEqual([NO_ATTACK]);
    expect(section.querySelector("table, ul, figure, svg")).toBeNull();
  });

  // Game-summary plan, test 27: "the section has `hidden`, and `show(HAND)` afterward shows it
  // again."
  it("summary-view: show(null) hides the summary", () => {
    const view = createSummary(document);
    document.body.replaceChildren(view.element);
    view.show(HAND);
    expect(view.element.hidden).toBe(false);
    view.show(null);
    expect(view.element.hidden).toBe(true);
    expect(shownText(document.body)).toBe("");

    view.show(HAND);
    expect(view.element.hidden).toBe(false);
    expect(bodyRows(view.element)).toEqual(TABLE);
    // Shown again, it is filled again, not added to.
    view.show(NO_BLOCKS);
    expect(view.element.querySelectorAll("table, ul, figure")).toHaveLength(3);
  });
});

describe("summary-view: the chart", () => {
  // Game-summary plan, test 28: "the `svg` has `role="img"` and the name in "When it works"; the
  // `figcaption` reads the caption exactly; the figure follows the list."
  it("summary-view: the chart is an image named by its purpose, with a caption that says how to read it", () => {
    const section = shown(HAND);
    const figure = only(section, "figure");
    const chart = only(figure, "svg");
    expect(chart.getAttribute("role")).toBe("img");
    expect(nameOf(chart)).toBe(CHART_NAME);
    expect(shownText(only(figure, "figcaption"))).toBe(CAPTION);
    expect(follows(figure, only(section, "ul"))).toBe(true);
  });

  // Game-summary plan, test 29: "the four bar labels read "19 (16.1 expected)", "11 (11.0
  // expected)", "0 (0.0 expected)", "2 (2.6 expected)" under the titles "Damage dealt" and "Blocks
  // made"." The texts: "row labels "North" and "South"".
  it("summary-view: each bar is labeled with its value and what was expected", () => {
    const texts = [...shown(HAND).querySelectorAll("figure svg text")].map((each) =>
      shownText(each),
    );
    const sides = ["North", "South"];
    expect(texts.filter((words) => !sides.includes(words))).toEqual([
      "Damage dealt",
      "19 (16.1 expected)",
      "11 (11.0 expected)",
      "Blocks made",
      "0 (0.0 expected)",
      "2 (2.6 expected)",
    ]);
    expect(texts.filter((words) => sides.includes(words))).toEqual([...sides, ...sides]);

    expect(chartPanels(HAND)).toMatchObject([
      {
        title: "Damage dealt",
        rows: [
          { value: 1900, expected: 1609, label: "19 (16.1 expected)" },
          { value: 1100, expected: 1100, label: "11 (11.0 expected)" },
        ],
      },
      {
        title: "Blocks made",
        rows: [
          { value: 0, expected: 0, label: "0 (0.0 expected)" },
          { value: 200, expected: 263, label: "2 (2.6 expected)" },
        ],
      },
    ]);
  });

  // Game-summary plan, test 30: "with both sides' `blocks` and `expectedBlocks` 0, `chartPanels`
  // has one panel and the svg's `viewBox` is `0 0 340 68`; with damage also all 0 (but attacks
  // made), there is no `figure`." The review put each bar's label under its bar, so the viewBox is
  // 200 wide and each side's row 40 high: a panel is 100.
  it("summary-view: a panel with nothing in it is left out, and with both left out there is no chart", () => {
    expect(chartPanels(NO_BLOCKS).map(({ title }) => title)).toEqual(["Damage dealt"]);
    const section = shown(NO_BLOCKS);
    expect(only(section, "figure svg").getAttribute("viewBox")).toBe("0 0 200 100");
    expect(chartRows(section)).toHaveLength(2);

    const still = { damageDealt: 0, expectedDamage: 0 };
    const nothing = changed({ north: still, south: still }, NO_BLOCKS);
    expect(chartPanels(nothing)).toEqual([]);
    const bare = shown(nothing);
    expect(bare.querySelector("figure, svg")).toBeNull();
    expect(bodyRows(bare)).toHaveLength(8);
    expect(bare.querySelectorAll("li")).toHaveLength(4);
  });

  // Game-summary plan, test 31: "for HAND, North's damage bar has `x` 56 and `width` 140, its
  // line's `x1` ≈ 174.6 (`toBeCloseTo`, 1 decimal), South's bar `width` ≈ 81.1; the blocks panel's
  // largest value is 263, so South's bar `width` ≈ 106.5 and its line at 196." The geometry:
  // "`viewBox="0 0 340 {h}"`, each panel 68 high [...], 8 between panels", which the review made
  // 200 wide and 100 high, with the labels under the bars.
  it("summary-view: bars and lines are drawn to one scale per panel, from zero", () => {
    const section = shown(HAND);
    expect(only(section, "figure svg").getAttribute("viewBox")).toBe("0 0 200 208");
    const rows = chartRows(section);
    expect(rows).toHaveLength(4);
    const [northDamage, southDamage, northBlocks, southBlocks] = rows;
    const drawn = (row: (typeof rows)[number] | undefined, value: number, expected: number) => {
      if (!row) throw new Error("the chart has a row too few");
      const { line, bar } = row;
      expect(number(line, "x1")).toBeCloseTo(56 + expected, 1);
      expect(number(line, "x2")).toBe(number(line, "x1"));
      if (bar) {
        expect(number(bar, "x")).toBe(56);
        expect(number(bar, "width")).toBeCloseTo(value, 1);
      } else {
        expect(value).toBe(0);
      }
    };
    // 174.6 and 81.1 in the plan, to one decimal.
    drawn(northDamage, 140, scaled(1609, 1900));
    drawn(southDamage, scaled(1100, 1900), scaled(1100, 1900));
    // No bar, and its line at zero.
    drawn(northBlocks, 0, 0);
    // 106.5 in the plan, with its line at 196.
    drawn(southBlocks, scaled(200, 263), 140);
  });

  // The review's fix for text too small to read on a 320-pixel screen: each bar's label is drawn
  // under its bar, from where the bar starts, so the viewBox needs only the bars' width, and the
  // side's name stays beside the bar.
  it("summary-view: each bar's label is under its bar, and its side's name beside it", () => {
    const section = shown(HAND);
    const texts = [...section.querySelectorAll("figure svg text")];
    const at = (words: string) => {
      const found = texts.find((each) => shownText(each) === words);
      if (!found) throw new Error(`no text reads ${words}`);
      return { x: number(found, "x"), y: number(found, "y") };
    };
    const [north] = chartRows(section);
    const bar = north?.bar;
    if (!bar) throw new Error("North's damage has no bar");
    const middle = number(bar, "y") + number(bar, "height") / 2;
    expect(at("North")).toEqual({ x: 0, y: middle });
    expect(at("19 (16.1 expected)")).toEqual({ x: 56, y: middle + 20 });
    expect(number(bar, "x") + number(bar, "width")).toBeLessThanOrEqual(200);
  });

  // Game-summary plan, test 32: "each row's `line.expected` comes before its `rect.bar` in
  // document order, with `y1` 2 above and `y2` 2 below the row's 24 (relative to the row), and the
  // bar 8 high." The geometry: "the bars [...] are 8 high, centered in their row; [...] the
  // expected line runs from 2 to 22 in its row". So the line starts 6 above its bar and ends 6
  // below it.
  it("summary-view: the expected line is drawn behind its bar and runs past it above and below", () => {
    const rows = chartRows(shown(HAND));
    const barred = rows.filter((row) => row.bar);
    expect(barred.length).toBeGreaterThanOrEqual(3);
    for (const { line, bar } of barred) {
      if (!bar) throw new Error("the row has no bar");
      expect(follows(bar, line)).toBe(true);
      expect(number(bar, "height")).toBe(8);
      expect(number(line, "y1")).toBe(number(bar, "y") - 6);
      expect(number(line, "y2")).toBe(number(bar, "y") + 14);
    }
  });
});
