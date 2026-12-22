// @vitest-environment jsdom
//
// The unit guide in a game and in the team builder: "About the Longbow" in the panel, and About
// in the roster, open the unit's entry in a dialog over the page.
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBoard } from "../src/board-view";
import { KEEPS_RUNNING, wireHowToPlay } from "../src/how-to-play";
import type { Match } from "../src/match";
import { createPanel } from "../src/panel";
import { createTeamPage } from "../src/team-page";
import { wireUnitGuide } from "../src/unit-links";
import { isShown, polyfillDialogs, showPage, shownText, stubScroll, words } from "./dom-helpers";
import { DEFAULT_TEAM, memory, newMatch } from "./helpers";

/** Each click's defaultPrevented as the page left it; then prevented, as jsdom can't navigate. */
let prevented: boolean[] = [];

function record(event: Event) {
  prevented.push(event.defaultPrevented);
  event.preventDefault();
}

beforeEach(() => {
  showPage("play");
  polyfillDialogs();
  stubScroll();
  prevented = [];
  document.addEventListener("click", record);
});

afterEach(() => {
  document.removeEventListener("click", record);
  vi.unstubAllGlobals();
});

const BOARD_STOP = '#board [role="grid"] [tabindex="0"]';

/** The play page as play.ts wires it, with the default teams, the panel, and the board. */
function playPage() {
  const { match } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM);
  const render = () => {
    panel.update(match);
    board.update(match);
  };
  const act = (command: (current: Match) => void) => {
    command(match);
    render();
  };
  const panel = createPanel(document, act, () => undefined);
  const board = createBoard(document, (tile) => act((current) => current.activate(tile)));
  document.querySelector("#board .board-scroll")?.append(board.element);
  document.querySelector("#panel")?.append(panel.element);
  const fallback = () => document.querySelector<HTMLElement>(BOARD_STOP);
  wireHowToPlay(document, { note: KEEPS_RUNNING, fallback });
  wireUnitGuide(document, { note: KEEPS_RUNNING, fallback });
  render();
  // The North Longbow, on j3.
  const select = () => act((current) => current.activate({ x: 9, y: 2 }));
  return { match, act, select };
}

function about(): HTMLAnchorElement | null {
  return document.querySelector(".about-unit a");
}

function dialog(): HTMLDialogElement | null {
  return document.querySelector("dialog#unit-guide");
}

function heading(): HTMLElement | null {
  return document.getElementById("unit-guide-heading");
}

/** Waits for the dialog to show `name`: the guide loads the first time it opens. */
async function showing(name: string): Promise<void> {
  await vi.waitFor(() => expect(dialog()?.open && words(heading())).toBe(name));
}

