import { readFileSync } from "node:fs";
import { TEAMS_MAX } from "@spirecrown/protocol/sync";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { createFormationView } from "../src/formation-view";
import { STATS, UNIT_NAMES } from "../src/names";
import { Builder } from "../src/roster";
import { createRosterTable } from "../src/roster-table";
import { CODE_TYPES, encodeTeam } from "../src/team-code";
import { loadTeams, saveTeams, TEAMS_EVENT, TEAMS_KEY } from "../src/team-store";
import type { SavedTeam } from "../src/team-store";
import { builtPage, keptRoom, words } from "./dom-helpers";
import { DEFAULT_TEAM, memory, refusing } from "./helpers";
import { MINE, OTHER, PAIR, page, storedWith } from "./team-helpers";

const doc = builtPage("team.html");

function attr(selector: string, name: string): string | null | undefined {
  return doc.querySelector(selector)?.getAttribute(name);
}

describe("team.html", () => {
  it("team.html: the document has lang, a title naming Spirecrown, a description, and a viewport", () => {
    expect(doc.documentElement.getAttribute("lang")).toBe("en");
    expect(doc.title).toMatch(/Spirecrown/);
    expect(attr('meta[name="description"]', "content")?.trim()).toBeTruthy();
    expect(attr('meta[name="viewport"]', "content")).toBeTruthy();
  });

  // Plan: /team is a third Vite entry with noindex.
  it("team.html: the page asks search engines not to index it", () => {
    expect(attr('meta[name="robots"]', "content")).toBe("noindex");
  });

  it("team.html: a noscript line says Spirecrown needs JavaScript to build a team", () => {
    const text = words(doc.querySelector("noscript"));
    expect(text).toContain("Spirecrown needs JavaScript to build a team.");
  });

  it("team.html: the header links home and to /play", () => {
    expect(doc.querySelector('header a[href="/"]')).not.toBeNull();
    expect(doc.querySelector('header a[href="/play"]')).not.toBeNull();
  });

  // How-to-play plan: the header nav gains How to play after Play. The unit guide: then Units.
  // Arenas plan: Arenas after Play. The tutorial: Learn after Play. Replays plan: My games in
  // Teams' place, after Learn.
  it("team.html: the header links to Play, Learn, My games, Arenas, How to play, Units, Leaderboard, and the account, in that order", () => {
    const links = [...doc.querySelectorAll("header nav a")].map((link) => [
      link.textContent?.trim(),
      link.getAttribute("href"),
    ]);
    expect(links).toEqual([
      ["Play", "/play"],
      ["Learn", "/learn"],
      ["My games", "/games"],
      ["Arenas", "/play?arenas"],
      ["Tournaments", "/tournaments"],
      ["How to play", "/rules"],
      ["Units", "/units"],
      ["Leaderboard", "/leaderboard"],
      ["Sign in", "/account"],
    ]);
  });

  // Plan: team.html loads /src/start.ts, with data-page; start.ts imports the page's own module.
  it("team.html: the page loads start.ts alone, and names itself team in data-page", () => {
    const scripts = [...doc.querySelectorAll('script[type="module"]')];
    expect(scripts.map((s) => s.getAttribute("src"))).toEqual(["/src/start.ts"]);
    expect(doc.querySelectorAll("[data-page]")).toHaveLength(1);
    expect(attr("[data-page]", "data-page")).toBe("team");
  });

  // Plan: the loading line beside the <noscript>; start.ts shows "Loading the game…" in it
  // (role="status"), so without JavaScript only the noscript line shows, as today.
  it("team.html: a status line for start.ts sits beside the noscript line, empty until start.ts fills it", () => {
    const line = doc.querySelector('[role="status"]');
    expect(line).not.toBeNull();
    expect(line?.parentElement).toBe(doc.querySelector("noscript")?.parentElement);
    expect(line?.textContent?.trim()).toBe("");
  });
});

