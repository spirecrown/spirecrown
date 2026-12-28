// The setup module is not specified beyond "the new-game dialog and its stored choice", so the
// tests fix a small API:
//   loadSetup(storage: Pick<Storage, "getItem">): Setup
//   saveSetup(storage: Pick<Storage, "setItem">, setup: Setup): void
//   Setup = { opponent: "human" | "computer"; level: Level; side: "north" | "south" | "random";
//             teams: [string, string]; computerTeam: string; turnTimes: TurnTimes }
// A missing or malformed stored choice loads as the default, { computer, easy, random } with
// the default team on both sides, a prepared team at random for the computer, and no time limit
// at this screen.
import { readFileSync } from "node:fs";
import { COMPUTER_TEAMS } from "@spirecrown/engine";
import { JSDOM } from "jsdom";
import { PREPARED_TEAMS } from "../src/computer-teams";
import { TEAM_NAMES } from "../src/names";
import { encodeTeam, teamLink } from "../src/team-code";
import { saveTeams } from "../src/team-store";
import type { SavedTeam } from "../src/team-store";
import { describe, expect, it, vi } from "vitest";
import {
  arenasGame,
  createSetup,
  linkedSetup,
  linkedTeam,
  loadSetup,
  offeredTeams,
  resolveSetup,
  saveSetup,
} from "../src/setup";
import type { Setup, TurnTimes } from "../src/setup";
import { lasts, siteStorage } from "../src/storage";
import { DEFAULT_TEAM, fakeStorage, memory, sorted, team } from "./helpers";

const TURN_TIMES: TurnTimes = { computer: "off", human: "off", online: "standard" };

const DEFAULT: Setup = {
  opponent: "computer",
  level: "easy",
  side: "random",
  teams: ["default", "default"],
  computerTeam: "random",
  turnTimes: TURN_TIMES,
};

/** The same choice with Long turns online, as the arenas and the online game share them. */
const LONG: Setup = { ...DEFAULT, turnTimes: { ...TURN_TIMES, online: "long" } };