describe("About this unit", () => {
  it("About this unit: with a unit selected, the panel shows About the Longbow, linking to /units#longbow", () => {
    const { select, act } = playPage();
    expect(isShown(about())).toBe(false);
    select();
    expect(isShown(about())).toBe(true);
    expect(words(about())).toBe("About the Longbow");
    expect(about()?.getAttribute("href")).toBe("/units#longbow");
    expect(about()?.getAttribute("data-unit")).toBe("scout");
    const details = document.querySelector(".details");
    expect(details?.nextElementSibling).toBe(about()?.parentElement);
    act((current) => current.cancel());
    expect(isShown(about())).toBe(false);
  });

  it("About this unit: a plain click opens the dialog, titled with the unit's name, with focus on its title and the entry without its own h2", async () => {
    const { select } = playPage();
    select();
    about()?.click();
    expect(prevented).toEqual([true]);
    await showing("Longbow");
    expect(dialog()?.getAttribute("aria-labelledby")).toBe("unit-guide-heading");
    expect(words(heading())).toBe("Longbow");
    expect(document.activeElement).toBe(heading());
    const entry = dialog()?.querySelector("section.unit-entry");
    expect(entry?.getAttribute("aria-labelledby")).toBe("unit-guide-heading");
    expect(entry?.querySelector("h2")).toBeNull();
    expect([...(entry?.querySelectorAll("h3") ?? [])].map(words)).toEqual(["Attack: Arrow"]);
    expect(entry?.querySelectorAll(".diagram svg")).toHaveLength(2);
    expect(dialog()?.querySelector('[role="status"]')).toBeNull();
    const newTab = dialog()?.querySelector(".page-dialog-bar a");
    expect([words(newTab), newTab?.getAttribute("href"), newTab?.getAttribute("target")]).toEqual([
      "Open in a new tab",
      "/units#longbow",
      "_blank",
    ]);
  });

  it("About this unit: a click with Ctrl, Meta, Shift, or Alt, or a middle click, is left to the browser", () => {
    const { select } = playPage();
    select();
    const clicks = [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }];
    for (const init of [...clicks, { button: 1 }]) {
      about()?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
    }
    expect(prevented).toEqual([false, false, false, false, false]);
    expect(dialog()).toBeNull();
  });

  it("About this unit: on the play page the dialog says the timer keeps running, and on the team page it doesn't", async () => {
    const { select } = playPage();
    select();
    about()?.click();
    await showing("Longbow");
    const note = document.getElementById(dialog()?.getAttribute("aria-describedby") ?? "");
    expect(note?.textContent).toBe(KEEPS_RUNNING);
    expect(shownText(dialog() ?? undefined)).toContain(
      "its turn timer, if it has one, keeps running",
    );

    showPage("team");
    createTeamPage(window, memory());
    document.querySelector<HTMLElement>('#roster a[data-unit="knight"]')?.click();
    await showing("Vanguard");
    expect(dialog()?.hasAttribute("aria-describedby")).toBe(false);
    expect(dialog()?.querySelector(".page-dialog-note")).toBeNull();
    expect(dialog()?.textContent).not.toContain("keeps running");
  });

  it("About this unit: a unit's link inside the dialog shows that unit in the same dialog and focuses its title", async () => {
    const { open } = wireUnitGuide(document);
    await open("dragon-tyrant");
    expect(words(heading())).toBe("Elder Drake");
    const link = dialog()?.querySelector<HTMLAnchorElement>("a[data-unit]");
    expect([words(link), link?.getAttribute("href"), link?.getAttribute("data-unit")]).toEqual([
      "Wyrmcaller",
      "/units#wyrmcaller",
      "dragonspeaker-mage",
    ]);
    expect(link?.hasAttribute("target")).toBe(false);
    link?.click();
    expect(prevented).toEqual([true]);
    await showing("Wyrmcaller");
    expect(document.querySelectorAll("dialog.page-dialog")).toHaveLength(1);
    expect(document.activeElement).toBe(heading());
    expect(words(dialog()?.querySelector(".page-dialog-body h3:nth-of-type(2)"))).toBe(
      "Dragonspeak (always on)",
    );
    expect(dialog()?.querySelector(".page-dialog-bar a")?.getAttribute("href")).toBe(
      "/units#wyrmcaller",
    );
    // Review: the Wyrmcaller's entry had no link back to the Elder Drake.
    dialog()?.querySelector<HTMLAnchorElement>('a[data-unit="dragon-tyrant"]')?.click();
    await showing("Elder Drake");
    expect(document.activeElement).toBe(heading());
  });

  it("About this unit: links to the rules page in the dialog open in a new tab and say so", async () => {
    await wireUnitGuide(document).open("scout");
    const links = [...(dialog()?.querySelectorAll(".page-dialog-body a") ?? [])];
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link.getAttribute("href")).toMatch(/^\/rules#/);
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.querySelector(".visually-hidden")?.textContent).toBe(", in a new tab");
    }
  });

  it("About this unit: Close returns focus to the link, and if the link is gone, to the board's tab stop", async () => {
    const { select, act } = playPage();
    select();
    about()?.click();
    await showing("Longbow");
    const close = () =>
      [...(dialog()?.querySelectorAll("button") ?? [])]
        .find((button) => button.textContent === "Close")
        ?.click();
    close();
    expect(dialog()?.open).toBe(false);
    expect(document.activeElement).toBe(about());

    about()?.click();
    await showing("Longbow");
    act((current) => current.cancel());
    expect(isShown(about())).toBe(false);
    close();
    expect(document.activeElement).toBe(document.querySelector(BOARD_STOP));
    expect(document.activeElement).not.toBeNull();
  });

  // Review: the guide loads when the dialog first opens, and a click when it couldn't load did
  // nothing at all, since the link's own navigation was already cancelled.
  it("About this unit: a guide that can't load is reported, and the dialog says so, with its link to the unit's page", async () => {
    vi.resetModules();
    vi.doMock("../src/unit-guide", () => {
      throw new TypeError("Failed to fetch dynamically imported module");
    });
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    try {
      const fresh = await import("../src/unit-links");
      fresh.wireUnitGuide(document);
      const link = Object.assign(document.createElement("a"), { href: "/units#vanguard" });
      link.dataset["unit"] = "knight";
      document.body.append(link);
      link.click();
      expect(prevented).toEqual([true]);
      await showing("Vanguard");
      expect(words(dialog()?.querySelector(".page-dialog-body"))).toBe(
        "The unit guide couldn't load. Check your connection, then try again.",
      );
      expect(dialog()?.querySelector(".page-dialog-bar a")?.getAttribute("href")).toBe(
        "/units#vanguard",
      );
      expect(reported).toHaveBeenCalledOnce();
    } finally {
      vi.doUnmock("../src/unit-guide");
      vi.resetModules();
    }
  });

  it("About this unit: the play page with the dialog open passes axe-core", async () => {
    const { select } = playPage();
    select();
    about()?.click();
    await showing("Longbow");
    // jsdom lays nothing out, so contrast is checked from the colour tokens in contrast.test.ts.
    const results = await axe.run(document, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map(({ id, nodes }) => `${id}: ${nodes.length}`)).toEqual([]);
  });

  it("About this unit: the roster's About links open the same dialog on the team page, and the team is unchanged after it closes", async () => {
    showPage("team");
    createTeamPage(window, memory());
    const code = () => document.querySelector<HTMLInputElement>("#share-code")?.value;
    const before = code();
    expect(before).toBeTruthy();
    const link = document.querySelector<HTMLAnchorElement>('#roster a[data-unit="knight"]');
    expect(words(link)).toBe("About the Vanguard");
    link?.click();
    expect(prevented).toEqual([true]);
    await showing("Vanguard");
    expect(document.activeElement).toBe(heading());
    dialog()?.querySelector<HTMLButtonElement>("button.close")?.click();
    expect(dialog()?.open).toBe(false);
    expect(document.activeElement).toBe(link);
    expect(code()).toBe(before);
  });
});