describe("team page: the roster", () => {
  const roster = createRosterTable(doc, new Builder([]), () => undefined);

  // The unit guide: the roster names its columns as the panel and How to play do.
  it("team page: the roster's columns are the STATS names, then Placed and Guide", () => {
    const headings = [...roster.element.querySelectorAll("thead th")].map((th) => th.textContent);
    expect(headings).toEqual(["Unit", ...STATS.map(({ name }) => name), "Placed", "Guide"]);
    const mire = roster.element.querySelector('button[data-type="mud-golem"]')?.closest("tr");
    expect(
      [...(mire?.querySelectorAll("td") ?? [])].map((td) => td.textContent).slice(0, 6),
    ).toEqual(["60", "20", "0", "0%", "5, by teleport", "2"]);
  });

  it("team page: each roster row links to its unit's entry, with the unit's name for screen readers", () => {
    const links = [...roster.element.querySelectorAll("tbody tr td:last-child a")];
    expect(links.map((link) => link.getAttribute("data-unit"))).toEqual(CODE_TYPES);
    expect(links[0]?.getAttribute("href")).toBe("/units#vanguard");
    for (const link of links) {
      const type = link.getAttribute("data-unit") as keyof typeof UNIT_NAMES;
      expect(link.textContent).toBe(`About the ${UNIT_NAMES[type].name}`);
      expect(link.querySelector(".visually-hidden")?.textContent).toBe(
        ` the ${UNIT_NAMES[type].name}`,
      );
    }
  });
});

describe("team.html: performance budgets", () => {
  const css = readFileSync(`${import.meta.dirname}/../src/team.css`, "utf8");

  // Performance budgets: on a phone the field and the roster, drawn once the rules load, pushed
  // the share section down 2,000 pixels (CLS 0.47 to 0.65 in Lighthouse).
  it("team.html: before the field is drawn its room is kept at the ratio of the field's viewBox", () => {
    expect(doc.querySelector("#in-hand + .field-space:empty")).not.toBeNull();
    const field = createFormationView(
      new JSDOM("").window.document,
      new Builder(DEFAULT_TEAM),
      () => {},
    );
    const [kept, drawn] = keptRoom(css, ".field-space", field.element);
    expect(kept).toHaveLength(2);
    expect(kept).toEqual(drawn);
  });

  // Review: the rooms were kept without JavaScript and after a failed start too, leaving blank
  // space above the Share section where no field or roster would come: a screen's height for the
  // roster, and then, in the second review, 362 pixels for the field.
  it("team.html: the field's room is kept only while it can still arrive", () => {
    expect(doc.querySelector('.team-main > .loading[role="status"]')).not.toBeNull();
    const arriving = String.raw`:not\(:has\(> \.loading\[role="alert"\]\)\)`;
    const scripted = String.raw`@media \(scripting: enabled\)\s*\{\s*`;
    expect(css).toMatch(
      new RegExp(
        scripted + String.raw`\.team-main${arriving} \.field-space:empty\s*\{[^}]*aspect-ratio`,
      ),
    );
    expect(css.match(/\.field-space:empty/g)).toHaveLength(1);
  });

  // The roster's hint, and then the field list's, drawn once the rules had loaded, were the largest
  // paint on a phone, 3.5 s in: the page holds the headings and hints, and the script draws only
  // the table and the list.
  it("team.html: the field list's heading and hint are in the page, describing the list", () => {
    const section = doc.querySelector("section#on-field");
    expect(section?.getAttribute("aria-labelledby")).toBe("on-field-heading");
    expect(section?.querySelector("h2#on-field-heading")?.textContent).toBe("On the field");
    expect(words(section?.querySelector("#on-field-keys"))).toBe(
      "The list is one Tab stop: the Up and Down arrows move between units.",
    );
    const field = createFormationView(doc, new Builder([]), () => {});
    expect(field.list.getAttribute("aria-describedby")).toBe("on-field-keys");
  });

  it("team.html: the roster's heading and hint are in the page, named by the table's region", () => {
    const section = doc.querySelector(".roster-section");
    expect(section?.querySelector("h2#roster-heading")?.textContent).toBe("Roster");
    expect(words(section?.querySelector(".hint"))).toBe(
      "Choose a unit, then a tile. It stays in hand for the next tile until you press Escape or choose it again. You can also drag a unit onto the field.",
    );
    expect(section?.querySelector(".hint + #roster:empty")).not.toBeNull();
    const roster = createRosterTable(doc, new Builder([]), () => undefined);
    expect(roster.element.getAttribute("aria-labelledby")).toBe("roster-heading");
  });
});

