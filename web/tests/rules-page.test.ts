// @vitest-environment jsdom
//
// The rules page, /rules, as the how-to-play plan gives it: its head, its parts and their
// rule numbers against docs/rules.md, Spirecrown's names, its diagram boxes, and the numbers it
// quotes against the engine.
import { apply, damage, hitChance } from "@spirecrown/engine";
import type { GameState, Side } from "@spirecrown/engine";
import { turnLimit } from "@spirecrown/protocol";
import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { position, unitAt } from "../src/diagram";
import type { Piece } from "../src/diagram";
import { parseTile } from "../src/notation";
import { DIAGRAMS, drawDiagram, drawDiagrams } from "../src/rules-diagrams";
import type { DiagramName } from "../src/rules-diagrams";
import { builtPage, read, showPage, stubResize, words } from "./dom-helpers";
import { expectSpirecrownNames } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
});

const doc = builtPage("rules.html");
const article = doc.querySelector("article.rules");

/** The rule numbers of sections 1 to 8 of the spec, in order. */
const SPEC = [...read("../docs/rules.md").matchAll(/^\*\*([1-8]\.\d+)\*\*/gm)].map(
  ([, number]) => number ?? "",
);

/** The South Vanguard of the blocking examples, facing north on f6. */
const TARGET: Piece = { side: "south", type: "knight", tile: "f6", facing: "N" };
/** It, and a North Vanguard beside it on g6, which strikes it from the side. */
const PAIR: Piece[] = [TARGET, { side: "north", type: "knight", tile: "g6" }];