describe("setup: the new-game dialog's stored choice", () => {
  // Plan: the setup dialog stores and restores its choice.
  it("setup: a saved choice loads back as it was saved", () => {
    const storage = memory();
    for (const setup of [
      {
        opponent: "human",
        level: "hard",
        side: "north",
        teams: ["default", "default"],
        computerTeam: "random",
        turnTimes: { computer: "long", human: "standard", online: "long" },
      },
      {
        opponent: "computer",
        level: "easy",
        side: "south",
        teams: ["a1", "b2"],
        computerTeam: "prepared:firebrand",
        turnTimes: TURN_TIMES,
      },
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

  // Plan (opponent-search): a new visitor meets the play that was Normal, now called Easy.
  it("setup: nothing stored starts a game against the computer on Easy", () => {
    expect(loadSetup(memory()).level).toBe("easy");
    const { doc, setup } = setupDialog(memory());
    setup.open(true);
    const checked = doc.querySelector<HTMLInputElement>('input[name="level"]:checked');
    expect(checked?.value).toBe("easy");
  });

  // Plan (opponent-search): Beginner is a level a stored choice can name.
  it("setup: a stored level of beginner loads and starts at Beginner", () => {
    const stored = JSON.stringify({ opponent: "computer", level: "beginner", side: "north" });
    const loaded = loadSetup({ getItem: () => stored });
    expect(loaded.level).toBe("beginner");
    expect(resolveSetup(loaded, () => 0, []).level).toBe("beginner");
  });

  // Ratings plan, test 59: the arenas' choice of a rated or a casual game is stored beside its
  // turn time, and a choice stored before ratings has none.
  it("the stored setup keeps the arenas' rated choice", () => {
    const storage = memory();
    for (const rated of [true, false]) {
      const setup: Setup = { ...DEFAULT, rated };
      saveSetup(storage, setup);
      expect(loadSetup(storage)).toEqual(setup);
    }
    saveSetup(storage, LONG);
    expect(loadSetup(storage)).not.toHaveProperty("rated");

    // Anything but true or false is dropped, and the rest of the choice is kept.
    for (const rated of ["yes", 1, null]) {
      const stored = JSON.stringify({ ...LONG, rated });
      expect(loadSetup({ getItem: () => stored }), String(rated)).toEqual(LONG);
    }
  });

  // The arenas open on Rated, Standard turns until the player chooses another game.
  it("the arenas' game is the stored choice, or Rated, Standard turns", () => {
    expect(arenasGame(DEFAULT)).toEqual({ turnTime: "standard", rated: true });
    expect(arenasGame({ ...LONG, rated: false })).toEqual({
      turnTime: "long",
      rated: false,
    });
  });

  // The review: the new-game dialog saves Long turns and keeps the rated choice, and the pair it
  // made, rated Long turns, is a game the lobby refuses.
  it("Long turns chosen in the new-game dialog give the arenas casual Long turns", () => {
    for (const rated of [true, undefined]) {
      expect(arenasGame({ ...LONG, ...(rated && { rated }) })).toEqual({
        turnTime: "long",
        rated: false,
      });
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
      computerTeam: "random",
      turnTimes: TURN_TIMES,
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
        computerTeam: "random",
        turnTimes: TURN_TIMES,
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

  // Corrected for computer-teams: a computer's team at random is drawn from `random` too, so these
  // name the computer's team.
  it("setup: against the computer, the player takes the side chosen and the computer the other", () => {
    const easy: Setup = { ...DEFAULT, level: "easy", side: "north", computerTeam: "default" };
    expect(resolveSetup(easy, never, [])).toMatchObject({
      humans: ["north"],
      computer: "south",
      level: "easy",
    });
    const hard: Setup = { ...DEFAULT, level: "hard", side: "south", computerTeam: "default" };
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
  // Corrected for computer-teams: the computer's team is `computerTeam` now, not the second team.
  it("setup: against the computer the first team is on the player's side, North or South", () => {
    const north: Setup = {
      ...DEFAULT,
      side: "north",
      teams: ["mine", "default"],
      computerTeam: "hers",
    };
    expect(formations(north)).toEqual({ north: mine, south: hers });
    const south: Setup = { ...north, side: "south" };
    expect(formations(south)).toEqual({ north: hers, south: mine });
  });

  it("setup: against the computer on a random side the first team goes where the draw puts the player", () => {
    const setup: Setup = {
      ...DEFAULT,
      side: "random",
      teams: ["mine", "default"],
      computerTeam: "hers",
    };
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
  const stored: Setup = {
    opponent: "human",
    level: "hard",
    side: "north",
    teams: ["a1", "b2"],
    computerTeam: "prepared:firebrand",
    turnTimes: { computer: "long", human: "standard", online: "long" },
  };

  // Storefront plan: the address's opponent, level, and side fill in the dialog. Settings plan:
  // the turn time stays out of the address, so each opponent keeps its remembered one.
  it("setup: a link's opponent, level, and side lay over the stored choice", () => {
    expect(linkedSetup("?opponent=computer&level=easy&side=south", stored)).toEqual({
      setup: { ...stored, opponent: "computer", level: "easy", side: "south" },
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

/** The twelve prepared teams' names, in COMPUTER_TEAMS's order. */
const PREPARED_NAMES = COMPUTER_TEAMS.map((each) => TEAM_NAMES[each.id]);

/**
 * play.html's new-game dialog, with showModal and close as jsdom lacks them, a `start` spy, and
 * `random` for the computer's draws.
 */
function setupDialog(
  storage: ReturnType<typeof memory>,
  linked: SavedTeam | null = null,
  random: () => number = () => 0,
) {
  const html = readFileSync(new URL("../play.html", import.meta.url), "utf8");
  const { window } = new JSDOM(html);
  const doc = window.document;
  const dialog = doc.querySelector<HTMLDialogElement>("dialog#setup");
  const form = dialog?.querySelector("form");
  if (!dialog || !form) throw new Error("play.html has no setup dialog");
  dialog.showModal = () => dialog.setAttribute("open", "");
  dialog.close = () => {
    dialog.removeAttribute("open");
    dialog.dispatchEvent(new window.Event("close"));
  };
  const start = vi.fn<(setup: Setup, room: string | null) => void>();
  // As play.ts does, the computer's last team is the one the last game started with.
  const last = () => start.mock.calls.at(-1)?.[0].computerTeam ?? null;
  const setup = createSetup(dialog, storage, start, { linked, random, last });
  const options = (id: string) =>
    [...doc.querySelectorAll(`#${id} option`)].map((option) => option.textContent);
  /** Chooses the value in the select, or checks the radio button, as the player would. */
  const choose = (name: string, value: string) => {
    (form.elements.namedItem(name) as HTMLSelectElement | RadioNodeList).value = value;
    form.dispatchEvent(new window.Event("change", { bubbles: true }));
  };
  /** Presses Start: the form submits, and its method="dialog" closes the dialog. */
  const submit = () => {
    form.dispatchEvent(new window.Event("submit", { cancelable: true }));
    dialog.close();
  };
  const text = (id: string) => doc.getElementById(id)?.textContent ?? null;
  return { doc, dialog, setup, options, start, choose, submit, text };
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

  // The dialog doesn't show the arenas' rated choice, so a game started from it keeps that choice.
  it("setup: a game started from the dialog keeps the arenas' rated choice", () => {
    const storage = memory();
    saveSetup(storage, { ...DEFAULT, rated: false });
    const { doc, dialog, setup } = setupDialog(storage);
    setup.open(true);
    dialog.dispatchEvent(new (doc.defaultView?.Event ?? Event)("close"));
    expect(loadSetup(storage).rated).toBe(false);
  });

  // Review: an empty name made a blank option.
  it("setup: a saved team with an empty name is offered as Untitled team", () => {
    const storage = memory();
    saveTeams(storage, [{ id: "t1", name: "   ", code: encodeTeam(DEFAULT_TEAM) }]);
    const { setup, options } = setupDialog(storage);
    setup.open(true);
    // Corrected for computer-teams: every team select now lists the prepared teams last.
    expect(options("first-team")).toEqual([
      "Default team (rule 2.7)",
      "Untitled team",
      ...PREPARED_NAMES,
    ]);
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
  it("setup: a /play link's team is offered and chosen first, as the saved team with its code", () => {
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
    // Corrected for computer-teams: every team select now lists the prepared teams last.
    expect(options("first-team")).toEqual([
      "Default team (rule 2.7)",
      "Pair (from the link)",
      ...PREPARED_NAMES,
    ]);
    expect(doc.querySelector<HTMLSelectElement>("#first-team")?.value).toBe("link");
    const game = resolveSetup(
      { ...DEFAULT, opponent: "human", teams: ["link", "default"] },
      () => 0,
      linked ? [linked] : [],
    );
    expect(sorted(game.north)).toEqual(sorted(formation));
  });
});

describe("setup: turn times", () => {
  it("setup: turn times default to none at this screen and Standard online", () => {
    expect(loadSetup(memory()).turnTimes).toEqual({
      computer: "off",
      human: "off",
      online: "standard",
    });
  });

  it("setup: an old stored turn time becomes the online one", () => {
    const stored = JSON.stringify({ ...DEFAULT, turnTimes: undefined, turnTime: "long" });
    expect(loadSetup({ getItem: () => stored }).turnTimes).toEqual({
      ...TURN_TIMES,
      online: "long",
    });
  });

  it("setup: No time limit is never kept for online", () => {
    const stored = JSON.stringify({ ...DEFAULT, turnTimes: { ...TURN_TIMES, online: "off" } });
    expect(loadSetup({ getItem: () => stored }).turnTimes.online).toBe("standard");
  });

  it("setup: the game a choice starts carries its opponent's turn time", () => {
    const computer: Setup = { ...DEFAULT, side: "north" };
    expect(resolveSetup(computer, () => 0, []).turnTime).toBe("off");
    const human: Setup = {
      ...DEFAULT,
      opponent: "human",
      turnTimes: { ...TURN_TIMES, human: "long" },
    };
    expect(resolveSetup(human, () => 0, []).turnTime).toBe("long");
  });

  it("setup: the turn time shown follows the opponent chosen", () => {
    const storage = memory();
    const { doc, dialog, setup } = setupDialog(storage);
    setup.open(true);
    const radio = (name: string, value: string) => {
      const found = doc.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`);
      if (!found) throw new Error(`no ${name} ${value}`);
      return found;
    };
    const pick = (name: string, value: string) => radio(name, value).click();
    const checked = () =>
      doc.querySelector<HTMLInputElement>('input[name="turn-time"]:checked')?.value;
    const offLabel = radio("turn-time", "off").closest("label");

    expect(checked()).toBe("off");
    pick("opponent", "online");
    expect(checked()).toBe("standard");
    expect(offLabel?.hidden).toBe(true);
    pick("opponent", "human");
    expect(offLabel?.hidden).toBe(false);
    pick("turn-time", "long");
    pick("opponent", "computer");
    expect(checked()).toBe("off");
    pick("opponent", "human");
    expect(checked()).toBe("long");

    // Start, then the close that a form with method="dialog" makes.
    dialog.querySelector("form")?.requestSubmit();
    dialog.close();
    expect(loadSetup(storage).turnTimes).toEqual({
      computer: "off",
      human: "long",
      online: "standard",
    });
  });

  // Review: `.form-dialog label { display: flex }` beat the browser's own `[hidden]` rule, so No
  // time limit stayed drawn and clickable for A friend online. jsdom draws nothing, so the test
  // asks the stylesheets whether any rule that matches the hidden label gives it a display.
  it("setup: no stylesheet draws the turn time hidden for A friend online", () => {
    const { doc, setup } = setupDialog(memory());
    const style = doc.createElement("style");
    style.textContent = ["style.css", "play.css"]
      .map((file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8"))
      .join("\n");
    doc.head.append(style);
    setup.open(true);
    doc.querySelector<HTMLInputElement>('input[name="opponent"][value="online"]')?.click();
    const off = doc.querySelector('input[name="turn-time"][value="off"]')?.closest("label");
    if (!off?.hidden) throw new Error("No time limit is not hidden for A friend online");

    const rules = (list: CSSRuleList): CSSStyleRule[] =>
      [...list].flatMap((rule) =>
        "selectorText" in rule
          ? [rule as CSSStyleRule]
          : "cssRules" in rule
            ? rules((rule as CSSGroupingRule).cssRules)
            : [],
      );
    const drawing = [...doc.styleSheets]
      .flatMap((sheet) => rules(sheet.cssRules))
      .filter((rule) => rule.style.display && rule.style.display !== "none")
      .filter((rule) => off.matches(rule.selectorText))
      .map((rule) => rule.selectorText);
    expect(drawing).toEqual([]);
  });
});

describe("setup: the computer's team", () => {
  const MINE: SavedTeam = { id: "t1", name: "Mine", code: encodeTeam(DEFAULT_TEAM.slice(0, 5)) };
  const FLANK_MARCH =
    "The computer brings Flank March: three Vanguards, a Longbow, a Shade, a Mender, two Flamecasters, a Mesmer, and a Hexer.";
  const SIEGE_LINE =
    "The computer brings Siege Line: three Vanguards, a Longbow, a Mender, two Flamecasters, a Hexer, a Boulder Titan, and a Granite Titan.";

  function prepared(id: string) {
    const found = PREPARED_TEAMS.find((each) => each.id === `prepared:${id}`);
    if (!found) throw new Error(`no prepared team ${id}`);
    return found;
  }

  /** A storage holding this setup, against the computer unless it says otherwise. */
  function stored(setup: Partial<Setup> = {}) {
    const storage = memory();
    saveSetup(storage, { ...DEFAULT, ...setup });
    return storage;
  }

  // Plan, test 20.
  it("setup: nothing stored has the computer bring a prepared team at random", () => {
    expect(loadSetup(memory()).computerTeam).toBe("random");
  });

  // Plan, test 21.
  it("setup: a choice stored before this row loads with the computer's team at random", () => {
    const old = { opponent: "computer", level: "hard", side: "north", teams: ["t1", "default"] };
    expect(loadSetup({ getItem: () => JSON.stringify(old) })).toEqual({
      ...old,
      computerTeam: "random",
      turnTimes: TURN_TIMES,
    });
  });

  // Plan, test 22.
  it("setup: the computer's select offers a team at random, the default team, your teams, and the prepared teams, in groups", () => {
    const storage = memory();
    saveTeams(storage, [MINE]);
    const { doc, setup, options } = setupDialog(storage);
    setup.open(true);
    expect(options("computer-team")).toEqual([
      "A prepared team at random",
      "Default team (rule 2.7)",
      "Mine",
      ...PREPARED_NAMES,
    ]);
    const groupOf = (label: string) =>
      [...doc.querySelectorAll("#computer-team optgroup")].find(
        (group) => group.getAttribute("label") === label,
      );
    expect([...(groupOf("Your teams")?.children ?? [])].map((each) => each.textContent)).toEqual([
      "Mine",
    ]);
    expect(
      [...(groupOf("Prepared teams")?.children ?? [])].map((each) => each.textContent),
    ).toEqual(PREPARED_NAMES);
  });

  // Plan, test 23.
  it("setup: the other team selects offer the default team, your teams, and the prepared teams, with nothing at random", () => {
    const { doc, setup } = setupDialog(memory());
    setup.open(true);
    for (const id of ["first-team", "second-team"]) {
      expect(doc.querySelector(`#${id} option[value="random"]`), id).toBeNull();
      const labels = [...doc.querySelectorAll(`#${id} optgroup`)].map((group) =>
        group.getAttribute("label"),
      );
      expect(labels, id).toEqual(["Prepared teams"]);
      expect(doc.querySelectorAll(`#${id} optgroup option`), id).toHaveLength(12);
    }
  });

  // Plan, test 24.
  it("setup: the dialog says which team the computer brings, drawn from the level chosen", () => {
    let draw = 0;
    const { setup, choose, text } = setupDialog(stored({ level: "easy" }), null, () => draw);
    setup.open(true);
    expect(text("computer-team-note")).toBe(FLANK_MARCH);
    choose("level", "hard");
    expect(text("computer-team-note")).toBe(
      "The computer brings Twin Menders: three Vanguards, a Longbow, two Menders, two Flamecasters, a Mesmer, and a Hexer.",
    );
    draw = 0.999;
    choose("level", "easy");
    expect(text("computer-team-note")).toBe(FLANK_MARCH);
  });

  // Plan, test 25.
  it("setup: the note on the computer's team is a polite live region that describes its select", () => {
    const { doc } = setupDialog(memory());
    const note = doc.getElementById("computer-team-note");
    expect(note?.getAttribute("aria-live")).toBe("polite");
    expect(note?.getAttribute("role")).toBeNull();
    expect(doc.getElementById("computer-team")?.getAttribute("aria-describedby")).toBe(
      "computer-team-note",
    );
  });

  // Plan, test 26.
  it("setup: Start hands over the team drawn, keeps the random choice, and the next opening draws another", () => {
    const storage = stored({ level: "easy" });
    const { setup, start, submit, text } = setupDialog(storage);
    setup.open(true);
    submit();
    expect(start).toHaveBeenCalledOnce();
    expect(start.mock.calls[0]?.[0].computerTeam).toBe("prepared:flank-march");
    expect(loadSetup(storage).computerTeam).toBe("random");
    setup.open(false);
    expect(text("computer-team-note")).toMatch(/^The computer brings Hexer Wall: /);
  });

  // Plan, test 27.
  it("setup: a prepared team chosen for the computer is the one it brings", () => {
    const { setup, start, choose, submit, text } = setupDialog(memory());
    setup.open(true);
    choose("computer-team", "prepared:siege-line");
    expect(text("computer-team-note")).toBe(SIEGE_LINE);
    submit();
    expect(start.mock.calls[0]?.[0].computerTeam).toBe("prepared:siege-line");
  });

  // Plan, test 28.
  it("setup: the default team or a saved team for the computer empties the note", () => {
    const storage = memory();
    saveTeams(storage, [MINE]);
    const { setup, start, choose, submit, text } = setupDialog(storage);
    for (const id of ["default", "t1"]) {
      setup.open(true);
      expect(text("computer-team-note")).not.toBe("");
      choose("computer-team", id);
      expect(text("computer-team-note"), id).toBe("");
      submit();
      expect(start.mock.calls.at(-1)?.[0].computerTeam, id).toBe(id);
      // The next opening starts from a team at random again.
      saveSetup(storage, { ...DEFAULT });
    }
  });

  // Plan, test 29.
  it("setup: a computer's team that is no longer saved gives way to a team at random, and the dialog says so", () => {
    const { doc, setup } = setupDialog(stored({ computerTeam: "t-gone" }));
    setup.open(true);
    expect(doc.querySelector<HTMLSelectElement>("#computer-team")?.value).toBe("random");
    expect(doc.getElementById("setup-note")?.textContent).toContain(
      "The computer's team chosen last time is no longer saved or breaks a rule, so it brings a prepared team at random.",
    );
  });

  // Plan, test 30.
  it("setup: against the computer, resolveSetup fields the computer's team and names it when it is prepared", () => {
    const offered = offeredTeams([], null);
    const drake: Setup = { ...DEFAULT, side: "north", computerTeam: "prepared:drake-rush" };
    const fielded = resolveSetup(drake, () => 0, offered);
    expect(fielded.south).toEqual(
      COMPUTER_TEAMS.find((each) => each.id === "drake-rush")?.formation,
    );
    expect(fielded.computerTeam).toEqual(prepared("drake-rush"));
    const plain = resolveSetup({ ...drake, computerTeam: "default" }, () => 0, offered);
    expect(sorted(plain.south)).toEqual(sorted(DEFAULT_TEAM));
    expect(plain.computerTeam).toBeNull();
  });

  // A game started without the dialog, as from a link with `start` or beside a waiting arena, still
  // draws the computer's team, never the one it fielded the game before.
  it("setup: resolveSetup draws a computer's team left to chance or gone from the level's teams, never the last", () => {
    const easy: Setup = { ...DEFAULT, level: "easy", side: "north" };
    const game = resolveSetup(easy, () => 0, []);
    expect(game.computerTeam).toEqual(prepared("flank-march"));
    expect(game.south).toEqual(prepared("flank-march").formation);
    const next = resolveSetup(easy, () => 0, [], "prepared:flank-march");
    expect(next.computerTeam).toEqual(prepared("hexer-wall"));
    // As in the dialog, a computer's team that is no longer saved gives way to one at random.
    const gone = resolveSetup({ ...easy, computerTeam: "t-gone" }, () => 0, []);
    expect(gone.computerTeam).toEqual(prepared("flank-march"));
  });

  // Plan, test 31.
  it("setup: at one screen the computer's team is not used", () => {
    const setup: Setup = {
      ...DEFAULT,
      opponent: "human",
      teams: ["prepared:firebrand", "default"],
      computerTeam: "prepared:drake-rush",
    };
    const game = resolveSetup(setup, () => 0, offeredTeams([], null));
    expect(sorted(game.north)).toEqual(
      sorted(COMPUTER_TEAMS.find((each) => each.id === "firebrand")?.formation ?? []),
    );
    expect(sorted(game.south)).toEqual(sorted(DEFAULT_TEAM));
    expect(game.computerTeam).toBeNull();
  });
});
