// @vitest-environment jsdom
//
// A game's page, game.html wired by showGame: the game named in the address, loaded from the
// archive, with its facts and its replay viewer, or one of the two ways it can fail. `fetch` is the
// stand-in server of the account page's tests. Each test names the test of the game archive plan
// it is.
//
// The plan has the page read the game's id from `location.pathname`; the tests hand showGame the
// address, as the account page's hand showAccount its own.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { commitTo } from "@spirecrown/protocol";
import { PROBLEMS } from "../src/api";
import { showGame } from "../src/game-page";
import { diceText } from "../src/panel";
import { createSettings } from "../src/settings";
import { archivedGame, GAME } from "./archive-helpers";
import { button, isShown, shownText, showPage } from "./dom-helpers";
import { memory } from "./helpers";
import { answer, ok, refused, sent, settle, standInServer } from "./fetch-helpers";
import { CHANGES } from "./helpers";

const LOAD = `GET /api/games/${GAME}`;
const FACTS =
  "North wins: South surrendered. Played on 10 December 2026 over 42 turns, with Standard turns.";
const DICE = "Dice checked: every roll came from the seed the server fixed before the game.";
const MISSING =
  "There's no game at this link. A game with no signed-in player is kept for 30 days after it ends, and a game leaves the archive when its players delete their accounts.";

standInServer();

