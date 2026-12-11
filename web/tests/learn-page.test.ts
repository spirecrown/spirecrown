// @vitest-environment jsdom
//
// The lessons' list, /learn.html: its head, its header, what it says without JavaScript, and the
// list its script writes, which needs no WebAssembly.
import axe from "axe-core";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { markDone } from "../src/learn-store";
import { showLessons } from "../src/learn";
import { builtPage, showPage, words } from "./dom-helpers";

// The list page must never load the rules' WebAssembly: any import of the engine fails here.
vi.mock("@spirecrown/engine", () => {
  throw new Error("The lessons' list loaded the engine.");
});

const doc = builtPage("learn.html");

function lessons(): HTMLElement {
  return document.getElementById("lessons") as HTMLElement;
}

afterEach(() => {
  localStorage.clear();
  vi.resetModules();
});

describe("learn.html", () => {
  it("learn.html: the document has lang, the title Learn to play Spirecrown, a description, a viewport, color-scheme, and a canonical link, and is indexable", () => {
    expect(doc.documentElement.getAttribute("lang")).toBe("en");
    expect(doc.title).toBe("Learn to play Spirecrown");
    const meta = (name: string) =>
      doc.querySelector(`meta[name="${name}"]`)?.getAttribute("content");
    expect(meta("description")).toBe(
      "Three short lessons on Spirecrown's own board: moving and facing, attacking, and blocking.",
    );
    expect(meta("viewport")).toBeTruthy();
    expect(meta("color-scheme")).toBe("dark light");
    expect(meta("robots")).toBeUndefined();
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(
      "https://spirecrown.com/learn",
    );
  });

  it("learn.html: the header links home, to Play, Teams, Arenas, How to play, and Units, in that order", () => {
    expect(doc.querySelector('header a[href="/"]')).not.toBeNull();
    const links = [...doc.querySelectorAll("header nav a")].map((link) => [
      words(link),
      link.getAttribute("href"),
    ]);
    expect(links).toEqual([
      ["Play", "/play.html"],
      ["Teams", "/team.html"],
      ["Arenas", "/play.html?arenas"],
      ["How to play", "/rules.html"],
      ["Units", "/units.html"],
    ]);
  });

  it("learn.html: the page loads learn.ts and no engine", async () => {
    const scripts = [...doc.querySelectorAll('script[type="module"]')].map((script) =>
      script.getAttribute("src"),
    );
    expect(scripts).toEqual(["/src/learn.ts"]);
    expect(doc.querySelector("[data-page]")).toBeNull();
    showPage("learn");
    markDone(localStorage, "blocking");
    await import("../src/learn");
    expect(lessons().querySelectorAll("li")).toHaveLength(3);
    expect(lessons().querySelectorAll(".lesson-done")).toHaveLength(1);
  });

  // Review: Back from a lesson shows the page from the back/forward cache, without running its
  // module again, so the list is drawn again then.
  it("learn.html: a page shown again from the back/forward cache lists the lessons finished since", async () => {
    showPage("learn");
    await import("../src/learn");
    expect(lessons().querySelectorAll(".lesson-done")).toHaveLength(0);
    markDone(localStorage, "moving");
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
    expect(lessons().querySelectorAll(".lesson-done")).toHaveLength(0);
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    expect(lessons().querySelectorAll(".lesson-done")).toHaveLength(1);
  });

  it("learn.html: showLessons lists the lessons in order, each linking to its lesson, with Done on the finished ones", () => {
    showPage("learn");
    markDone(localStorage, "attacking");
    showLessons(lessons(), localStorage);
    const items = [...lessons().children].map((item) => {
      const link = item.querySelector("a");
      return [
        words(link),
        link?.getAttribute("href"),
        words(item.querySelector(".lesson-done")),
        words(item.querySelector("p")),
      ];
    });
    expect(items).toEqual([
      [
        "Moving and facing",
        "/play.html?lesson=moving",
        "",
        "Select a unit, move it, end the turn, and turn to face the enemy.",
      ],
      [
        "Attacking",
        "/play.html?lesson=attacking",
        "Done",
        "Move next to an enemy, aim, read what the attack would do, then strike.",
      ],
      [
        "Blocking",
        "/play.html?lesson=blocking",
        "",
        "See why an attack from the side or the back beats one from the front.",
      ],
    ]);
    expect(lessons().tagName).toBe("OL");
  });

  it("learn.html: without JavaScript it says the lessons need JavaScript", () => {
    const main = doc.querySelector("main");
    expect([...doc.querySelectorAll("h1")].map(words)).toEqual(["Learn to play"]);
    const [heading, opening, noscript, list, closing] = [...(main?.children ?? [])];
    expect(heading?.tagName).toBe("H1");
    expect(words(opening)).toBe(
      "Each lesson sets up a small position on the game's own board and asks you for a few commands. Nothing is timed, and you can start over at any point.",
    );
    expect(noscript?.tagName).toBe("NOSCRIPT");
    expect(words(new JSDOM(noscript?.innerHTML ?? "").window.document.body)).toBe(
      "The lessons need JavaScript.",
    );
    expect(list?.id).toBe("lessons");
    expect(list?.children).toHaveLength(0);
    expect(words(closing)).toBe(
      "Know the basics already? How to play has every rule, and Units has every unit.",
    );
    expect(
      [...(closing?.querySelectorAll("a") ?? [])].map((link) => [
        words(link),
        link.getAttribute("href"),
      ]),
    ).toEqual([
      ["How to play", "/rules.html"],
      ["Units", "/units.html"],
    ]);
  });

  it("learn.html: passes axe-core with the list drawn", async () => {
    showPage("learn");
    markDone(localStorage, "moving");
    showLessons(lessons(), localStorage);
    const results = await axe.run(document, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map(({ id, nodes }) => `${id}: ${nodes.length}`)).toEqual([]);
  });
});
