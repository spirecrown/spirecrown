// @vitest-environment jsdom
//
// My games, the page at /games, from the replays plan's interface (web/src/games-page.ts):
//   createGamesPage(win: Window, shelf: Promise<Shelf>, settings: DeviceSettings)
// One page with three views by its fragment: the list (none), a kept game (`#g=<id>`), and a
// link's game (`#r=…`). The games are kept on a shelf in memory, behind the store's own interface.
//
// The plan gives the page's words and not its markup, so the tests find its parts as a player
// does: a heading by its level and words, a link or a button by its words, a field by its label,
// the games as the items of the shown list, and what is said by the shown alerts and status
// lines. Whatever is hidden, or in a closed dialog, isn't there.
import { RULES_VERSION } from "@spirecrown/engine";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { KeptGame, Shelf } from "../src/game-store";
import { createGamesPage } from "../src/games-page";
import { linkedRecord, recordFileName, recordHash } from "../src/record-file";
import { createSettings } from "../src/settings";
import type { DeviceSettings } from "../src/settings";
import {
  browserHas,
  button,
  isShown,
  loadSheets,
  polyfillBlobStreams,
  polyfillDialogs,
  press,
  showPage,
  shownText,
} from "./dom-helpers";
import { HITS, KNIGHT, memory, memoryShelf, newMatch } from "./helpers";
import { easyGame, ENDED, EXAMPLE_TEXT, exampleGame, keptAs, recordOf } from "./record-helpers";

const LIST_TITLE = "My Spirecrown games";
const REPLAY_TITLE = "Replay of a Spirecrown game";
const KEPT_HERE =
  "Games are kept in this browser, on this device. Clearing this site's data deletes them, so download a game's file to keep it for good.";
const EMPTY = "No games yet. Every game you finish on this device will be kept here.";
const NO_STORAGE =
  "This browser isn't keeping data for this site, so no games are saved here. A game file or a replay link still opens.";
const NOT_KEPT = "That game isn't in My games on this device.";
const BROKEN_LINK = "This replay link is broken or incomplete. Ask for it again.";
const EARLIER =
  "This game was played under an earlier version of the rules, so it can't be replayed move by move. The board shows how it ended.";
const BROKEN = "This game's record couldn't be replayed. The board shows how it ended.";
const DID_NOT_WORK = "That didn't work. Reload the page and try again.";

const DAY = 24 * 60 * 60 * 1000;

/** The example game, played at one screen: South wins in 2 turns, after 5 commands. */
const EXAMPLE = keptAs(exampleGame(), { id: "example" });

/** A game against the computer at Hard, South at the screen, who gave up at once: 1 turn. */
function lostToComputer(): KeptGame {
  const { match } = newMatch(KNIGHT, KNIGHT, "north", HITS, ["south"]);
  match.surrender();
  return keptAs(match, { id: "computer", mode: "computer", level: "hard", side: "south" });
}

/** A whole game, as an online game is kept: under its commitment, with its seed. */
function playedOnline(): KeptGame {
  const commitment = "c0ffee".repeat(10) + "beef";
  return keptAs(easyGame(1), {
    id: commitment,
    mode: "online",
    side: "north",
    seed: "5eed".repeat(16),
    commitment,
  });
}

/** The date and time of a game, as the page writes them. */
function when(endedAt: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "short" }).format(
    endedAt,
  );
}

/**
 * The window and the document outlast the page a test puts in them, and a page listens on both.
 * This notes every listener added from now on; the function it returns takes them off again, so
 * that the next page is the only one that hears the address change.
 */
function trackListeners(): () => void {
  const spied = [window, document].map((target) => ({
    target,
    spy: vi.spyOn(target as EventTarget, "addEventListener"),
  }));
  return () => {
    for (const { target, spy } of spied) {
      for (const [type, listener, options] of spy.mock.calls) {
        if (listener) target.removeEventListener(type, listener, options);
      }
      spy.mockRestore();
    }
  };
}

