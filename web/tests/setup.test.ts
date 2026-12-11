// The setup module is not specified beyond "the new-game dialog and its stored choice", so the
// tests fix a small API:
//   loadSetup(storage: Pick<Storage, "getItem">): Setup
//   saveSetup(storage: Pick<Storage, "setItem">, setup: Setup): void
//   Setup = { opponent: "human" | "computer"; level: Level; side: "north" | "south" | "random";
//             teams: [string, string] }
// A missing or malformed stored choice loads as the default, { computer, normal, random } with
// the default team on both sides.
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { encodeTeam, teamLink } from "../src/team-code";
import { saveTeams } from "../src/team-store";
import type { SavedTeam } from "../src/team-store";
import { describe, expect, it } from "vitest";
import {
  createSetup,
  lasts,
  linkedSetup,
  linkedTeam,
  loadSetup,
  resolveSetup,
  saveSetup,
  siteStorage,
} from "../src/setup";
import type { Setup } from "../src/setup";
import { DEFAULT_TEAM, fakeStorage, memory, sorted, team } from "./helpers";

const DEFAULT: Setup = {
  opponent: "computer",
  level: "normal",
  side: "random",
  teams: ["default", "default"],
};

describe("setup: the new-game dialog's stored choice", () => {
  // Plan: the setup dialog stores and restores its choice.
  it("setup: a saved choice loads back as it was saved", () => {
    const storage = memory();
    for (const setup of [
      { opponent: "human", level: "hard", side: "north", teams: ["default", "default"] },
      { opponent: "computer", level: "easy", side: "south", teams: ["a1", "b2"] },
    ] satisfies Setup[]) {
      saveSetup(storage, setup);
      expect(loadSetup(storage)).toEqual(setup);
    }
  });

  // Plan: the dialog remembers the answers, and with none the choice is the default.
  it("setup: nothing stored loads as the default", () => {
    expect(loadSetup({ getItem: () => null })).toEqual(DEFAULT);
  });

  it("setup: a malformed stored choice loads as the default", () => {
    for (const stored of ["not json {", "42", JSON.stringify({ opponent: "robot", level: 5 })]) {
      expect(loadSetup({ getItem: () => stored })).toEqual(DEFAULT);
    }
  });
});

describe("setup: the teams a choice names", () => {
  // Plan, setup: a stored setup without teams loads with both set to the default team.
  it("setup: a stored choice without teams loads with the default team on both sides", () => {
    const stored = JSON.stringify({ opponent: "human", level: "hard", side: "north" });
    expect(loadSetup({ getItem: () => stored })).toEqual({
      opponent: "human",
      level: "hard",
      side: "north",
      teams: ["default", "default"],
    });
  });

  // Plan: loadSetup fills a missing or bad teams with the defaults.
  it("setup: bad teams in a stored choice load as the default team on both sides", () => {
    for (const teams of ["x", [1, 2], ["a"], ["a", "b", "c"]]) {
      const stored = JSON.stringify({ opponent: "computer", level: "easy", side: "south", teams });
      expect(loadSetup({ getItem: () => stored }), JSON.stringify(teams)).toEqual({
        opponent: "computer",
        level: "easy",
        side: "south",
        teams: ["default", "default"],
      });
    }
  });
});

describe("setup: the game a choice starts", () => {
  /** A random that must not be drawn from. */
  const never = () => {
    throw new Error("the side was drawn at random");
  };

  // Plan: the setup dialog starts the game it describes.
  it("setup: another player here makes both sides human, with no computer", () => {
    const game = resolveSetup({ ...DEFAULT, opponent: "human", level: "hard" }, never, []);
    expect(game).toMatchObject({ humans: ["north", "south"], computer: null, level: "hard" });
  });

  it("setup: against the computer, the player takes the side chosen and the computer the other", () => {
    const easy: Setup = { ...DEFAULT, level: "easy", side: "north" };
    expect(resolveSetup(easy, never, [])).toMatchObject({
      humans: ["north"],
      computer: "south",
      level: "easy",
    });
    const hard: Setup = { ...DEFAULT, level: "hard", side: "south" };
    expect(resolveSetup(hard, never, [])).toMatchObject({
      humans: ["south"],
      computer: "north",
      level: "hard",
    });
  });

  it("setup: a random side is drawn from the random given, North below one half", () => {
    expect(resolveSetup(DEFAULT, () => 0.2, [])).toMatchObject({
      humans: ["north"],
      computer: "south",
    });
    expect(resolveSetup(DEFAULT, () => 0.7, [])).toMatchObject({
      humans: ["south"],
      computer: "north",
    });
  });
});