function text(selector: string): string {
  return document.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function shown(selector: string): boolean {
  return isShown(document.querySelector(selector));
}

/** Which of the page's three states are shown: the game, "Game not found", and the failed load. */
function states(): boolean[] {
  return [".game", ".game-missing", ".game-failed"].map(shown);
}

/** game.html at this address, wired, after the server answered. */
async function open(pathname = `/g/${GAME}`): Promise<void> {
  showPage("game");
  await showGame(window, { pathname }, createSettings(memory(), window));
  await settle();
}

function expectNotFound(): void {
  expect(states()).toEqual([false, true, false]);
  expect(text(".game-missing :is(h1, h2)")).toBe("Game not found");
  const section = document.querySelector(".game-missing");
  expect(section && shownText(section)).toBe(`Game not found ${MISSING} Start a new game`);
  const link = document.querySelector<HTMLAnchorElement>(".game-missing a");
  expect(link?.textContent?.trim()).toBe("Start a new game");
  expect(link?.getAttribute("href")).toBe("/play");
  expect(document.title).toBe("Game not found | Spirecrown");
}

describe("a game's page", () => {
  // Plan, test 51.
  it("loads the game named in the path and shows it", async () => {
    answer(LOAD, ok(archivedGame()));
    await open();
    expect(sent.map(({ key }) => key)).toEqual([LOAD]);
    expect(document.body.dataset.page).toBe("game");
    expect(states()).toEqual([true, false, false]);
    expect(text(".game h1")).toBe("keltz against Guest");
    expect(text(".game-facts")).toBe(FACTS);
    expect(text(".game-dice")).toBe(DICE);
    expect(text(".game-kept")).toBe("Kept until 9 January 2027.");
    expect(document.title).toBe("keltz against Guest | Spirecrown");
    expect(document.activeElement).toBe(document.querySelector(".game h1"));
    expect(shown(".loading") ? text(".loading") : "").toBe("");

    // The viewer, at the end.
    const replay = document.querySelector(".game .game-replay");
    expect(replay?.querySelectorAll('[role="gridcell"]')).toHaveLength(109);
    const slider = replay?.querySelector<HTMLInputElement>('input[type="range"]');
    expect(slider?.value).toBe(String(archivedGame().record.length));
  });

  // Plan, test 52.
  it("a guest game says when it goes; an account game says it stays", async () => {
    answer(LOAD, ok(archivedGame()));
    await open();
    expect(text(".game-kept")).toBe("Kept until 9 January 2027.");

    const both = archivedGame({
      keptUntil: null,
      players: { north: { kind: "account", name: "keltz" }, south: { kind: "deleted" } },
    });
    answer(LOAD, ok(both));
    await open();
    expect(text(".game-kept")).toBe("Kept while a player's account exists.");
    expect(text(".game h1")).toBe("keltz against Deleted player");
    expect(document.title).toBe("keltz against Deleted player | Spirecrown");
  });

  // Ratings plan, test 56. A player deleted since has no change left to show.
  it("a rated game's page shows each player's change, and a casual game's shows none", async () => {
    const mira = { kind: "account", name: "mira" } as const;
    const rated = archivedGame({
      keptUntil: null,
      players: { north: { kind: "account", name: "keltz" }, south: mira },
      ratings: CHANGES,
    });
    answer(LOAD, ok(rated));
    await open();
    const line = document.querySelector(".game-ratings");
    const facts = document.querySelector(".game-facts");
    expect(line?.tagName).toBe("P");
    expect(shown(".game-ratings")).toBe(true);
    expect(text(".game-ratings")).toBe(
      "Rated. keltz: 1500? to 1742?, up 242. mira: 1540? to 1300?, down 240.",
    );
    expect(facts && line && facts.compareDocumentPosition(line)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(text(".game-facts")).toBe(FACTS);

    const deleted = {
      ...rated,
      players: { north: { kind: "deleted" }, south: mira },
      ratings: { north: null, south: CHANGES.south },
    } as const;
    answer(LOAD, ok(deleted));
    await open();
    expect(text(".game-ratings")).toBe("Rated. mira: 1540? to 1300?, down 240.");

    answer(LOAD, ok(archivedGame()));
    await open();
    expect(shown(".game-ratings")).toBe(false);
    expect(shownText(document.body)).not.toContain("Rated.");
  });

  // Profiles plan, test 39. A finished game's page links each account to its profile; a guest and
  // a deleted player have none to link.
  it("a game's players link to their profiles; a guest and a deleted player don't", async () => {
    const links = () =>
      [...document.querySelectorAll(".game h1 a")].map((link) => [
        link.textContent,
        link.getAttribute("href"),
      ]);
    const mira = { kind: "account", name: "mira" } as const;
    answer(LOAD, ok(archivedGame()));
    await open();
    expect(text(".game h1")).toBe("keltz against Guest");
    expect(links()).toEqual([["keltz", "/@/keltz"]]);
    expect(document.title).toBe("keltz against Guest | Spirecrown");

    answer(
      LOAD,
      ok(archivedGame({ keptUntil: null, players: { north: { kind: "deleted" }, south: mira } })),
    );
    await open();
    expect(text(".game h1")).toBe("Deleted player against mira");
    expect(links()).toEqual([["mira", "/@/mira"]]);

    const both = { north: { kind: "account", name: "keltz" }, south: mira } as const;
    answer(LOAD, ok(archivedGame({ keptUntil: null, players: both })));
    await open();
    expect(text(".game h1")).toBe("keltz against mira");
    expect(links()).toEqual([
      ["keltz", "/@/keltz"],
      ["mira", "/@/mira"],
    ]);
    expect(document.activeElement).toBe(document.querySelector(".game h1"));
  });

  // The commitment is the one the players were sent before the game, so a seed chosen after it,
  // even one every roll came from, fails the check.
  it("the dice check holds the seed to the commitment the players were sent", async () => {
    answer(LOAD, ok(archivedGame({ commitment: commitTo("b".repeat(64)) })));
    await open();
    expect(text(".game-dice")).toBe(diceText(false));
    expect(diceText(false)).not.toBe(DICE);
  });

  // The board's tiles draw their own diamond when focused, as on the play page, so the page's
  // ring for its controls must not draw a box around them too.
  it("play.css rings the page's controls and leaves the board's tiles to their own ring", async () => {
    answer(LOAD, ok(archivedGame()));
    await open();
    const css = readFileSync(`${import.meta.dirname}/../src/play.css`, "utf8");
    const rule = /([^{}]*\.games-main button:focus-visible[^{}]*)\{/.exec(css)?.[1] ?? "";
    const ringed = rule
      .split(",")
      .map((selector) => selector.trim().replace(/:focus-visible$/, ""))
      .join(", ");
    const main = document.querySelector(".games-main");
    const all = (selector: string) => [...(main?.querySelectorAll(selector) ?? [])];
    for (const selector of ["button", 'input[type="range"]', ".log"]) {
      expect(all(selector).length, selector).toBeGreaterThan(0);
      expect(
        all(selector).every((each) => each.matches(ringed)),
        selector,
      ).toBe(true);
    }
    expect(all("svg.board, .cell").some((each) => each.matches(ringed))).toBe(false);
  });

  // Plan, test 53.
  it("a game that isn't there shows Game not found", async () => {
    answer(LOAD, refused(404, "no-game"));
    await open();
    expect(sent.map(({ key }) => key)).toEqual([LOAD]);
    expectNotFound();
  });

  // Plan, test 54. The words are the problem's, from PROBLEMS.
  it("a failed load shows the problem and tries again", async () => {
    answer(LOAD, "offline", refused(429, "rate"), ok(archivedGame()));
    await open();
    expect(states()).toEqual([false, false, true]);
    const failed = document.querySelector(".game-failed");
    expect(failed?.getAttribute("role")).toBe("alert");
    expect(text(".game-failed p")).toBe(PROBLEMS.network);
    expect(PROBLEMS.network).toBe(
      "Spirecrown couldn't be reached. Check your connection and try again.",
    );

    button("Try again")?.click();
    await settle();
    expect(states()).toEqual([false, false, true]);
    expect(text(".game-failed p")).toBe(PROBLEMS.rate);

    button("Try again")?.click();
    await settle();
    expect(sent.map(({ key }) => key)).toEqual([LOAD, LOAD, LOAD]);
    expect(states()).toEqual([true, false, false]);
    expect(text(".game h1")).toBe("keltz against Guest");
    expect(document.activeElement).toBe(document.querySelector(".game h1"));
  });

  // Plan, test 55.
  it.each(["/g/", "/g/nope", "/game.html", "/game"])(
    "a path with no game id shows Game not found without a request: %s",
    async (pathname) => {
      await open(pathname);
      expect(sent).toEqual([]);
      expectNotFound();
    },
  );
});
