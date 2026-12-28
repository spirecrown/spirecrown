// @vitest-environment jsdom
//
// The lessons' list, /learn: its head, its header, what it says without JavaScript, and the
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
      "Ten short lessons on Spirecrown's own board, from moving and facing to a first game against the computer.",
    );
    expect(meta("viewport")).toBeTruthy();
    expect(meta("color-scheme")).toBe("dark light");
    expect(meta("robots")).toBeUndefined();
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(
      "https://spirecrown.com/learn",
    );
  });

  it("learn.html: the header links home, to Play, Teams, My games, Arenas, How to play, Units, Leaderboard, and the account, in that order", () => {
    expect(doc.querySelector('header a[href="/"]')).not.toBeNull();
    const links = [...doc.querySelectorAll("header nav a")].map((link) => [
      words(link),
      link.getAttribute("href"),
    ]);
    expect(links).toEqual([
      ["Play", "/play"],
      ["Teams", "/team"],
      ["My games", "/games"],
      ["Arenas", "/play?arenas"],
      ["Tournaments", "/tournaments"],
      ["How to play", "/rules"],
      ["Units", "/units"],
      ["Leaderboard", "/leaderboard"],
      ["Sign in", "/account"],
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
    expect(lessons().querySelectorAll("li")).toHaveLength(10);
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

  it("learn.html: showLessons lists the ten lessons in order, each linking to its lesson, with Done on the finished ones", () => {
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
        "/play?lesson=moving",
        "",
        "Select a unit, move it, end the turn, and turn to face the enemy.",
      ],
      [
        "Attacking",
        "/play?lesson=attacking",
        "Done",
        "Move next to an enemy, aim, read what the attack would do, then strike.",
      ],
      [
        "Blocking",
        "/play?lesson=blocking",
        "",
        "See why an attack from the side or the back beats one from the front.",
      ],
      [
        "Recovery",
        "/play?lesson=recovery",
        "",
        "Why a unit sits out turns after it acts, and how its wait counts down.",
      ],
      [
        "The start of a game",
        "/play?lesson=opening",
        "",
        "Why some units sit out the first turn, and why going second makes up for it.",
      ],
      [
        "Focus spells",
        "/play?lesson=focus",
        "",
        "How a caster holds a spell on a unit for as long as it focuses, and how to break it.",
      ],
      [
        "Poison and the Barrier",
        "/play?lesson=poison",
        "",
        "Leave a Blight Moth's poison by moving, and shield a unit with the Aegis Spire's Barrier.",
      ],
      [
        "Special attacks",
        "/play?lesson=specials",
        "",
        "The Thornkeeper's Wild Growth, the Shade's Last Rite, and the Mire Titan's Quake.",
      ],
      [
        "How a game ends",
        "/play?lesson=ending",
        "",
        "Win by leaving the enemy no unit that can move, and see the draws coming.",
      ],
      [
        "Your first game",
        "/play?lesson=first-game",
        "",
        "Choose a team of 4 and play a whole game against the computer on Beginner.",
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
      "Each lesson but the last sets up a small position on the game's own board and asks you for a few commands; the last is a whole game against the computer. Nothing is timed, and you can start over at any point.",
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
      ["How to play", "/rules"],
      ["Units", "/units"],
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