describe("setup: the formations a choice starts", () => {
  const MINE: SavedTeam = {
    id: "mine",
    name: "Mine",
    code: encodeTeam(team(["knight", "cleric", "pyromancer"])),
  };
  const HERS: SavedTeam = {
    id: "hers",
    name: "Hers",
    code: encodeTeam(team(["scout", "assassin", "enchantress", "furgon"])),
  };
  const saved = [MINE, HERS];
  const mine = sorted(team(["knight", "cleric", "pyromancer"]));
  const hers = sorted(team(["scout", "assassin", "enchantress", "furgon"]));

  /** The two formations of a game, in the order the tests compare them. */
  function formations(setup: Setup, random: () => number = () => 0.5) {
    const game = resolveSetup(setup, random, saved);
    return { north: sorted(game.north), south: sorted(game.south) };
  }

  // Plan, setup: resolveSetup puts the first team north and the second south in local play.
  it("setup: in local play the first team is North's and the second South's", () => {
    const setup: Setup = { ...DEFAULT, opponent: "human", teams: ["mine", "hers"] };
    expect(formations(setup)).toEqual({ north: mine, south: hers });
  });

  // Plan, setup: against the computer the first team goes on the player's side, whichever side.
  it("setup: against the computer the first team is on the player's side, North or South", () => {
    const north: Setup = { ...DEFAULT, side: "north", teams: ["mine", "hers"] };
    expect(formations(north)).toEqual({ north: mine, south: hers });
    const south: Setup = { ...DEFAULT, side: "south", teams: ["mine", "hers"] };
    expect(formations(south)).toEqual({ north: hers, south: mine });
  });

  it("setup: against the computer on a random side the first team goes where the draw puts the player", () => {
    const setup: Setup = { ...DEFAULT, side: "random", teams: ["mine", "hers"] };
    expect(formations(setup, () => 0.2)).toEqual({ north: mine, south: hers });
    expect(formations(setup, () => 0.7)).toEqual({ north: hers, south: mine });
  });

  // Plan: "default" is rule 2.7's team, and a deleted or broken team gives the default team too.
  it("setup: the default team, an unknown id, or a team that breaks a rule gives rule 2.7's team", () => {
    const broken: SavedTeam = {
      id: "broken",
      name: "Broken",
      code: encodeTeam(team(["knight", "knight", "knight", "knight"])),
    };
    const setup: Setup = { ...DEFAULT, opponent: "human", teams: ["default", "gone"] };
    const game = resolveSetup(setup, () => 0.5, [broken]);
    expect(sorted(game.north)).toEqual(sorted(DEFAULT_TEAM));
    expect(sorted(game.south)).toEqual(sorted(DEFAULT_TEAM));
    const mixed: Setup = { ...setup, teams: ["broken", "mine"] };
    const both = resolveSetup(mixed, () => 0.5, [broken, MINE]);
    expect(sorted(both.north)).toEqual(sorted(DEFAULT_TEAM));
    expect(sorted(both.south)).toEqual(mine);
  });
});

describe("setup: a link's choice", () => {
  const stored: Setup = { opponent: "human", level: "hard", side: "north", teams: ["a1", "b2"] };

  // Storefront plan: the address's opponent, level, and side fill in the dialog.
  it("setup: a link's opponent, level, and side lay over the stored choice", () => {
    expect(linkedSetup("?opponent=computer&level=easy&side=south", stored)).toEqual({
      setup: { opponent: "computer", level: "easy", side: "south", teams: ["a1", "b2"] },
      start: false,
    });
  });

  // Storefront plan: each fills in the dialog only when it is one of the dialog's own values.
  it("setup: a link's unknown names and values are ignored", () => {
    expect(linkedSetup("?level=impossible&side=south", stored)).toEqual({
      setup: { ...stored, side: "south" },
      start: false,
    });
    expect(linkedSetup("?colour=red", stored)).toBeNull();
    expect(linkedSetup("", stored)).toBeNull();
  });

  // Storefront plan: `start` never starts an online game, which needs Start to make the room.
  it("setup: start starts a game at the computer or at one screen, never online", () => {
    expect(linkedSetup("?opponent=computer&start", stored)).toMatchObject({
      setup: { opponent: "computer" },
      start: true,
    });
    expect(linkedSetup("?opponent=human&start", stored)).toMatchObject({
      setup: { opponent: "human" },
      start: true,
    });
    expect(linkedSetup("?opponent=online&start", stored)).toMatchObject({
      setup: { opponent: "online" },
      start: false,
    });
    expect(linkedSetup("?start", stored)).toEqual({ setup: stored, start: true });
  });
});