let forget = (): void => undefined;

/**
 * Opens games.html at this fragment, on this shelf, with the settings as a new visitor has them.
 * Returns the settings, for a test to change.
 */
function open(hash: string, shelf: Shelf | Promise<Shelf> = memoryShelf()): DeviceSettings {
  forget();
  forget = trackListeners();
  showPage("games");
  polyfillDialogs();
  polyfillBlobStreams();
  history.replaceState(null, "", `/games${hash}`);
  const settings = createSettings(memory(), window);
  createGamesPage(window, Promise.resolve(shelf), settings);
  return settings;
}

/** The shown heading of this level with these words, which must be there. */
function heading(level: "h1" | "h2", name: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>(level)].find(
    (each) => isShown(each) && shownText(each) === name,
  );
  if (!found) throw new Error(`no ${level} reads "${name}"`);
  return found;
}

/** The shown link with these words, which must be there. */
function link(name: string): HTMLAnchorElement {
  const found = [...document.querySelectorAll("a")].find(
    (each) => isShown(each) && shownText(each) === name,
  );
  if (!found) throw new Error(`no link reads "${name}"`);
  return found;
}

/** The shown field with this label, which must be there. */
function field(name: string): HTMLInputElement {
  const label = [...document.querySelectorAll("label")].find(
    (each) => isShown(each) && shownText(each) === name,
  );
  const found = label?.control ?? document.querySelector(`input[aria-label="${name}"]`);
  if (!(found instanceof HTMLInputElement) || !isShown(found)) {
    throw new Error(`no field is labelled "${name}"`);
  }
  return found;
}

/** The games listed, top to bottom. */
function listed(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("main ol > li")].filter(
    (item) => isShown(item) && item.querySelector('a[href^="#g="]'),
  );
}

/** What the shown elements of this kind say, leaving out those that say nothing. */
function said(selector: string): string[] {
  return [...document.querySelectorAll(selector)]
    .filter((each) => isShown(each))
    .map((each) => shownText(each))
    .filter((words) => words !== "");
}

const alerts = () => said('[role="alert"]');
const statuses = () => said('[role="status"], [aria-live="polite"]');

/** Where the replay stands, as its slider says it. */
function position(): string | null {
  const [slider] = [...document.querySelectorAll('input[type="range"]')].filter(isShown);
  return slider?.getAttribute("aria-valuetext") ?? null;
}

/** The side the shown board is drawn from, as the grid's name says it. */
function boardName(): string | null {
  const [grid] = [...document.querySelectorAll('[role="grid"]')].filter(isShown);
  return grid?.getAttribute("aria-label") ?? null;
}

function fileOf(text: string, name = "game.txt"): File {
  return new File([text], name, { type: "text/plain" });
}

