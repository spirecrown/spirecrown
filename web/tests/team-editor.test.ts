import { readFileSync } from "node:fs";
import type { Placement, UnitType } from "@spirecrown/engine";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { find } from "../src/dom";
import { UNIT_NAMES } from "../src/names";
import { holdUpdates } from "../src/offline";
import { siteStorage } from "../src/storage";
import type { Store } from "../src/storage";
import { encodeTeam, teamLink } from "../src/team-code";
import { createTeamPage } from "../src/team-page";
import { loadTeams, saveTeams, TEAMS_KEY } from "../src/team-store";
import type { SavedTeam } from "../src/team-store";
import { createSettings } from "../src/settings";
import { wireSettings } from "../src/settings-dialog";
import { DEFAULT_TEAM, memory, refusing, team } from "./helpers";

// The update bar's hold, which the tests read: whether the page has changes a reload would lose.
vi.mock("../src/offline", () => ({ holdUpdates: vi.fn(() => vi.fn()) }));

const HTML = readFileSync(new URL("../team.html", import.meta.url), "utf8");

/** Four Vanguards: it breaks rule 2.5. */
const OVER: Placement[] = team(["knight", "knight", "knight", "knight", "cleric"]);
const PAIR: Placement[] = team(["knight", "cleric"]);

/**
 * team.html opened at `hash` on `storage`, from `origin`, with the dialog methods jsdom lacks, and
 * the pages the page left for.
 */