describe("setup: storage", () => {
  // Review: a browser that blocks site data throws on reading localStorage; the page still runs.
  it("setup: when the page's storage cannot be read, a stand-in keeps the choice for the visit", () => {
    const storage = siteStorage(() => {
      throw new Error("SecurityError: site data is blocked");
    });
    const setup: Setup = { ...DEFAULT, level: "hard", side: "north" };
    saveSetup(storage, setup);
    expect(loadSetup(storage)).toEqual(setup);
  });
});

/** play.html's new-game dialog, with showModal as jsdom lacks it. */
function setupDialog(storage: ReturnType<typeof memory>, linked: SavedTeam | null = null) {
  const html = readFileSync(new URL("../play.html", import.meta.url), "utf8");
  const doc = new JSDOM(html).window.document;
  const dialog = doc.querySelector<HTMLDialogElement>("dialog#setup");
  if (!dialog) throw new Error("play.html has no setup dialog");
  dialog.showModal = () => dialog.setAttribute("open", "");
  const setup = createSetup(dialog, storage, () => undefined, linked);
  const options = (id: string) =>
    [...doc.querySelectorAll(`#${id} option`)].map((option) => option.textContent);
  return { doc, dialog, setup, options };
}

describe("setup: review fixes", () => {
  // Review: the page must know when the browser blocked storage, so it can say nothing lasts.
  it("setup: siteStorage's stand-in for blocked storage is known not to last", () => {
    expect(lasts(siteStorage(() => fakeStorage()))).toBe(true);
    const blocked = siteStorage(() => {
      throw new Error("SecurityError: site data is blocked");
    });
    expect(lasts(blocked)).toBe(false);
    blocked.setItem("spirecrown.turn-notifications", "on");
    expect(blocked.getItem("spirecrown.turn-notifications")).toBe("on");
    blocked.removeItem("spirecrown.turn-notifications");
    expect(blocked.getItem("spirecrown.turn-notifications")).toBeNull();
  });

  // Review: an empty name made a blank option.
  it("setup: a saved team with an empty name is offered as Untitled team", () => {
    const storage = memory();
    saveTeams(storage, [{ id: "t1", name: "   ", code: encodeTeam(DEFAULT_TEAM) }]);
    const { setup, options } = setupDialog(storage);
    setup.open(true);
    expect(options("first-team")).toEqual(["Default team (rule 2.7)", "Untitled team"]);
  });

  // Review: a role=status note filled before showModal may go unsaid, so the note describes the
  // dialog and is read as it opens.
  it("setup: the note about a replaced team describes the dialog", () => {
    const storage = memory();
    saveSetup(storage, { ...DEFAULT, teams: ["gone", "default"] });
    const { doc, dialog, setup } = setupDialog(storage);
    setup.open(true);
    const note = doc.getElementById(dialog.getAttribute("aria-describedby") ?? "");
    expect(note?.hidden).toBe(false);
    expect(note?.textContent).toMatch(/no longer saved or breaks a rule/);
    expect(note?.getAttribute("role")).toBeNull();
  });

  // Review: Play hands the team over in the link, so the game never depends on storage.
  it("setup: a /play.html link's team is offered and chosen first, as the saved team with its code", () => {
    const formation = team(["knight", "cleric"]);
    const code = encodeTeam(formation);
    const hash = new URL(teamLink(code, "  Pair  ", "play"), "http://localhost").hash;
    const linked = linkedTeam(hash, []);
    expect(linked).toEqual({ id: "link", name: "Pair", code });
    const saved: SavedTeam = { id: "t9", name: "Mine", code };
    expect(linkedTeam(hash, [saved])).toEqual(saved);
    expect(linkedTeam("#t=1", [])).toBeNull();
    expect(linkedTeam(`#t=${encodeTeam(team(["barrier-ward"]))}`, [])).toBeNull();

    const { doc, setup, options } = setupDialog(memory(), linked);
    setup.open(true);
    expect(options("first-team")).toEqual(["Default team (rule 2.7)", "Pair (from the link)"]);
    expect(doc.querySelector<HTMLSelectElement>("#first-team")?.value).toBe("link");
    const game = resolveSetup(
      { ...DEFAULT, opponent: "human", teams: ["link", "default"] },
      () => 0,
      linked ? [linked] : [],
    );
    expect(sorted(game.north)).toEqual(sorted(formation));
  });
});
