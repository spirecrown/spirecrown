// @vitest-environment jsdom
//
// How to play in a game: the header's link opens the rules page in a dialog, fetched once, with
// its ids, links, and diagrams made to live in the page around it.
import { readFileSync } from "node:fs";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KEEPS_RUNNING, PARTS, showDiagrams, wireHowToPlay } from "../src/how-to-play";
import { createPanel } from "../src/panel";
import { createTeamPage } from "../src/team-page";
import { builtPage, polyfillDialogs, showPage, shownText, stubScroll } from "./dom-helpers";
import { KNIGHT, memory, newMatch } from "./helpers";

const RULES = readFileSync(`${import.meta.dirname}/../rules.html`, "utf8");
const CSS = readFileSync(`${import.meta.dirname}/../src/play.css`, "utf8");
const FAILED = "How to play couldn't load. Check your connection, then try again.";
const NOT_DRAWN = "This picture couldn't be drawn. The words beside it say the same.";

/** A fetch that answers every request with the rules page, or with what `answers` gives in turn. */
function server(...answers: (() => Promise<Response>)[]) {
  return vi.fn((input: Parameters<typeof fetch>[0]) => {
    expect(String(input)).toBe("/rules");
    const next = answers.shift();
    return next ? next() : Promise.resolve(new Response(RULES));
  });
}

let scrolled: Element[] = [];
/** Each click's defaultPrevented as the page left it; then prevented, as jsdom can't navigate. */
let prevented: boolean[] = [];

function record(event: Event) {
  prevented.push(event.defaultPrevented);
  event.preventDefault();
}

beforeEach(() => {
  showPage("play");
  polyfillDialogs();
  scrolled = stubScroll();
  prevented = [];
  document.addEventListener("click", record);
  vi.stubGlobal("reportError", vi.fn());
});

