// The team page for its tests: team.html in a jsdom window of its own, wired by createTeamPage,
// with what the tests press and read on it, and the teams they store.
import { readFileSync } from "node:fs";
import type { Placement } from "@spirecrown/engine";
import { JSDOM } from "jsdom";
import { find } from "../src/dom";
import type { Store } from "../src/storage";
import { encodeTeam } from "../src/team-code";
import { createTeamPage } from "../src/team-page";
import { saveTeams } from "../src/team-store";
import type { SavedTeam } from "../src/team-store";
import { DEFAULT_TEAM, memory, team } from "./helpers";

const HTML = readFileSync(new URL("../team.html", import.meta.url), "utf8");

export const PAIR: Placement[] = team(["knight", "cleric"]);

export const MINE: SavedTeam = { id: "t1", name: "Mine", code: encodeTeam(DEFAULT_TEAM) };
export const OTHER: SavedTeam = { id: "t2", name: "Other", code: encodeTeam(PAIR) };

/**
 * team.html opened at `hash` on `storage`, from `origin`, with the dialog methods jsdom lacks, and
 * the pages the page left for.
 */
export function page(storage: Store, hash = "", origin = "http://localhost") {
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

export function storedWith(...teams: SavedTeam[]) {
  const storage = memory();
  saveTeams(storage, teams);
  return storage;
}