describe("rules.html", () => {
  it("rules.html: the document has lang, the title How to play Spirecrown, a description, a viewport, color-scheme, and a canonical link", () => {
    expect(doc.documentElement.getAttribute("lang")).toBe("en");
    expect(doc.title).toBe("How to play Spirecrown");
    const meta = (name: string) =>
      doc.querySelector(`meta[name="${name}"]`)?.getAttribute("content");
    expect(meta("description")?.trim()).toBeTruthy();
    expect(meta("viewport")).toBeTruthy();
    expect(meta("color-scheme")).toBe("dark light");
    // Review: the link named /rules, which the Worker's assets answer with a redirect. With
    // no html_handling they use auto-trailing-slash, which serves the page at /rules.
    expect(read("../server/wrangler.jsonc")).not.toContain("html_handling");
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(
      "https://spirecrown.com/rules",
    );
    expect(doc.querySelector('meta[name="robots"]')).toBeNull();
  });

  // Its stylesheets are checked with the other game pages', in play-page.test.ts.
  it("rules.html: the page loads rules.ts alone", () => {
    const scripts = [...doc.querySelectorAll('script[type="module"]')];
    expect(scripts.map((script) => script.getAttribute("src"))).toEqual(["/src/rules.ts"]);
  });

  // The unit guide: every page's header names the pages in one order, leaving out itself.
  it("rules.html: the header links home, to Play, to Learn, to Teams, to My games, to Arenas, to Units, to the leaderboard, and to the account", () => {
    expect(doc.querySelector('header a[href="/"]')).not.toBeNull();
    const links = [...doc.querySelectorAll("header nav a")].map((link) => [
      words(link),
      link.getAttribute("href"),
    ]);
    expect(links).toEqual([
      ["Play", "/play"],
      ["Learn", "/learn"],
      ["Teams", "/team"],
      ["My games", "/games"],
      ["Arenas", "/play?arenas"],
      ["Tournaments", "/tournaments"],
      ["Units", "/units"],
      ["Leaderboard", "/leaderboard"],
      ["Sign in", "/account"],
    ]);
  });

  it("rules.html: there is one h1, How to play, and the rules are in article.rules", () => {
    const headings = doc.querySelectorAll("h1");
    expect(headings).toHaveLength(1);
    expect(words(headings[0])).toBe("How to play");
    expect(article).not.toBeNull();
    expect(article?.querySelectorAll("h2").length).toBeGreaterThan(10);
  });

  it("rules.html: every rule of sections 1 to 8 in docs/rules.md is cited by a part, and no number cited is missing from the spec", () => {
    expect(SPEC).toHaveLength(91);
    const cited = new Set<string>();
    for (const line of doc.querySelectorAll(".rule-numbers")) {
      for (const [, from = "", to] of words(line).matchAll(/(\d+\.\d+)(?: to (\d+\.\d+))?/g)) {
        expect(SPEC, from).toContain(from);
        if (to) {
          expect(SPEC, to).toContain(to);
          for (const rule of SPEC.slice(SPEC.indexOf(from), SPEC.indexOf(to) + 1)) {
            cited.add(rule);
          }
        } else {
          cited.add(from);
        }
      }
    }
    expect([...cited].sort()).toEqual([...SPEC].sort());

    const parts = [...(article?.querySelectorAll("h2, h3") ?? [])].filter(
      (heading) => heading.id !== "contents-heading",
    );
    for (const heading of parts) {
      expect(heading.nextElementSibling?.classList.contains("rule-numbers"), heading.id).toBe(true);
    }
  });

  it("rules.html: every part named in the plan has its heading id", () => {
    const ids = [
      ...["board", "facing", "team", "numbers", "turn", "start", "timer", "moving", "teleport"],
      ...["attacking", "attack-kinds", "blocking", "blocking-modifier", "damage", "recovery"],
      ...["status", "focus", "paralysis", "barrier", "poison", "bonuses", "game-end", "draws"],
      "surrender",
    ];
    for (const id of ids) {
      expect(doc.getElementById(id)?.tagName, id).toMatch(/^H[23]$/);
    }
  });

  it("rules.html: Contents links to every h2 of the article, in order", () => {
    const contents = doc.querySelector('nav[aria-labelledby="contents-heading"]');
    expect(words(doc.getElementById("contents-heading"))).toBe("Contents");
    const hrefs = [...(contents?.querySelectorAll("ol a") ?? [])].map((link) =>
      link.getAttribute("href"),
    );
    const parts = [...(article?.querySelectorAll("h2") ?? [])]
      .filter((heading) => heading.id !== "contents-heading")
      .map((heading) => `#${heading.id}`);
    expect(hrefs).toHaveLength(12);
    expect(hrefs).toEqual(parts);
  });

  it("rules.html: units go by Spirecrown's names, never the original's", () => {
    const labels = [...(article?.querySelectorAll("[aria-label]") ?? [])].map(
      (element) => element.getAttribute("aria-label") ?? "",
    );
    const text = [words(article), ...labels].join(" ");
    expectSpirecrownNames(text);
    expect(text).toMatch(/\bVanguard\b/);
    expect(read("rules.html").toLowerCase()).not.toContain("tactics arena");
  });

  it("rules.html: every diagram box names a diagram, is an image with a text alternative, and has a caption", () => {
    const boxes = [...doc.querySelectorAll("[data-diagram]")];
    const names = boxes.map((box) => box.getAttribute("data-diagram") ?? "");
    for (const box of boxes) {
      expect(box.getAttribute("role")).toBe("img");
      expect(box.getAttribute("aria-label")?.trim()).toBeTruthy();
      expect(Object.keys(DIAGRAMS)).toContain(box.getAttribute("data-diagram"));
      expect(words(box.closest("figure")?.querySelector("figcaption"))).toBeTruthy();
    }
    expect(names.sort()).toEqual(Object.keys(DIAGRAMS).sort());
  });

  // Review: at 320 pixels the board's tile names were drawn about 4 pixels tall.
  it("rules.html: on a narrow screen every diagram keeps at least its own size, in a box that scrolls sideways", () => {
    const narrow =
      [...read("src/play.css").matchAll(/@media \(max-width: 40rem\) \{([\s\S]*?)\n\}/g)]
        .map(([, block]) => block ?? "")
        .find((block) => block.includes(".diagram")) ?? "";
    const rem = (property: string) =>
      16 * Number(new RegExp(`\\s${property}: ([\\d.]+)rem;`).exec(narrow)?.[1]);
    const height = rem("height");
    const width = rem("min-width");
    expect(narrow).toContain("overflow-x: auto;");
    for (const name of Object.keys(DIAGRAMS) as DiagramName[]) {
      const [, , boxWidth = 0, boxHeight = 0] = (
        drawDiagram(document, name).getAttribute("viewBox") ?? ""
      )
        .split(" ")
        .map(Number);
      expect(Math.min(width / boxWidth, height / boxHeight), name).toBeGreaterThanOrEqual(1);
    }
  });

  // Review: every box was a tab stop, though on a wide screen it doesn't scroll (WCAG 2.4.3).
  it("rules.html: a diagram's box is a tab stop only while it scrolls sideways", async () => {
    const resize = stubResize();
    showPage("rules");
    await drawDiagrams(document);
    const stops = () => document.querySelectorAll('[data-diagram][tabindex="0"]').length;
    resize(320, 600);
    expect(stops()).toBe(7);
    resize(700, 600);
    expect(stops()).toBe(0);
    expect(document.querySelectorAll("[data-diagram][tabindex]")).toHaveLength(0);
    resize(320, 600);
    expect(stops()).toBe(7);
  });

  it("rules.html: without ResizeObserver, every drawn diagram's box keeps its tab stop", async () => {
    vi.stubGlobal("ResizeObserver", undefined);
    showPage("rules");
    expect(document.querySelectorAll("[data-diagram][tabindex]")).toHaveLength(0);
    await drawDiagrams(document);
    expect(document.querySelectorAll('[data-diagram][tabindex="0"]')).toHaveLength(7);
  });

  // Review: the text alternative said the tiles to the east and west read 60, but h5, d5, h7, and
  // d7, two columns and one row away, read 60 too, though a listener would place them north or south.
  it("rules.html: the blocking diagram's text alternative gives the number written on every tile", () => {
    const label = doc.querySelector('[data-diagram="blocking"]')?.getAttribute("aria-label");
    const parts: [string, string, (across: number, down: number) => boolean][] = [
      [
        "Tiles more rows north of it than columns east or west read 20, and so do the exact diagonals to its north.",
        "20",
        (across, down) => -down >= Math.abs(across),
      ],
      [
        "Tiles more columns east or west of it than rows north or south read 60, such as h5 and d7.",
        "60",
        (across, down) => Math.abs(across) > Math.abs(down),
      ],
      [
        "Tiles more rows south of it than columns east or west read 100, and so do the exact diagonals to its south.",
        "100",
        (across, down) => down >= Math.abs(across),
      ],
    ];
    const state = DIAGRAMS.blocking.state();
    const written = DIAGRAMS.blocking.words?.(state) ?? new Map<string, string>();
    expect(written.size).toBe(24);
    for (const [sentence] of parts) expect(label).toContain(sentence);
    for (const [tile, number] of written) {
      const { x = 0, y = 0 } = parseTile(tile) ?? {};
      const read = parts.filter(([, , covers]) => covers(x - 5, y - 5)).map(([, said]) => said);
      expect(read, tile).toEqual([number]);
    }
    expect(["h5", "d5", "h7", "d7"].map((tile) => written.get(tile))).toEqual([
      "60",
      "60",
      "60",
      "60",
    ]);
  });

  // Review: the text alternative put the teams on rows 1 to 5 and 7 to 11, and left row 6 empty.
  it("rules.html: the start diagram's text alternative gives the rows and facing of each side and the rows left empty", () => {
    const label = doc.querySelector('[data-diagram="start"]')?.getAttribute("aria-label");
    const state = DIAGRAMS.start.state();
    const units = (side: Side) => state.units.filter((unit) => unit.side === side);
    const rows = (side: Side) => units(side).map(({ y }) => y + 1);
    const [northFirst, northLast] = [Math.min(...rows("north")), Math.max(...rows("north"))];
    const [southFirst, southLast] = [Math.min(...rows("south")), Math.max(...rows("south"))];
    expect(units("north")).toHaveLength(10);
    expect(units("south")).toHaveLength(10);
    expect(units("north").every(({ facing }) => facing === "S")).toBe(true);
    expect(units("south").every(({ facing }) => facing === "N")).toBe(true);
    expect(label).toContain(
      `North's ten units stand on rows ${northFirst} to ${northLast} facing south, ` +
        `South's on rows ${southFirst} to ${southLast} facing north, ` +
        `and rows ${northLast + 1} to ${southFirst - 1} are empty.`,
    );
  });

  it("rules.html: the modifier table's chances are the engine's", () => {
    const state = position(PAIR);
    const attacker = unitAt(state, "g6").id;
    const target = unitAt(state, "f6").id;
    const rows = [...doc.querySelectorAll("table.modifier tbody tr")].map((row) =>
      [...row.querySelectorAll("td")].map(words),
    );
    expect(rows).toHaveLength(4);
    for (const [, modifier = "", chance = ""] of rows) {
      const units = state.units.map((unit) =>
        unit.id === target ? { ...unit, blockModifier: Number(modifier) } : unit,
      );
      expect(hitChance({ ...state, units }, attacker, target), modifier).toBe(parseInt(chance));
    }

    // The modifier column itself: the hit, then the end of North's turn and of South's. A North
    // Mender stands by, so that North's next turn doesn't pass by itself and wear it down again.
    const walk = position([...PAIR, { side: "north", type: "cleric", tile: "f1" }]);
    const striker = unitAt(walk, "g6").id;
    const hit = apply(walk, { type: "attack", unit: striker, target: { x: 5, y: 5 } }, () => 99);
    const northEnds = apply(hit.state, { type: "pass" });
    const southEnds = apply(northEnds.state, { type: "pass" });
    const modifierOn = (each: GameState) => unitAt(each, "f6").blockModifier;
    expect(modifierOn(hit.state)).toBe(80);
    expect(rows.slice(1).map(([, modifier]) => Number(modifier))).toEqual(
      [hit.state, northEnds.state, southEnds.state].map((each) =>
        Number(modifierOn(each).toFixed(1)),
      ),
    );
  });

  it("rules.html: the turn timer's Long turns and daily games are the protocol's", () => {
    const state = position(PAIR);
    const day = 24 * 60 * 60;
    expect(turnLimit(state, "long")).toBe(3 * turnLimit(state, "standard"));
    expect([turnLimit(state, "day"), turnLimit(state, "three-days")]).toEqual([day, 3 * day]);
    expect(words(doc.getElementById("timer")?.nextElementSibling?.nextElementSibling)).toContain(
      "With Long turns, every limit is three times as long, and in a daily game every turn has one day or three days.",
    );
  });

  it("rules.html: the damage example is the engine's", () => {
    const state = position(PAIR);
    const dealt = damage(state, unitAt(state, "g6").id, unitAt(state, "f6").id);
    expect(dealt).toBe(17);
    expect(words(doc.getElementById("damage")?.nextElementSibling?.nextElementSibling)).toContain(
      `deals 16.5, so ${dealt}.`,
    );
  });

  it("rules.html: passes axe-core with the diagrams drawn", async () => {
    showPage("rules");
    await drawDiagrams(document);
    expect(document.querySelectorAll("[data-diagram] svg")).toHaveLength(7);
    // jsdom lays nothing out, so contrast is checked from the colour tokens in contrast.test.ts.
    const results = await axe.run(document, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map(({ id, nodes }) => `${id}: ${nodes.length}`)).toEqual([]);
  });
});