afterEach(() => {
  document.removeEventListener("click", record);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The play page wired as play.ts wires it, on this fetch. */
function playPage(fetchPage = server()) {
  const how = wireHowToPlay(document, { note: KEEPS_RUNNING, fetchPage });
  const link = document.querySelector<HTMLAnchorElement>('header a[href="/rules"]');
  if (!link) throw new Error("no How to play link");
  return { how, link, fetchPage };
}

function dialog(): HTMLDialogElement | null {
  return document.querySelector("dialog.page-dialog");
}

function article(): Element | null | undefined {
  return dialog()?.querySelector("article.rules");
}

function heading(): Element | null {
  return document.getElementById("how-to-play-heading");
}

/** Waits for the seven pictures, drawn a frame each, which takes a busy machine some seconds. */
async function loaded() {
  const drawn = () => dialog()?.querySelectorAll("[data-diagram] svg");
  await vi.waitFor(() => expect(drawn()).toHaveLength(7), { timeout: 10_000 });
}

describe("How to play", { timeout: 30_000 }, () => {
  it("How to play: a plain click on the link opens the dialog, titled How to play, with focus on its title", async () => {
    const { link } = playPage();
    link.click();
    expect(prevented).toEqual([true]);
    expect(dialog()?.open).toBe(true);
    const title = document.getElementById(dialog()?.getAttribute("aria-labelledby") ?? "");
    expect(title?.textContent).toBe("How to play");
    expect(document.activeElement).toBe(heading());
    expect(heading()?.getAttribute("tabindex")).toBe("-1");
    expect(dialog()?.getAttribute("closedby")).toBe("any");
    await loaded();
  });

  it("How to play: a click with Ctrl, Meta, Shift, or Alt, or a middle click, is left to the browser", () => {
    const { link, fetchPage } = playPage();
    const clicks = [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }];
    for (const init of [...clicks, { button: 1 }]) {
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
    }
    expect(prevented).toEqual([false, false, false, false, false]);
    expect(dialog()).toBeNull();
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it("How to play: while the page loads, the dialog says Loading How to play…, then shows the article with its diagrams drawn", async () => {
    let answer: (response: Response) => void = () => undefined;
    const { link } = playPage(server(() => new Promise((resolve) => (answer = resolve))));
    link.click();
    await vi.waitFor(() =>
      expect(dialog()?.querySelector('[role="status"]')?.textContent).toBe("Loading How to play…"),
    );
    expect(article()).toBeNull();
    answer(new Response(RULES));
    await loaded();
    expect(dialog()?.querySelector('[role="status"]')).toBeNull();
    expect(article()?.querySelectorAll("h2").length).toBeGreaterThan(10);
  });

  it("How to play: in the dialog, ids carry the prefix rules-, in-page links point to /rules#…, and links to other pages open in a new tab and say so", async () => {
    showPage("play");
    const own = new Set([...document.querySelectorAll("[id]")].map((element) => element.id));
    await playPage().how.open();
    const ids = [...(article()?.querySelectorAll("[id]") ?? [])].map((element) => element.id);
    expect(ids.length).toBeGreaterThan(20);
    for (const id of ids) {
      expect(id).toMatch(/^rules-/);
      expect(own.has(id), id).toBe(false);
    }
    const nav = article()?.querySelector("nav");
    expect(nav?.getAttribute("aria-labelledby")).toBe("rules-contents-heading");
    expect(document.getElementById("rules-contents-heading")?.textContent).toBe("Contents");

    const links = [...(article()?.querySelectorAll("a") ?? [])];
    const inPage = links.filter((link) => link.closest("nav"));
    expect(inPage).toHaveLength(12);
    for (const link of inPage) expect(link.getAttribute("href")).toMatch(/^\/rules#[a-z-]+$/);
    const away = links.filter((link) => !link.closest("nav"));
    expect(away.map((link) => link.getAttribute("href"))).toEqual(["/team"]);
    for (const link of away) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.querySelector(".visually-hidden")?.textContent).toBe(", in a new tab");
    }
    const newTab = [...(dialog()?.querySelectorAll(".page-dialog-bar a") ?? [])];
    expect(newTab.map((link) => [link.textContent, link.getAttribute("target")])).toEqual([
      ["Open in a new tab", "_blank"],
    ]);
  });

  it("How to play: in the apps, which have one window, the dialog has no new-tab link and a link to another page is only its words", async () => {
    showPage("play");
    await wireHowToPlay(document, { note: KEEPS_RUNNING, fetchPage: server(), app: true }).open();
    expect(dialog()?.querySelector(".page-dialog-bar a")).toBeNull();
    const links = [...(article()?.querySelectorAll("a") ?? [])];
    expect(links.filter((link) => !link.closest("nav"))).toEqual([]);
    expect(links.filter((link) => link.closest("nav"))).toHaveLength(12);
    expect(article()?.querySelector(".visually-hidden")).toBeNull();
  });

  it("How to play: a click on a Contents link scrolls the dialog to that heading and focuses it, and the address doesn't change", async () => {
    await playPage().how.open();
    const address = location.href;
    const contents = [...(article()?.querySelectorAll("nav a") ?? [])];
    const blocking = contents.find((link) => link.textContent === "Blocking") as HTMLElement;
    blocking.click();
    const target = document.getElementById("rules-blocking");
    expect(target?.tagName).toBe("H2");
    expect(scrolled).toEqual([target]);
    expect(document.activeElement).toBe(target);
    expect(location.href).toBe(address);
    expect(prevented).toEqual([true]);

    // A click with a key held, or on the words around the links, is left alone.
    blocking.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }),
    );
    article()
      ?.querySelector("p")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(prevented).toEqual([true, false, false]);
    expect(scrolled).toHaveLength(1);
  });

  it('How to play: open("blocking") shows the article at Blocking', async () => {
    const { how } = playPage();
    await how.open("blocking");
    const target = document.getElementById("rules-blocking");
    expect(scrolled).toEqual([target]);
    expect(document.activeElement).toBe(target);
    expect(target?.getAttribute("tabindex")).toBe("-1");

    // A part the page hasn't got leaves the focus on the dialog's title.
    await how.open("nowhere");
    expect(document.activeElement).toBe(heading());
    expect(scrolled).toHaveLength(1);
  });

  // Review: the pictures are drawn a frame each, and the dialog showed its top until the last.
  it("How to play: open goes to its part before the pictures are drawn", async () => {
    await playPage().how.open("blocking");
    expect(scrolled.map(({ id }) => id)).toEqual(["rules-blocking"]);
    expect(dialog()?.querySelectorAll("[data-diagram] svg").length).toBeLessThan(7);
    await loaded();
  });

  it("How to play: a failed fetch shows the alert, and Try again fetches again and shows the rules", async () => {
    const fetchPage = server(() => Promise.reject(new TypeError("Failed to fetch")));
    const { how } = playPage(fetchPage);
    await how.open();
    const alert = dialog()?.querySelector('[role="alert"]');
    expect(alert?.querySelector("p")?.textContent).toBe(FAILED);
    expect(article()).toBeNull();
    expect(dialog()?.querySelector(".page-dialog-bar a")?.textContent).toBe("Open in a new tab");
    expect(reportError).toHaveBeenCalledOnce();

    const retry = [...(alert?.querySelectorAll("button") ?? [])];
    expect(retry.map((button) => button.textContent)).toEqual(["Try again"]);
    retry[0]?.focus();
    retry[0]?.click();
    expect(document.activeElement).toBe(heading());
    await loaded();
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(dialog()?.querySelector('[role="alert"]')).toBeNull();
  });

  it("How to play: a response that isn't ok, or a page without the article, counts as a failure", async () => {
    const fetchPage = server(
      () => Promise.resolve(new Response("Not found", { status: 404 })),
      () => Promise.resolve(new Response("<!doctype html><title>Elsewhere</title><p>No rules</p>")),
    );
    const { how } = playPage(fetchPage);
    for (const answer of ["not ok", "no article"]) {
      await how.open();
      expect(dialog()?.querySelector('[role="alert"] p')?.textContent, answer).toBe(FAILED);
      expect(article()).toBeNull();
    }
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it("How to play: a second open reuses the article, with one fetch in all", async () => {
    const { how, fetchPage } = playPage();
    await how.open();
    const first = article();
    dialog()?.close();
    await how.open();
    expect(dialog()?.open).toBe(true);
    expect(article()).toBe(first);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll("dialog.page-dialog")).toHaveLength(1);
  });

  it("How to play: Close shuts the dialog and returns focus to the link", async () => {
    const { link } = playPage();
    link.click();
    await loaded();
    const close = [...(dialog()?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent === "Close",
    );
    close?.click();
    expect(dialog()?.open).toBe(false);
    expect(document.activeElement).toBe(link);
  });

  // Review: the turn timer runs while the dialog is open, and a timeout clears the aim and hides
  // "Why?" with the link that opened it, so the focus fell to the page on close (WCAG 2.4.3).
  it("How to play: opened from Why?, Close sends the focus to the fallback once a timeout has hidden Why?", async () => {
    const stop = document.createElement("button");
    document.body.append(stop);
    const how = wireHowToPlay(document, {
      note: KEEPS_RUNNING,
      fallback: () => stop,
      fetchPage: server(),
    });
    const none = () => undefined;
    const panel = createPanel(document, none, none, none, none, none, (part) => {
      void how.open(part);
    });
    document.querySelector("#panel")?.append(panel.element);
    // North's Vanguard steps up to e6 and aims at South's on f7; the move keeps the turn going.
    const { match, wind } = newMatch(KNIGHT, KNIGHT);
    match.activate({ x: 5, y: 4 });
    match.activate({ x: 5, y: 5 });
    match.setMode("attack");
    match.activate({ x: 5, y: 6 });
    panel.update(match);
    const link = panel.element.querySelector<HTMLAnchorElement>("details.why a");
    link?.click();
    await loaded();
    expect(document.activeElement?.id).toBe("rules-blocking");

    wind(300);
    match.tick();
    panel.update(match);
    expect(match.state.result).toBeNull();
    expect(link?.closest("[hidden]")).not.toBeNull();
    dialog()?.close();
    expect(document.activeElement).toBe(stop);
  });

  it("How to play: every part the game links to is a heading on the rules page, in its words", () => {
    const rules = builtPage("rules.html");
    for (const [part, name] of Object.entries(PARTS)) {
      const found = rules.getElementById(part);
      expect(found?.tagName, part).toMatch(/^H[23]$/);
      expect(found?.textContent?.trim()).toBe(name);
    }
  });

  it("How to play: on the play page the dialog says the timer keeps running, and on the team page it doesn't", async () => {
    const { how } = playPage();
    await how.open();
    const note = document.getElementById(dialog()?.getAttribute("aria-describedby") ?? "");
    expect(note?.textContent).toBe(
      "The game behind this stays as it is, and its turn timer, if it has one, keeps running.",
    );
    expect(shownText(dialog() ?? undefined)).toContain(
      "its turn timer, if it has one, keeps running",
    );

    showPage("team");
    const fetchPage = server();
    vi.stubGlobal("fetch", fetchPage);
    createTeamPage(window, memory());
    document.querySelector<HTMLElement>('header a[href="/rules"]')?.click();
    await loaded();
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(dialog()?.hasAttribute("aria-describedby")).toBe(false);
    expect(dialog()?.querySelector(".page-dialog-note")).toBeNull();
    expect(dialog()?.textContent).not.toContain("keeps running");
  });

  it("How to play: the play page with the dialog open passes axe-core", async () => {
    await playPage().how.open();
    await loaded();
    // jsdom lays nothing out, so contrast is checked from the colour tokens in contrast.test.ts.
    const results = await axe.run(document, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map(({ id, nodes }) => `${id}: ${nodes.length}`)).toEqual([]);
  });

  // Review: a heading jumped to sat flush with the top of the scroller, which cut off its ring.
  it("How to play: a heading jumped to stops short of the scroller's top by more than its focus ring", () => {
    const ring = /\.page-dialog :is\(h2, h3\):focus-visible,[^{]*\{([^}]*)\}/.exec(CSS)?.[1] ?? "";
    const pixels = (property: string) =>
      Number(new RegExp(`\\s${property}: (\\d+)px`).exec(ring)?.[1]);
    const margin =
      /\.page-dialog-body :is\(h2, h3\) \{\s*scroll-margin-block-start: ([\d.]+)rem;/.exec(
        CSS,
      )?.[1];
    expect(pixels("outline") + pixels("outline-offset")).toBe(5);
    expect(16 * Number(margin)).toBeGreaterThan(5);
  });

  // Review: at 400 percent zoom the bar and the note stayed put and left the rules three lines.
  it("How to play: on a short screen the whole dialog scrolls, its bar and note with the rules", () => {
    const [, height = "", block = ""] =
      /@media \(max-height: ([\d.]+)rem\) \{([\s\S]*?)\n\}/.exec(CSS) ?? [];
    // A 1024-pixel screen at 400 percent zoom is 256 pixels tall; an upright phone, 568, isn't short.
    expect(16 * Number(height)).toBeGreaterThanOrEqual(256);
    expect(16 * Number(height)).toBeLessThan(568);
    expect(block).toMatch(/\.page-dialog\[open\] \{\s*display: block;\s*overflow-y: auto;\s*\}/);
    expect(block).toMatch(/\.page-dialog-body \{\s*overflow-y: visible;\s*\}/);
  });

  // Review: a box drawn before another failed stayed a tab stop, with only words left in it.
  it("How to play: if one diagram fails after others are drawn, no box is left a tab stop", async () => {
    showPage("rules");
    const boxes = [...document.querySelectorAll<HTMLElement>("[data-diagram]")];
    const drawDiagrams = () => {
      for (const box of boxes.slice(0, 3)) box.tabIndex = 0;
      return Promise.reject(new Error("one can't be drawn"));
    };
    const diagrams = await import("../src/rules-diagrams");
    await showDiagrams(document, () => Promise.resolve({ ...diagrams, drawDiagrams }));
    expect(boxes.map((box) => box.textContent)).toEqual(boxes.map(() => NOT_DRAWN));
    expect(document.querySelectorAll("[data-diagram][tabindex]")).toHaveLength(0);
  });

  it("How to play: if the diagrams can't load, each box says so and the text is untouched", async () => {
    showPage("rules");
    const page = document.querySelector("article.rules") as Element;
    const before = page.cloneNode(true) as Element;
    await showDiagrams(document, () => Promise.reject(new Error("no wasm")));
    const boxes = [...page.querySelectorAll("[data-diagram]")];
    expect(boxes).toHaveLength(7);
    for (const box of boxes) expect(box.textContent).toBe(NOT_DRAWN);
    for (const box of boxes) box.replaceChildren();
    expect(page.outerHTML).toBe(before.outerHTML);
    expect(reportError).toHaveBeenCalled();
  });
});