function page(storage: Store, hash = "", origin = "http://localhost") {
  const dom = new JSDOM(HTML, { url: `${origin}/team.html${hash}` });
  const win = dom.window;
  const doc = win.document;
  const dialog = Object.getPrototypeOf(doc.createElement("dialog")) as HTMLDialogElement;
  dialog.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  dialog.close = function (this: HTMLDialogElement, value?: string) {
    if (value !== undefined) this.returnValue = value;
    this.removeAttribute("open");
    this.dispatchEvent(new win.Event("close"));
  };
  const left: string[] = [];
  createTeamPage(win as unknown as typeof window, storage, (url) => left.push(url));
  const get = <E extends HTMLElement>(selector: string) => find<E>(doc, selector);
  const text = (selector: string) => get(selector).textContent ?? "";
  const rename = (name: string) => {
    get<HTMLInputElement>("#team-name").value = name;
    get("#team-name").dispatchEvent(new win.Event("input"));
  };
  const answer = (value: "keep" | "go") => get<HTMLDialogElement>("#confirm").close(value);
  const saved = () => [...doc.querySelectorAll<HTMLElement>("#saved-list [data-id]")];
  /** Clears the field and places one unit, as a person would: a roster button, then a tile. */
  const start = (type: string, tile = "c1") => {
    get("#clear").click();
    get(`#roster button[data-type="${type}"]`).click();
    get(`[role="gridcell"][data-tile="${tile}"]`).dispatchEvent(
      new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  };
  return { win, doc, get, text, rename, answer, saved, start, left };
}

function storedWith(...teams: SavedTeam[]) {
  const storage = memory();
  saveTeams(storage, teams);
  return storage;
}

const MINE: SavedTeam = { id: "t1", name: "Mine", code: encodeTeam(DEFAULT_TEAM) };
const OTHER: SavedTeam = { id: "t2", name: "Other", code: encodeTeam(PAIR) };

describe("team page: review fixes", () => {
  // Review 1: a second tab erased the teams another tab saved.
  it("team page: two tabs on one storage keep each other's teams", () => {
    const storage = memory();
    const one = page(storage);
    const two = page(storage);
    one.start("cleric");
    two.start("scout");
    expect(loadTeams(storage)).toHaveLength(2);
    two.get("#delete").click();
    two.answer("go");
    expect(loadTeams(storage)).toHaveLength(1);
  });

  it("team page: a storage event from another tab refreshes the list", () => {
    const storage = storedWith(MINE);
    const view = page(storage);
    saveTeams(storage, [MINE, OTHER]);
    view.win.dispatchEvent(new view.win.StorageEvent("storage", { key: TEAMS_KEY }));
    expect(view.saved().map((button) => button.dataset["id"])).toEqual(["t1", "t2"]);
  });

  it("team page: a team deleted in another tab stays open, saved again only by Save", () => {
    const storage = storedWith(MINE, OTHER);
    const view = page(storage);
    saveTeams(storage, [OTHER]);
    view.win.dispatchEvent(new view.win.StorageEvent("storage", { key: TEAMS_KEY }));
    expect(view.text("#announcer")).toMatch(/Mine was deleted in another tab/);
    expect(view.get("#save").hidden).toBe(false);
    view.get("#save").click();
    expect(loadTeams(storage).map((saved) => saved.name)).toEqual(["Other", "Mine"]);
  });

  // Review 2: storage that doesn't last, or refuses, passed silently.
  it("team page: when the browser blocks storage, the status says nothing is kept", () => {
    const blocked = siteStorage(() => {
      throw new Error("SecurityError");
    });
    const view = page(blocked);
    view.start("cleric");
    expect(view.text("#status")).toMatch(/Couldn't save on this device/);
  });

  it("team page: a refused save leaves the team out of the list, with Save still offered", () => {
    const view = page(refusing());
    view.start("cleric");
    view.get("#save").click();
    expect(view.saved()).toHaveLength(0);
    expect(view.get("#save").hidden).toBe(false);
    expect(view.text("#announcer")).toMatch(/Couldn't save on this device/);
  });

  it("team page: Play hands the team to /play in a link, whether or not it was saved", () => {
    const view = page(refusing());
    view.get("#play").click();
    const code = encodeTeam(DEFAULT_TEAM);
    expect(view.left).toEqual([teamLink(code, "Team 1", "play")]);
    // The team stays in this page's address, for the Back button.
    expect(view.win.location.hash).toBe(new URL(teamLink(code, "Team 1"), "http://x").hash);
  });

  // Review 3: opening another team forgot a refused save, and a refused delete looked done.
  it("team page: a refused save is still reported after opening another team", () => {
    const view = page(refusing(storedWith(MINE, OTHER)));
    view.rename("Renamed");
    view.saved()[1]?.click();
    expect(view.text("#status")).toMatch(/Couldn't save on this device/);
  });

  it("team page: a refused delete says so and keeps the team", () => {
    const view = page(refusing(storedWith(MINE, OTHER)));
    view.get("#delete").click();
    view.answer("go");
    expect(view.text("#announcer")).toBe("Couldn't delete Mine on this device.");
    expect(view.saved().map((button) => button.dataset["id"])).toEqual(["t1", "t2"]);
    expect(view.get<HTMLInputElement>("#team-name").value).toBe("Mine");
  });

  // Review 4: renaming a saved team that breaks a rule was lost.
  it("team page: renaming a saved team that breaks a rule stores the name with its stored code", () => {
    const broken: SavedTeam = { id: "t3", name: "Too many", code: encodeTeam(OVER) };
    const storage = storedWith(broken);
    const view = page(storage);
    expect(view.text("#status")).toMatch(/^Not saved/);
    view.rename("Still too many");
    expect(loadTeams(storage)).toEqual([{ ...broken, name: "Still too many" }]);
  });

  // Review 5: the focus fell to the page.
  it("team page: Save moves the focus to the saved team's button", () => {
    const view = page(memory(), `#${new URLSearchParams({ t: encodeTeam(PAIR) }).toString()}`);
    view.get("#save").focus();
    view.get("#save").click();
    expect(view.get("#save").hidden).toBe(true);
    expect(view.doc.activeElement).toBe(view.saved()[0]);
  });

  it("team page: a saved team's button keeps the focus when the list is drawn again", () => {
    const storage = storedWith(MINE, OTHER);
    const view = page(storage);
    view.saved()[1]?.focus();
    view.win.dispatchEvent(new view.win.StorageEvent("storage", { key: TEAMS_KEY }));
    expect(view.doc.activeElement).toBe(view.saved()[1]);
  });

  // Review 6: names are trimmed and capped on every path.
  it("team page: a name from a link is trimmed and cut to 40 characters", () => {
    const name = ` ${"x".repeat(60)} `;
    const hash = new URL(teamLink(encodeTeam(PAIR), name), "http://x").hash;
    const view = page(memory(), hash);
    expect(view.get<HTMLInputElement>("#team-name").value).toBe("x".repeat(40));
  });

  it("team page: a saved name is trimmed and cut to 40 characters", () => {
    const storage = storedWith(MINE);
    const view = page(storage);
    view.rename(`  ${"y".repeat(50)}  `);
    expect(loadTeams(storage)[0]?.name).toBe("y".repeat(40));
  });

  // Review 7: storage in a form this version doesn't know is left alone.
  it("team page: teams stored in an unknown form are never written over", () => {
    const storage = memory();
    const later = JSON.stringify({ version: 2, teams: [{ id: "a" }] });
    storage.setItem(TEAMS_KEY, later);
    const view = page(storage);
    view.start("cleric");
    expect(storage.getItem(TEAMS_KEY)).toBe(later);
    expect(view.text("#status")).toMatch(/Couldn't save on this device/);
  });

  // Review 10: the live region didn't repeat identical words.
  it("team page: the same message twice is announced twice", () => {
    const view = page(memory());
    view.get("#undo").click();
    const first = view.text("#announcer");
    view.get("#undo").click();
    const second = view.text("#announcer");
    expect(first.trim()).toBe("Nothing to undo.");
    expect(second.trim()).toBe("Nothing to undo.");
    expect(second).not.toBe(first);
  });

  // Review 11: a bad hash was silent, and a hashchange replaced unsaved work without asking.
  it("team page: a bad team link on load opens the first team and says it isn't a code", () => {
    const view = page(storedWith(MINE), "#t=1");
    expect(view.text("#open-error")).toBe("That isn't a Spirecrown team code.");
    expect(view.get<HTMLInputElement>("#team-name").value).toBe("Mine");
  });

  it("team page: a bad team link on hashchange says it isn't a code", () => {
    const view = page(storedWith(MINE));
    view.win.location.hash = "#t=ZZZZ";
    view.win.dispatchEvent(new view.win.HashChangeEvent("hashchange"));
    expect(view.text("#open-error")).toBe("That isn't a Spirecrown team code.");
  });

  it("team page: a link replacing unsaved changes asks first", () => {
    const view = page(storedWith(MINE));
    // An empty field breaks rule 2.3, so the change can't be stored.
    view.get("#clear").click();
    const hash = new URL(teamLink(encodeTeam(PAIR), "Pair"), "http://x").hash;
    view.win.location.hash = hash;
    view.win.dispatchEvent(new view.win.HashChangeEvent("hashchange"));
    expect(view.get("#confirm").hasAttribute("open")).toBe(true);
    expect(view.text("#confirm-heading")).toBe("Open Pair?");
    view.answer("keep");
    expect(view.get<HTMLInputElement>("#team-name").value).toBe("Mine");
    expect(view.win.location.hash).toBe("");

    view.win.location.hash = hash;
    view.win.dispatchEvent(new view.win.HashChangeEvent("hashchange"));
    view.answer("go");
    expect(view.get<HTMLInputElement>("#team-name").value).toBe("Pair");
  });

  // Offline review: the update bar's Update reloaded at once and lost a team's unsaved changes.
  it("team page: the update bar waits while the team has changes that aren't saved", () => {
    const view = page(storedWith(MINE));
    const held = vi.mocked(holdUpdates).mock;
    const unsaved = held.lastCall?.[0];
    const recheck = vi.mocked(held.results.at(-1)?.value as () => void);
    expect(unsaved?.()).toBe(false);
    // An empty field breaks rule 2.3, so the change can't be stored.
    view.get("#clear").click();
    expect(unsaved?.()).toBe(true);
    recheck.mockClear();
    view.get("#undo").click();
    expect(unsaved?.()).toBe(false);
    expect(recheck).toHaveBeenCalled();
  });

  // Review 12: an id with a quote broke the focus selector.
  it("team page: a saved team whose id has quotes keeps the focus through a redraw", () => {
    const odd: SavedTeam = { ...MINE, id: 'a"] b' };
    const view = page(storedWith(odd, OTHER));
    view.saved()[0]?.focus();
    view.win.dispatchEvent(new view.win.StorageEvent("storage", { key: TEAMS_KEY }));
    expect(view.doc.activeElement).toBe(view.saved()[0]);
  });
});

describe("team page: accessibility review", () => {
  // Review: the unit in hand is shown as text near the field.
  it("team page: the unit in hand is written beside the field", () => {
    const view = page(memory());
    expect(view.doc.querySelector('#in-hand + .field-space > svg[role="grid"]')).not.toBeNull();
    expect(view.text("#in-hand")).toBe("Nothing in hand.");
    view.get('#roster button[data-type="cleric"]').click();
    expect(view.text("#in-hand")).toBe("In hand: Mender, from the roster.");
  });

  // How-to-play plan: the page's keys stand aside while any dialog is open, not only its own.
  it("team page: Ctrl Z does nothing while a dialog is open", () => {
    const view = page(memory());
    view.start("cleric");
    const placed = () => view.get('[data-tile="c1"] .piece').childElementCount;
    const undo = () =>
      view.doc.body.dispatchEvent(
        new view.win.KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }),
      );
    const dialog = view.doc.createElement("dialog");
    view.doc.body.append(dialog);
    dialog.showModal();
    undo();
    expect(placed()).toBe(1);
    dialog.close();
    undo();
    expect(placed()).toBe(0);
  });

  // Review: a quick way from the field back to the roster.
  it("team page: R in the field puts the focus on the unit last chosen in the roster", () => {
    const view = page(memory());
    const mender = view.get('#roster button[data-type="cleric"]');
    mender.click();
    const cell = view.get('[role="gridcell"][data-tile="c1"]');
    cell.focus();
    cell.dispatchEvent(new view.win.KeyboardEvent("keydown", { key: "r", bubbles: true }));
    expect(view.doc.activeElement).toBe(mender);
    expect(view.get('[role="grid"]').getAttribute("aria-describedby")).toBe("field-keys");
    expect(view.text("#field-keys")).toMatch(/R goes back to the roster/);
  });
});

// The desktop app serves team.html from its own origin, which a friend can't open.
describe("team page: in the desktop app", () => {
  it.each(["tauri://localhost", "http://tauri.localhost"])(
    "team page: from %s the share link is on spirecrown.com, and Play stays in the app",
    (origin) => {
      const view = page(memory(), "", origin);
      const code = encodeTeam(DEFAULT_TEAM);
      const link = view.get<HTMLInputElement>("#share-link").value;
      expect(link.startsWith("https://spirecrown.com/team#")).toBe(true);
      expect(link).toBe(`https://spirecrown.com${teamLink(code, "Team 1")}`);
      view.get("#play").click();
      expect(view.left).toEqual([teamLink(code, "Team 1", "play")]);
    },
  );
});

describe("team page: settings", () => {
  // Settings plan, test 50: the keys are ignored while any dialog is open.
  it("team page: Ctrl Z does nothing while the Settings dialog is open", () => {
    const view = page(memory());
    view.start("knight");
    const code = view.get<HTMLInputElement>("#share-code").value;
    const settings = createSettings(memory(), view.win as unknown as typeof window);
    wireSettings(view.doc, settings);
    view.get(".settings-open").click();
    expect(view.get<HTMLDialogElement>("dialog.settings").open).toBe(true);
    const undo = () =>
      view.doc.body.dispatchEvent(
        new view.win.KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }),
      );
    undo();
    expect(view.get<HTMLInputElement>("#share-code").value).toBe(code);
    view.get<HTMLDialogElement>("dialog.settings").close();
    undo();
    expect(view.get<HTMLInputElement>("#share-code").value).not.toBe(code);
  });
});

describe("team page: figures", () => {
  // Unit-figures plan, test 23.
  it("team page: the roster shows each unit's figure", () => {
    const view = page(memory());
    const picks = [...view.doc.querySelectorAll<HTMLButtonElement>("#roster button.pick")];
    expect(picks.length).toBeGreaterThan(0);
    for (const pick of picks) {
      const type = pick.dataset["type"] ?? "";
      const swatch = pick.querySelector("svg.figure-swatch");
      expect(swatch?.getAttribute("aria-hidden"), type).toBe("true");
      expect(swatch?.querySelector("use")?.getAttribute("href"), type).toBe(
        `#figure-${type}-front`,
      );
      expect(pick.textContent?.trim(), type).toBe(UNIT_NAMES[type as UnitType].name);
    }
  });

  // Unit-figures plan, test 24.
  it("team page: choosing two-letter marks in Settings redraws the roster and the field at once", () => {
    const storage = memory();
    const view = page(storage);
    createSettings(storage, view.win as unknown as typeof window).set("look", "letters");
    for (const pick of view.doc.querySelectorAll<HTMLButtonElement>("#roster button.pick")) {
      const type = pick.dataset["type"] as UnitType;
      expect(pick.querySelector(".swatch .glyph")?.textContent, type).toBe(UNIT_NAMES[type].glyph);
    }
    const placed = [...view.doc.querySelectorAll('[role="gridcell"] .token')];
    expect(placed).toHaveLength(DEFAULT_TEAM.length);
    for (const token of placed) {
      expect(token.querySelector(".glyph")).not.toBeNull();
      expect(token.querySelector("use")).toBeNull();
    }
  });
});
