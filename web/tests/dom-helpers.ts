// Helpers for the tests of the site's pages: their files, their text, and, in Vitest's jsdom
// environment, the page itself.
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { withPartials } from "../scripts/partials";
import { vi } from "vitest";

export type Page = "index" | "play" | "team" | "rules" | "units" | "learn" | "account" | "mod";

/** Every page of web/, each an input of the build. */
export const PAGES = [
  "account.html",
  "index.html",
  "learn.html",
  "mod.html",
  "play.html",
  "privacy.html",
  "rules.html",
  "team.html",
  "terms.html",
  "units.html",
];

/** A file of the web package, by its path from web/. */
export function read(path: string): string {
  // From the folder: under jsdom, Vite rewrites `new URL(…, import.meta.url)` into a page address.
  return readFileSync(`${import.meta.dirname}/../${path}`, "utf8");
}

/** The element's text with each run of whitespace one space, trimmed. */
export function words(element: Element | null | undefined): string {
  return element?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

/** The address src/contact.html links, as its text: the one contact address. */
export const CONTACT = words(JSDOM.fragment(read("src/contact.html")).querySelector("a"));

/** A page of web/, such as `index.html`, as the build serves it: with its partials put in. */
export function builtHtml(file: string): string {
  return withPartials(read(file));
}

/** A page of web/ as the build serves it, parsed. */
export function builtPage(file: string): Document {
  return new JSDOM(builtHtml(file)).window.document;
}

/** Makes the page's HTML the document. jsdom runs no module script, so none of the page's has run. */
export function showPage(page: Page): void {
  const parsed = new DOMParser().parseFromString(builtHtml(`${page}.html`), "text/html");
  document.replaceChild(document.adoptNode(parsed.documentElement), document.documentElement);
}

/** jsdom has no modal dialogs, so these open and close one as a browser would, close event included. */
export function polyfillDialogs(): void {
  const dialog = HTMLDialogElement.prototype;
  dialog.showModal = function () {
    this.setAttribute("open", "");
  };
  dialog.show = dialog.showModal;
  dialog.close = function () {
    if (!this.hasAttribute("open")) return;
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
}

/** jsdom has no scrollIntoView: this stands in for it, and lists the elements scrolled to. */
export function stubScroll(): Element[] {
  const scrolled: Element[] = [];
  Element.prototype.scrollIntoView = function () {
    scrolled.push(this);
  };
  return scrolled;
}

/** Each link's words and its address. */
export const links = (elements: Iterable<Element>): [string, string | null][] =>
  [...elements].map((a) => [words(a), a.getAttribute("href")]);

const UNSHOWN = "[hidden], dialog:not([open]), noscript, template, script, style";

/** The text under `root` that is shown: nothing hidden, and nothing in a dialog that is closed. */
export function shownText(root: Element = document.body): string {
  const shown = (element: Element): string =>
    element.matches(UNSHOWN)
      ? ""
      : [...element.childNodes]
          .map((node) => (node instanceof Element ? ` ${shown(node)} ` : (node.textContent ?? "")))
          .join("");
  return shown(root).replace(/\s+/g, " ").trim();
}

/** Whether the element is shown: neither it nor anything around it is hidden or in a closed dialog. */
export function isShown(element: Element | null | undefined): element is Element {
  return !!element && element.isConnected && !element.closest(UNSHOWN);
}

/**
 * Waits for the next frame, where a live region's words that wait for one are set, as a notice's
 * alert is after the notice is shown, so that screen readers read them whole (WCAG 4.1.3).
 */
export function frame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/** The shown button with these words on it. */
export function button(label: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll("button")].find(
    (each) => isShown(each) && words(each) === label,
  );
}

/** A call of `fetch` as the request it would send from this page. */
export function requestOf([input, init]: Parameters<typeof fetch>): Request {
  return input instanceof Request
    ? input
    : new Request(new URL(String(input), location.href), init);
}

/**
 * jsdom has no ResizeObserver and lays nothing out: this stands in for both. The function it
 * returns makes every observed element `width` pixels wide, holding content `contentWidth` wide,
 * and tells its observer.
 */
export function stubResize(): (width: number, contentWidth: number) => void {
  const observed: [Element, () => void][] = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly told: () => void) {}
      observe(target: Element): void {
        observed.push([target, this.told]);
      }
    },
  );
  return (width, contentWidth) => {
    for (const [target, told] of observed) {
      Object.defineProperties(target, {
        clientWidth: { value: width, configurable: true },
        scrollWidth: { value: Math.max(width, contentWidth), configurable: true },
      });
      told();
    }
  };
}

/**
 * The width and height of the room `css` keeps for `selector` while it is empty, by its own
 * aspect-ratio or its ::before's, beside the width and height of `drawn`'s viewBox, which they
 * should match.
 */
export function keptRoom(css: string, selector: string, drawn: Element): [string[], string[]] {
  const rule = new RegExp(
    `${selector.replace(/[.#]/g, "\\$&")}:empty(?:::before)?\\s*\\{[^}]*aspect-ratio:\\s*(\\d+)\\s*/\\s*(\\d+)`,
  );
  const kept = rule.exec(css)?.slice(1) ?? [];
  return [kept, drawn.getAttribute("viewBox")?.split(/\s+/).slice(2) ?? []];
}
