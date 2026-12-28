// @vitest-environment jsdom
//
// The units page, /units: its head, its header, what it says before its script runs, and the
// guide the script writes.
import axe from "axe-core";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UNIT_NAMES } from "../src/names";
import { afterNextFrame } from "../src/dom";
import { showUnitGuide } from "../src/unit-guide";
import { builtPage, showPage, stubScroll, words } from "./dom-helpers";

const doc = builtPage("units.html");

/** A heading's words without its token's glyph, which is hidden from screen readers. */
function title(heading: Element): string {
  const copy = heading.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return words(copy);
}

afterEach(() => {
  vi.resetModules();
});

describe("units.html", () => {
  it("units.html: the document has lang, the title Spirecrown units, a description, a viewport, color-scheme, and a canonical link, and is indexable", () => {
    expect(doc.documentElement.getAttribute("lang")).toBe("en");
    expect(doc.title).toBe("Spirecrown units");
    const meta = (name: string) =>
      doc.querySelector(`meta[name="${name}"]`)?.getAttribute("content");
    expect(meta("description")).toBe(
      "Every Spirecrown unit: its numbers, where it moves, what its attack reaches, and what it does that no other unit does.",
    );
    expect(meta("viewport")).toBeTruthy();
    expect(meta("color-scheme")).toBe("dark light");
    expect(meta("robots")).toBeUndefined();
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(
      "https://spirecrown.com/units",
    );
  });

  it("units.html: the page loads start.ts and names itself units", () => {
    const scripts = [...doc.querySelectorAll('script[type="module"]')].map((script) =>
      script.getAttribute("src"),
    );
    expect(scripts).toEqual(["/src/start.ts"]);
    expect(doc.querySelector('body[data-page="units"]')).not.toBeNull();
  });

  it("units.html: the header links home, to Play, to Learn, to Teams, to My games, to Arenas, to How to play, to the leaderboard, and to the account, in that order", () => {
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
      ["How to play", "/rules"],
      ["Leaderboard", "/leaderboard"],
      ["Sign in", "/account"],
    ]);
  });

  // Review: the status line stood above the guide's box, so taking it away once the guide was
  // written moved an entry the address had scrolled to up by the line's height.
  it("units.html: one h1, Units, then the opening paragraph linking How to play's numbers, the guide's box, and a status line below it", () => {
    const main = doc.querySelector("main");
    expect([...doc.querySelectorAll("h1")].map(words)).toEqual(["Units"]);
    const [heading, opening, noscript, box, status] = [...(main?.children ?? [])];
    expect(heading?.tagName).toBe("H1");
    expect(words(opening)).toBe(
      "Every unit in Spirecrown: its numbers, where it moves, what its attack reaches, and what it does that no other unit does. How to play explains the numbers.",
    );
    const link = opening?.querySelector("a");
    expect([words(link), link?.getAttribute("href")]).toEqual([
      "How to play explains the numbers",
      "/rules#numbers",
    ]);
    expect(noscript?.tagName).toBe("NOSCRIPT");
    expect(words(new JSDOM(noscript?.innerHTML ?? "").window.document.body)).toBe(
      "The unit guide needs JavaScript.",
    );
    expect(status?.getAttribute("role")).toBe("status");
    expect(box?.id).toBe("units");
    expect(box?.children).toHaveLength(0);
  });

  it("units.html: showUnitGuide writes Contents and twenty entries in section 9's order, each linked from Contents", async () => {
    showPage("units");
    const root = document.getElementById("units") as HTMLElement;
    await showUnitGuide(root);
    const nav = root.querySelector("nav.contents");
    expect(words(nav?.querySelector("h2"))).toBe("Contents");
    const hrefs = [...(nav?.querySelectorAll("ol a") ?? [])].map((link) =>
      link.getAttribute("href"),
    );
    const entries = [...root.querySelectorAll("section.unit-entry h2")];
    expect(entries.map(title)).toEqual(Object.values(UNIT_NAMES).map(({ name }) => name));
    expect(hrefs).toEqual(entries.map((heading) => `#${heading.id}`));
    expect(entries.every((heading) => heading.getAttribute("tabindex") === "-1")).toBe(true);
    for (const section of root.querySelectorAll("section.unit-entry")) {
      expect(document.getElementById(section.getAttribute("aria-labelledby") ?? "")?.tagName).toBe(
        "H2",
      );
    }
  });

  // Review: the entry was only scrolled to, so the keyboard and a screen reader started at the top.
  // It writes the whole guide three times, about a second each in jsdom, more while other files run.
  it(
    "units.html: an address naming a unit opens at its entry with its heading focused, and one naming no unit at the top",
    { timeout: 30_000 },
    async () => {
      const scrolled = stubScroll();
      const focused: (Element | null)[] = [];
      for (const hash of ["#elder-drake", "#knight", ""]) {
        showPage("units");
        history.replaceState(null, "", `/units${hash}`);
        await showUnitGuide(document.getElementById("units") as HTMLElement);
        focused.push(document.activeElement);
      }
      history.replaceState(null, "", "/units");
      expect(scrolled).toHaveLength(1);
      expect(scrolled[0]?.id).toBe("elder-drake");
      expect(scrolled[0]?.tagName).toBe("H2");
      expect(focused).toEqual([scrolled[0], document.body, document.body]);
    },
  );

  // CI: the twenty entries written in one task held the page up for 420 ms, over its 200 ms budget,
  // and an entry written and drawn in one task still held a slower runner up for up to 160 ms.
  it("units.html: showUnitGuide writes each entry's words, then draws each of its pictures, a frame each, with the box marked busy until the last", async () => {
    showPage("units");
    const root = document.getElementById("units") as HTMLElement;
    const entries = () => root.querySelectorAll("section.unit-entry");
    const written = showUnitGuide(root);
    expect(entries()).toHaveLength(0);
    expect(root.getAttribute("aria-busy")).toBe("true");
    await afterNextFrame();
    expect(entries()).toHaveLength(1);
    const boxes = [...(entries()[0]?.querySelectorAll(".diagram") ?? [])];
    expect(boxes).toHaveLength(2);
    expect(boxes.map((box) => box.childElementCount)).toEqual([0, 0]);
    await afterNextFrame();
    expect(boxes.map((box) => box.querySelectorAll("svg").length)).toEqual([1, 0]);
    await afterNextFrame();
    expect(boxes.map((box) => box.querySelectorAll("svg").length)).toEqual([1, 1]);
    expect(entries()).toHaveLength(1);
    await afterNextFrame();
    expect(entries()).toHaveLength(2);
    expect(root.getAttribute("aria-busy")).toBe("true");
    await written;
    expect(entries()).toHaveLength(20);
    expect(root.querySelectorAll(".diagram:not(:has(svg))")).toHaveLength(0);
    expect(root.hasAttribute("aria-busy")).toBe(false);
  });

  it("units.html: a Contents link clicked while the guide is written goes to its entry when it arrives", async () => {
    const scrolled = stubScroll();
    showPage("units");
    history.replaceState(null, "", "/units");
    const written = showUnitGuide(document.getElementById("units") as HTMLElement);
    await afterNextFrame();
    history.replaceState(null, "", "/units#elder-drake");
    await written;
    history.replaceState(null, "", "/units");
    expect(scrolled.map(({ id }) => id)).toEqual(["elder-drake"]);
    expect(document.activeElement).toBe(scrolled[0]);
  });

  // Review: a guide that failed partway was left marked busy, so a screen reader could pass it by.
  it("units.html: a guide that can't be finished is no longer marked busy", async () => {
    showPage("units");
    const root = document.getElementById("units") as HTMLElement;
    try {
      vi.stubGlobal("requestAnimationFrame", () => {
        throw new Error("No more frames");
      });
      await expect(showUnitGuide(root)).rejects.toThrow("No more frames");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(root.hasAttribute("aria-busy")).toBe(false);
  });

  it("units.html: units.ts writes the guide into the page", async () => {
    showPage("units");
    await import("../src/units");
    expect(document.querySelectorAll("#units section.unit-entry")).toHaveLength(20);
  });

  // axe-core reads every one of the 36 diagrams' thousands of elements, which takes some seconds.
  it(
    "units.html: passes axe-core with the entries and diagrams drawn",
    { timeout: 60_000 },
    async () => {
      showPage("units");
      await showUnitGuide(document.getElementById("units") as HTMLElement);
      expect(document.querySelectorAll(".diagram svg")).toHaveLength(36);
      // jsdom lays nothing out, so contrast is checked from the colour tokens in contrast.test.ts.
      const results = await axe.run(document, { rules: { "color-contrast": { enabled: false } } });
      expect(results.violations.map(({ id, nodes }) => `${id}: ${nodes.length}`)).toEqual([]);
    },
  );
});