/** Chooses this file in "Open a game file", as the browser's file picker would. */
function choose(file: File): void {
  const input = field("Open a game file");
  const files = Object.assign([file], { item: (index: number) => (index === 0 ? file : null) });
  Object.defineProperty(input, "files", { configurable: true, value: files });
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

/** The delete dialog, open. */
function asked(): HTMLDialogElement {
  const found = document.querySelector<HTMLDialogElement>("dialog[open]");
  if (!found) throw new Error("no dialog is open");
  return found;
}

afterEach(() => {
  forget();
  forget = () => undefined;
  browserHas("clipboard", undefined);
  vi.restoreAllMocks();
});

describe("games page: the list", () => {
  // Replays plan, test 35: "three kept games: order by `endedAt`, link text `<heading>, <formatted
  // date>`, `href` `#g=<id>`, about lines with turn counts ("1 turn" for a one-turn game)." A
  // fourth, imported, gives the last of the four about lines. "Focus starts on the `h1`".
  it("games page: the list shows the games newest first, with their link and about line", async () => {
    const computer = { ...lostToComputer(), endedAt: ENDED + DAY };
    const online = { ...playedOnline(), endedAt: ENDED - DAY };
    const imported: KeptGame = {
      ...EXAMPLE,
      id: "imported",
      mode: "imported",
      endedAt: ENDED - 2 * DAY,
    };
    open("", memoryShelf([EXAMPLE, imported, computer, online]));
    await vi.waitFor(() => expect(listed()).toHaveLength(4));

    expect(document.title).toBe(LIST_TITLE);
    expect(document.activeElement).toBe(heading("h1", "My games"));
    expect(shownText()).toContain(KEPT_HERE);
    expect(shownText()).not.toContain(EMPTY);

    const links = listed().map((item) => item.querySelector("a"));
    expect(links.map((each) => each?.getAttribute("href"))).toEqual([
      "#g=computer",
      "#g=example",
      `#g=${online.id}`,
      "#g=imported",
    ]);
    expect(links.map((each) => shownText(each ?? undefined))).toEqual([
      `North wins, ${when(ENDED + DAY)}`,
      `South wins, ${when(ENDED)}`,
      `North wins, ${when(ENDED - DAY)}`,
      `South wins, ${when(ENDED - 2 * DAY)}`,
    ]);
    const turns = online.final.turn;
    expect(turns).toBeGreaterThan(2);
    expect(
      listed().map((item) =>
        shownText(item)
          .replace(shownText(item.querySelector("a") ?? undefined), "")
          .trim(),
      ),
    ).toEqual([
      "Against the computer (Hard), you as South. 1 turn.",
      "Two players at one screen. 2 turns.",
      `Online, you as North. ${turns} turns.`,
      "Imported. 2 turns.",
    ]);

    const file = field("Open a game file");
    expect(file.type).toBe("file");
    expect(file.accept).toBe(".txt,text/plain");
  });

  // Replays plan, test 36: "the exact empty text."
  it("games page: with no games, it says so", async () => {
    open("");
    await vi.waitFor(() => expect(shownText()).toContain(EMPTY));
    expect(listed()).toEqual([]);
    expect(shownText()).toContain(KEPT_HERE);
    expect(shownText()).not.toContain(NO_STORAGE);
    expect(document.title).toBe(LIST_TITLE);
  });

  // Replays plan, test 37: "a shelf promise that rejects: the exact text, no list; a file then
  // opens as a link's game, with no Keep button."
  it("games page: with no storage, it says so and still opens files", async () => {
    const refused = Promise.reject<Shelf>(new Error("This browser has no IndexedDB."));
    // The page's own handling is what is tested; this only keeps Node from reporting the promise.
    refused.catch(() => undefined);
    open("", refused);
    await vi.waitFor(() => expect(shownText()).toContain(NO_STORAGE));
    expect(shownText()).not.toContain(EMPTY);
    expect(listed()).toEqual([]);

    choose(fileOf(EXAMPLE_TEXT));
    await vi.waitFor(() => heading("h2", "South wins"));
    expect(document.title).toBe(REPLAY_TITLE);
    expect(shownText()).toContain("Opened from a link. 2 turns.");
    expect(position()).toBe("End, after command 5 of 5");
    expect(button("Keep in My games")).toBeUndefined();
    expect(button("Delete this game")).toBeUndefined();
    expect(link("Download the game file")).toBeDefined();
  });

  // Replays plan, test 39: "the exact alert."
  it("games page: a game that isn't kept shows the list and says so", async () => {
    open("#g=cleared-away", memoryShelf([EXAMPLE]));
    await vi.waitFor(() => expect(alerts()).toEqual([NOT_KEPT]));
    expect(listed()).toHaveLength(1);
    expect(document.title).toBe(LIST_TITLE);
    expect(position()).toBeNull();
  });
});

describe("games page: a kept game", () => {
  // Replays plan, test 38: "`#g=<id>`: title "Replay of a Spirecrown game", heading "North wins"
  // focused, about line with date; following "Back to My games" shows the list, title "My
  // Spirecrown games", focus on the `h1`." The viewer is "open at the end", and its board is
  // "drawn from the device's side".
  it("games page: a kept game opens in the viewer, titled, with the focus on its heading, and Back returns to the list", async () => {
    const game = lostToComputer();
    open("#g=computer", memoryShelf([game, EXAMPLE]));
    const result = await vi.waitFor(() => heading("h2", "North wins"));
    expect(document.title).toBe(REPLAY_TITLE);
    expect(document.activeElement).toBe(result);
    expect(shownText()).toContain(
      `Against the computer (Hard), you as South. ${when(game.endedAt)}.`,
    );
    expect(position()).toBe("End, after command 1 of 1");
    expect(boardName()).toBe("Board, seen from South's side");
    expect(listed()).toEqual([]);

    const back = link("Back to My games");
    expect(back.getAttribute("href")).toBe("#");
    expect(back.compareDocumentPosition(result) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    back.click();
    await vi.waitFor(() => expect(listed()).toHaveLength(2));
    expect(document.title).toBe(LIST_TITLE);
    expect(document.activeElement).toBe(heading("h1", "My games"));
    expect(position()).toBeNull();
    expect(alerts()).toEqual([]);
  });

  // "The board, drawn from the device's side (North for table and imported games)."
  it("games page: a game played at one screen is drawn from North's side", async () => {
    open("#g=example", memoryShelf([EXAMPLE]));
    await vi.waitFor(() => heading("h2", "South wins"));
    expect(shownText()).toContain(`Two players at one screen. ${when(ENDED)}.`);
    expect(boardName()).toBe("Board, seen from North's side");
  });

  // "Settings. Changing the look in Settings redraws the viewer's board at once."
  it("games page: changing the look in Settings redraws the replay's board at once", async () => {
    const settings = open("#g=example", memoryShelf([EXAMPLE]));
    await vi.waitFor(() => heading("h2", "South wins"));
    const cells = () =>
      [...document.querySelectorAll('[role="gridcell"]')].map((cell) =>
        cell.getAttribute("aria-label"),
      );
    const figures = cells();
    expect(figures).toHaveLength(109);

    settings.set("look", "letters");
    expect(cells()).not.toEqual(figures);
    expect(position()).toBe("End, after command 5 of 5");
    settings.set("look", "figures");
    expect(cells()).toEqual(figures);
  });

  // Replays plan, test 44: "the link's `download` is `recordFileName(endedAt)`, and the blob behind
  // `href` (through a stubbed `URL.createObjectURL`) holds `writeRecord(game)`." The name is
  // "`spirecrown-YYYY-MM-DD-HHMM.txt` in local time", and the file "a `text/plain` blob".
  it("games page: Download gives the game's file", async () => {
    const made: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      made.push(blob as Blob);
      return `blob:spirecrown-test/${made.length}`;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    open("#g=example", memoryShelf([EXAMPLE]));
    const download = await vi.waitFor(() => {
      const found = link("Download the game file");
      expect(found.getAttribute("href")).toMatch(/^blob:spirecrown-test\/\d+$/);
      return found;
    });

    const ended = new Date(ENDED);
    const two = (part: number) => String(part).padStart(2, "0");
    const day = `${ended.getFullYear()}-${two(ended.getMonth() + 1)}-${two(ended.getDate())}`;
    const name = `spirecrown-${day}-${two(ended.getHours())}${two(ended.getMinutes())}.txt`;
    expect(recordFileName(ENDED)).toBe(name);
    expect(download.getAttribute("download")).toBe(name);

    const blob = made[Number(download.getAttribute("href")?.split("/").at(-1)) - 1];
    expect(blob?.type).toMatch(/^text\/plain\b/);
    expect(await blob?.text()).toBe(EXAMPLE.text);
    expect(await blob?.text()).toBe(EXAMPLE_TEXT);
  });

  // Replays plan, test 45: "with a clipboard stub that resolves: the clipboard holds the field's
  // link and the status says "Link copied."; with one that rejects: the field is selected and the
  // failure words show." The field is "a read-only field labeled "Link to this replay" holding
  // the link".
  it("games page: Copy link copies, or selects the field and says how", async () => {
    const writeText = vi.fn(async (text: string) => void text);
    browserHas("clipboard", { writeText });
    open("#g=example", memoryShelf([EXAMPLE]));
    const shared = await vi.waitFor(() => {
      const found = field("Link to this replay");
      expect(found.value).not.toBe("");
      return found;
    });
    expect(shared.readOnly).toBe(true);
    expect(shared.value.startsWith(`${location.origin}/games#r=`)).toBe(true);
    expect(await linkedRecord(new URL(shared.value).hash)).toBe(EXAMPLE_TEXT);

    press(button("Copy link"));
    await vi.waitFor(() => expect(statuses()).toContain("Link copied."));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(shared.value);

    browserHas("clipboard", { writeText: () => Promise.reject(new Error("NotAllowedError")) });
    press(button("Copy link"));
    await vi.waitFor(() =>
      expect(shownText()).toContain("Couldn't copy the link. It is selected, so copy it by hand."),
    );
    expect(shownText()).not.toContain("Link copied.");
    expect(document.activeElement).toBe(shared);
    expect([shared.selectionStart, shared.selectionEnd]).toEqual([0, shared.value.length]);
  });

  // Replays plan, test 46: "the dialog's texts; "Keep it" closes it and the game stays; "Delete"
  // removes it, shows the list, "Game deleted.", focus on the `h1`." The dialog: "heading "Delete
  // this game?", text "It can't be brought back unless you have downloaded its file.", buttons
  // "Delete" and "Keep it" (focus on "Keep it"...)". jsdom has no modal dialog to place the
  // focus, so the button may ask for it with `autofocus`; the browser test presses Escape.
  it("games page: Delete asks first; Keep it keeps, Delete deletes", async () => {
    const shelf = memoryShelf([EXAMPLE, lostToComputer()]);
    open("#g=example", shelf);
    await vi.waitFor(() => heading("h2", "South wins"));
    expect(document.querySelector("dialog[open]")).toBeNull();

    press(button("Delete this game"));
    const dialog = await vi.waitFor(() => asked());
    expect(shownText(dialog.querySelector("h1, h2, h3") ?? undefined)).toBe("Delete this game?");
    expect(shownText(dialog)).toContain(
      "It can't be brought back unless you have downloaded its file.",
    );
    const buttons = [...dialog.querySelectorAll("button")].map((each) => shownText(each));
    expect(buttons.sort()).toEqual(["Delete", "Keep it"]);
    const keepIt = button("Keep it");
    expect(document.activeElement === keepIt || keepIt?.autofocus).toBe(true);

    press(keepIt);
    await vi.waitFor(() => expect(document.querySelector("dialog[open]")).toBeNull());
    expect(await shelf.get("example")).toEqual(EXAMPLE);
    expect(heading("h2", "South wins")).toBeDefined();
    expect(statuses()).not.toContain("Game deleted.");

    press(button("Delete this game"));
    await vi.waitFor(() => asked());
    press(button("Delete"));
    await vi.waitFor(() => expect(statuses()).toContain("Game deleted."));
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(await shelf.get("example")).toBeNull();
    expect(listed().map((item) => item.querySelector("a")?.getAttribute("href"))).toEqual([
      "#g=computer",
    ]);
    expect(document.title).toBe(LIST_TITLE);
    expect(document.activeElement).toBe(heading("h1", "My games"));
    expect(location.hash).toBe("");
  });

  // "A kept game under another rules version: the board shows the final state; no controls, no
  // summary; the notice ... Download and Copy link stay (the file is still a faithful record of
  // what was played)." Review: the file was written by replaying the game under these rules, so
  // it held only while they replayed it alike. This game's record leads elsewhere under them.
  it("games page: a kept game under another rules version still offers its file and its link", async () => {
    const earlier: KeptGame = {
      ...EXAMPLE,
      rules: RULES_VERSION + 1,
      record: EXAMPLE.record.slice(1),
    };
    open("#g=example", memoryShelf([earlier]));
    await vi.waitFor(() => heading("h2", "South wins"));
    expect(shownText()).toContain(EARLIER);
    expect(position()).toBeNull();
    expect(button("Play")).toBeUndefined();
    expect(link("Download the game file")).toBeDefined();
    const shared = await vi.waitFor(() => {
      const found = field("Link to this replay");
      expect(found.value).not.toBe("");
      return found;
    });
    expect(await linkedRecord(new URL(shared.value).hash)).toBe(EXAMPLE_TEXT);
    expect(button("Delete this game")).toBeDefined();
  });

  // "A kept game whose record doesn't replay to its final state (as an online game whose page fell
  // back to the server's state)" has no file to give. Review: the share row was hidden, but kept
  // the last game's link in its field.
  it("games page: a kept game with no file offers neither file nor link", async () => {
    const broken: KeptGame = { ...EXAMPLE, id: "broken", record: [], text: null };
    open("#g=example", memoryShelf([EXAMPLE, broken]));
    await vi.waitFor(() => expect(field("Link to this replay").value).not.toBe(""));
    location.hash = "#g=broken";
    await vi.waitFor(() => expect(shownText()).toContain(BROKEN));
    expect(() => link("Download the game file")).toThrow();
    expect(() => field("Link to this replay")).toThrow();
    expect(button("Copy link")).toBeUndefined();
    expect(document.querySelector<HTMLInputElement>("#replay-link")?.value).toBe("");
    expect(button("Delete this game")).toBeDefined();
  });

  // Review: `.share-link { display: flex }` outranked the hidden attribute, so the share row of a
  // game with no file stayed on screen. jsdom draws nothing, so the page's own sheets are read
  // for a rule that gives an element the page hides a display.
  it("games page: no style of the page shows what the page hides", async () => {
    const shownAnyway = (): string[] => {
      const hidden = [...document.querySelectorAll("[hidden]")];
      const found: string[] = [];
      const walk = (rules: CSSRuleList): void => {
        for (const rule of rules) {
          if (rule instanceof CSSStyleRule) {
            const display = rule.style.getPropertyValue("display");
            const hits = hidden.filter((each) => each.matches(rule.selectorText));
            if (display && display !== "none" && hits.length > 0) found.push(rule.selectorText);
          } else if (rule instanceof CSSGroupingRule) {
            walk(rule.cssRules);
          }
        }
      };
      for (const sheet of document.styleSheets) walk(sheet.cssRules);
      return found;
    };
    const broken: KeptGame = { ...EXAMPLE, id: "broken", record: [], text: null };
    const views = ["", "#g=example", "#g=broken", await recordHash(EXAMPLE_TEXT)];
    for (const view of views) {
      open(view, memoryShelf([EXAMPLE, broken]));
      loadSheets();
      expect(document.styleSheets.length, view).toBeGreaterThan(0);
      await vi.waitFor(() => expect(shownText()).toMatch(view ? "South wins" : KEPT_HERE));
      // Keep shows once the page knows the browser keeps data.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(shownAnyway(), view).toEqual([]);
    }
  });
});

describe("games page: files and links", () => {
  // Replays plan, test 40: "a `File` with test 15's text: the shelf has one imported game, the
  // address is `#g=<id>`, its about line starts "Imported."." It goes there "through
  // `location.assign`, so Back returns to the list".
  it("games page: a file opens as an imported game", async () => {
    const shelf = memoryShelf();
    open("", shelf);
    await vi.waitFor(() => expect(shownText()).toContain(EMPTY));
    const visited = history.length;
    const before = Date.now();

    choose(fileOf(EXAMPLE_TEXT));
    await vi.waitFor(() => heading("h2", "South wins"));
    const [kept, ...others] = await shelf.all();
    expect(others).toEqual([]);
    const { record, ...example } = recordOf(exampleGame());
    expect(kept).toMatchObject({
      ...example,
      mode: "imported",
      level: null,
      side: null,
      seed: null,
      commitment: null,
    });
    expect(kept?.record.map((entry) => entry.command)).toEqual(
      record.map((entry) => entry.command),
    );
    expect(kept?.endedAt).toBeGreaterThanOrEqual(before);
    expect(kept?.endedAt).toBeLessThanOrEqual(Date.now());

    expect(location.hash).toBe(`#g=${kept?.id}`);
    expect(history.length).toBe(visited + 1);
    expect(document.title).toBe(REPLAY_TITLE);
    expect(shownText()).toContain("Imported.");
    expect(shownText()).not.toContain("Opened from a link.");
    expect(position()).toBe("End, after command 5 of 5");
    expect(boardName()).toBe("Board, seen from North's side");
    expect(button("Delete this game")).toBeDefined();
  });

  // Replays plan, test 41: "a file of 300 KiB gives the size words without being read (a spy on
  // `text()` is not called); a malformed record gives the reader's words; the shelf is unchanged;
  // focus stays on the file field." The words show "in the list's alert (role `alert`...)", and a
  // file the browser can't read has words of its own.
  it("games page: a file that can't be read says why, and keeps nothing", async () => {
    const shelf = memoryShelf([EXAMPLE]);
    open("", shelf);
    await vi.waitFor(() => expect(listed()).toHaveLength(1));
    const input = field("Open a game file");
    input.focus();

    const large = fileOf(" ".repeat(300 * 1024));
    const reads = (["text", "arrayBuffer", "stream", "slice"] as const).map((way) =>
      vi.spyOn(large, way),
    );
    choose(large);
    await vi.waitFor(() =>
      expect(alerts()).toEqual(["That file is too large to be a Spirecrown game record."]),
    );
    for (const read of reads) expect(read).not.toHaveBeenCalled();

    choose(fileOf("Dear diary,\nwe played Spirecrown today.\n"));
    await vi.waitFor(() => expect(alerts()).toEqual(["That isn't a Spirecrown game record."]));

    choose(fileOf(EXAMPLE_TEXT.replace(" surrender-north", "")));
    await vi.waitFor(() => expect(alerts()).toEqual(["The record stops before the game ends."]));

    const unreadable = fileOf(EXAMPLE_TEXT);
    vi.spyOn(unreadable, "text").mockRejectedValue(new Error("NotReadableError"));
    choose(unreadable);
    await vi.waitFor(() => expect(alerts()).toEqual(["That file couldn't be read."]));

    expect(await shelf.all()).toEqual([EXAMPLE]);
    expect(listed()).toHaveLength(1);
    expect(document.activeElement).toBe(input);
    expect(location.hash).toBe("");
    expect(document.title).toBe(LIST_TITLE);
  });

  // Replays plan, test 42: "`#r=…` from test 20: about "Opened from a link. N turns.", Keep present
  // and Delete absent; Keep: one imported game, address `#g=<id>`, "Kept in My games.", Keep gone,
  // Delete present." The decision: "Opening a link shows the game and keeps nothing until the
  // player presses "Keep in My games"", and Keep "replaces the address" (`history.replaceState`).
  it("games page: a link's game shows, and Keep keeps it", async () => {
    const shelf = memoryShelf();
    open(await recordHash(EXAMPLE_TEXT), shelf);
    const result = await vi.waitFor(() => heading("h2", "South wins"));
    expect(document.title).toBe(REPLAY_TITLE);
    expect(document.activeElement).toBe(result);
    expect(shownText()).toContain("Opened from a link. 2 turns.");
    expect(position()).toBe("End, after command 5 of 5");
    expect(link("Download the game file")).toBeDefined();
    expect(button("Copy link")).toBeDefined();
    expect(button("Keep in My games")).toBeDefined();
    expect(button("Delete this game")).toBeUndefined();
    expect(await shelf.all()).toEqual([]);
    const visited = history.length;

    press(button("Keep in My games"));
    await vi.waitFor(() => expect(statuses()).toContain("Kept in My games."));
    const [kept, ...others] = await shelf.all();
    expect(others).toEqual([]);
    expect(kept?.mode).toBe("imported");
    expect(kept?.final).toEqual(EXAMPLE.final);
    expect(location.hash).toBe(`#g=${kept?.id}`);
    expect(history.length).toBe(visited);
    expect(shownText()).toContain("Imported.");
    expect(shownText()).not.toContain("Opened from a link.");
    expect(button("Keep in My games")).toBeUndefined();
    expect(button("Delete this game")).toBeDefined();
    expect(heading("h2", "South wins")).toBeDefined();
  });

  // Replays plan, test 43: "the exact alert." A link is broken when it "is malformed, won't
  // inflate, or inflates past" the cap.
  it("games page: a broken link shows the list and says so", async () => {
    const whole = await recordHash(EXAMPLE_TEXT);
    for (const broken of ["#r=not*a*link", whole.slice(0, -10), "#r="]) {
      open(broken, memoryShelf([EXAMPLE]));
      await vi.waitFor(() => expect(alerts(), broken).toEqual([BROKEN_LINK]));
      expect(listed(), broken).toHaveLength(1);
      expect(document.title, broken).toBe(LIST_TITLE);
      expect(position(), broken).toBeNull();
    }
  });

  // "A file or link that can't be read shows, in the list's alert, one of" the reader's words. The
  // decision: "a file or link under another version is refused, naming both versions, because it
  // holds no final state to show."
  it("games page: a link to a record under another rules version is refused, naming both versions", async () => {
    const other = EXAMPLE_TEXT.replace('[Rules "1"]', `[Rules "${RULES_VERSION + 1}"]`);
    expect(other).not.toBe(EXAMPLE_TEXT);
    const shelf = memoryShelf();
    open(await recordHash(other), shelf);
    await vi.waitFor(() =>
      expect(alerts()).toEqual([
        `This game was recorded under version ${RULES_VERSION + 1} of the rules, and this page plays version ${RULES_VERSION}, so it can't be replayed.`,
      ]),
    );
    expect(shownText()).toContain(EMPTY);
    expect(document.title).toBe(LIST_TITLE);
    expect(await shelf.all()).toEqual([]);
  });

  // Replays plan, test 47: "a shelf whose `put` and `remove` reject: the exact words." They show
  // in "the share row's status", and the game stays as it was.
  it("games page: a failure to keep or delete says so", async () => {
    const refusing = (games: KeptGame[]): Shelf => ({
      ...memoryShelf(games),
      put: () => Promise.reject(new Error("QuotaExceededError")),
      remove: () => Promise.reject(new Error("The database is blocked.")),
    });

    const fragment = await recordHash(EXAMPLE_TEXT);
    open(fragment, refusing([]));
    await vi.waitFor(() => heading("h2", "South wins"));
    press(button("Keep in My games"));
    await vi.waitFor(() => expect(statuses()).toContain(DID_NOT_WORK));
    expect(statuses()).not.toContain("Kept in My games.");
    expect(location.hash).toBe(fragment);
    expect(shownText()).toContain("Opened from a link. 2 turns.");

    open("#g=example", refusing([EXAMPLE]));
    await vi.waitFor(() => heading("h2", "South wins"));
    press(button("Delete this game"));
    await vi.waitFor(() => asked());
    press(button("Delete"));
    await vi.waitFor(() => expect(statuses()).toContain(DID_NOT_WORK));
    expect(statuses()).not.toContain("Game deleted.");
    expect(heading("h2", "South wins")).toBeDefined();
    expect(document.title).toBe(REPLAY_TITLE);
    expect(location.hash).toBe("#g=example");
  });
});