// The team page's part in account sync. Each test names the test of the account-sync plan it is.
describe("team page: account sync", () => {
  // Plan, test 44: a new team's id is 12 random bytes in base64url, so that two devices can't
  // make the same one.
  it("team page: a new team gets a random 16-character id", () => {
    const storage = memory();
    const view = page(storage);
    view.start("cleric");
    view.get("#new-team").click();
    view.start("scout");
    const ids = loadTeams(storage).map(({ id }) => id);
    expect(ids).toHaveLength(2);
    for (const id of ids) expect(id).toMatch(/^[\w-]{16}$/);
    expect(new Set(ids).size).toBe(2);
  });

  // Plan, test 45: `write` dispatches TEAMS_EVENT on the window after a write that went through.
  it("team page: a write tells the sync", () => {
    expect(TEAMS_EVENT).toBe("spirecrown:teams");
    const view = page(memory());
    let told = 0;
    view.win.addEventListener("spirecrown:teams", () => (told += 1));
    view.start("cleric");
    expect(told).toBe(1);
    view.rename("Menders");
    expect(told).toBe(2);
    view.get("#delete").click();
    view.answer("go");
    expect(told).toBe(3);

    // A write the browser refused tells nothing.
    const refused = page(refusing());
    refused.win.addEventListener(TEAMS_EVENT, () => (told += 1));
    refused.start("cleric");
    expect(told).toBe(3);
  });

  // Plan, test 46: `add` refuses when the device has TEAMS_MAX teams, and the status says why.
  it("team page: the 101st team isn't saved, and the status says why", () => {
    expect(TEAMS_MAX).toBe(100);
    const full: SavedTeam[] = Array.from({ length: TEAMS_MAX }, (_v, each) => ({
      id: `t${each}`,
      name: `Team ${each + 1}`,
      code: encodeTeam(DEFAULT_TEAM),
    }));
    const storage = storedWith(...full);
    // A team from a link waits for Save.
    const view = page(storage, `#${new URLSearchParams({ t: encodeTeam(PAIR) }).toString()}`);
    view.get("#save").click();
    const words = "You have 100 teams, the most you can keep. Delete one to save this team.";
    expect(loadTeams(storage)).toEqual(full);
    expect(view.text("#status")).toBe(words);
    expect(view.text("#announcer")).toContain(words);
    expect(view.get("#save").hidden).toBe(false);
  });

  // Plan, test 47: the `storage` handler says a deleted open team was deleted; otherwise, when
  // the list's ids, names, or codes differ from before, that the saved teams changed. The two
  // are never both said.
  it("team page: a list changed elsewhere is announced", () => {
    const rush: SavedTeam = { ...MINE, name: "Rush" };
    const storage = storedWith(rush);
    const view = page(storage);
    /** Another tab, or a sync, stores these teams and raises the event. */
    const elsewhere = (teams: SavedTeam[]) => {
      saveTeams(storage, teams);
      view.win.dispatchEvent(new view.win.StorageEvent("storage", { key: TEAMS_KEY }));
    };
    const changed = "Your saved teams changed in another tab or on another device.";

    elsewhere([rush, OTHER]);
    expect(view.text("#announcer")).toContain(changed);
    expect(view.saved()).toHaveLength(2);

    // An event that changed nothing isn't said; a new name is.
    const said = view.text("#announcer");
    elsewhere([rush, OTHER]);
    expect(view.text("#announcer")).toBe(said);
    const other = { ...OTHER, name: "Other, renamed" };
    elsewhere([rush, other]);
    expect(view.text("#announcer")).not.toBe(said);
    expect(view.text("#announcer")).toContain(changed);

    elsewhere([other]);
    expect(view.text("#announcer")).toContain(
      "Rush was deleted in another tab or on another device.",
    );
    expect(view.text("#announcer")).not.toContain("Your saved teams changed");
  });

  // The open team changed elsewhere is opened as it is now, so that the next edit here starts from
  // that change and doesn't put the old team back.
  it("team page: the open team changed elsewhere is opened as it is now", () => {
    const rush: SavedTeam = { ...MINE, name: "Rush" };
    const storage = storedWith(rush, OTHER);
    const view = page(storage);
    const rebuilt = { ...rush, name: "Rush 2", code: encodeTeam(PAIR) };
    saveTeams(storage, [rebuilt, OTHER]);
    view.win.dispatchEvent(new view.win.StorageEvent("storage", { key: TEAMS_KEY }));
    expect(view.get<HTMLInputElement>("#team-name").value).toBe("Rush 2");
    expect(view.get<HTMLInputElement>("#share-code").value).toBe(encodeTeam(PAIR));
    expect(view.text("#announcer")).toContain(
      "Rush 2 changed in another tab or on another device.",
    );

    view.rename("Rush 3");
    expect(loadTeams(storage)).toEqual([{ ...rebuilt, name: "Rush 3" }, OTHER]);
  });
});
