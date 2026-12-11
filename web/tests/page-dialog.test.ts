// @vitest-environment jsdom
//
// The one dialog shell How to play and the unit guide share.
import { describe, expect, it } from "vitest";
import { wireHowToPlay } from "../src/how-to-play";
import { adoptLinks } from "../src/page-dialog";
import { wireUnitGuide } from "../src/unit-guide";
import { polyfillDialogs, showPage, stubScroll } from "./dom-helpers";

/** The dialog's elements as tags and classes, its words and ids left out. */
function shape(element: Element): string {
  const own = `${element.tagName.toLowerCase()}.${element.getAttribute("class") ?? ""}`;
  return [own, ...[...element.children].map(shape)].join(" ");
}

describe("page dialog", () => {
  it("page dialog: one shell for How to play and the unit guide, with its title, Open in a new tab, and Close", async () => {
    showPage("play");
    polyfillDialogs();
    stubScroll();
    const answer = () => Promise.resolve(new Response("<article class='rules'></article>"));
    await wireHowToPlay(document, { fetchPage: answer }).open();
    document.querySelector<HTMLDialogElement>("#how-to-play")?.close();
    wireUnitGuide(document).open("knight");
    const dialogs = [...document.querySelectorAll("dialog.page-dialog")];
    expect(dialogs.map((dialog) => dialog.id)).toEqual(["how-to-play", "unit-guide"]);
    const [rules, units] = dialogs.map((dialog) => dialog.querySelector(".page-dialog-bar"));
    expect(shape(rules as Element)).toBe(shape(units as Element));
    for (const bar of [rules, units]) {
      expect([...(bar?.children ?? [])].map((child) => child.textContent)).toEqual([
        bar?.querySelector("h2")?.textContent,
        "Open in a new tab",
        "Close",
      ]);
    }
    expect(rules?.querySelector("h2")?.textContent).toBe("How to play");
    expect(units?.querySelector("h2")?.textContent).toBe("Vanguard");
    for (const dialog of dialogs) {
      expect(dialog.getAttribute("closedby")).toBe("any");
      expect(dialog.getAttribute("aria-labelledby")).toBe(`${dialog.id}-heading`);
    }
  });

  it("page dialog: adoptLinks gives links to other pages a new tab and the hidden words, and leaves in-page links alone", () => {
    const root = document.createElement("div");
    root.innerHTML = [
      '<a href="/rules.html#moving">moving</a>',
      '<a href="#here">here</a>',
      '<a href="/units.html#lancer" data-unit="beast-rider">Lancer</a>',
    ].join("");
    adoptLinks(root, false);
    const [away, here, unit] = [...root.querySelectorAll("a")];
    expect(away?.getAttribute("target")).toBe("_blank");
    expect(away?.textContent).toBe("moving, in a new tab");
    expect(away?.querySelector(".visually-hidden")?.textContent).toBe(", in a new tab");
    expect(here?.outerHTML).toBe('<a href="#here">here</a>');
    expect(unit?.getAttribute("target")).toBe("_blank");

    const again = document.createElement("div");
    again.innerHTML = '<a href="/units.html#lancer" data-unit="beast-rider">Lancer</a>';
    adoptLinks(again, false, "[data-unit]");
    expect(again.innerHTML).toBe('<a href="/units.html#lancer" data-unit="beast-rider">Lancer</a>');
  });

  it("page dialog: in the apps, which have one window, adoptLinks makes a link to another page its words", () => {
    const root = document.createElement("div");
    root.innerHTML = [
      '<a href="/rules.html#moving">moving</a>',
      '<a href="#here">here</a>',
      '<a href="/units.html#lancer" data-unit="beast-rider">Lancer</a>',
    ].join("");
    adoptLinks(root, true, '[href^="#"], [data-unit]');
    expect(root.innerHTML).toBe(
      'moving<a href="#here">here</a><a href="/units.html#lancer" data-unit="beast-rider">Lancer</a>',
    );
  });

  it("page dialog: in the apps the unit guide's dialog has no new-tab link, and its links to How to play are words", () => {
    showPage("play");
    polyfillDialogs();
    stubScroll();
    wireUnitGuide(document, { app: true }).open("knight");
    const dialog = document.querySelector("dialog#unit-guide");
    expect(dialog?.querySelector(".page-dialog-bar a")).toBeNull();
    expect(dialog?.querySelector('.page-dialog-body a[href^="/rules.html"]')).toBeNull();
    expect(dialog?.querySelector(".page-dialog-body .visually-hidden")).toBeNull();
  });
});
