// Helpers for the tests of the site's pages: their files, their text, and, in Vitest's jsdom
// environment, the page itself.
import { readFileSync } from "node:fs";
import axe from "axe-core";
import { JSDOM } from "jsdom";
import { withPartials } from "../scripts/partials";
import { vi } from "vitest";

export type Page =
  | "index"
  | "play"
  | "team"
  | "game"
  | "games"
  | "rules"
  | "units"
  | "learn"
  | "account"
  | "mod"
  | "profile"
  | "leaderboard"
  | "tournaments"
  | "tournament";

/** Every page of web/, each an input of the build. */
export const PAGES = [
  "account.html",
  "game.html",
  "games.html",
  "index.html",
  "leaderboard.html",
  "learn.html",
  "mod.html",
  "play.html",
  "privacy.html",
  "profile.html",
  "rules.html",
  "team.html",
  "terms.html",
  "tournament.html",
  "tournaments.html",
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

/** Puts the page's stylesheets in it as style elements, since jsdom loads no linked sheet. */
export function loadSheets(): void {
  for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
    const css = readFileSync(`${import.meta.dirname}/..${link.getAttribute("href")}`, "utf8");
    link.replaceWith(Object.assign(document.createElement("style"), { textContent: css }));
  }
}

/**
 * jsdom has no modal dialogs, so these open and close one as a browser would, return value and
 * close event included.
 */
export function polyfillDialogs(): void {
  const dialog = HTMLDialogElement.prototype;
  dialog.showModal = function () {
    this.setAttribute("open", "");
  };
  dialog.show = dialog.showModal;
  dialog.close = function (value?: string) {
    if (!this.hasAttribute("open")) return;
    if (value !== undefined) this.returnValue = value;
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

/**
 * jsdom's blobs and files can't be read as streams, which a browser's can. This gives them
 * `stream`, so that a page may compress a record here as it does in a browser.
 */
export function polyfillBlobStreams(): void {
  if ("stream" in Blob.prototype) return;
  Object.defineProperty(Blob.prototype, "stream", {
    configurable: true,
    writable: true,
    value(this: Blob): ReadableStream<Uint8Array> {
      const read = this.arrayBuffer();
      return new ReadableStream({
        async start(controller) {
          controller.enqueue(new Uint8Array(await read));
          controller.close();
        },
      });
    },
  });
}

/**
 * Presses a button. jsdom submits no form to its dialog, so the submit button of a
 * `method="dialog"` form closes the dialog here, with the button's value, as a browser does unless
 * the page cancelled the submit.
 */
export function press(control: HTMLButtonElement | undefined): void {
  if (!control) throw new Error("no such button to press");
  let cancelled = false;
  const heard = (event: Event) => (cancelled = event.defaultPrevented);
  window.addEventListener("submit", heard);
  control.click();
  window.removeEventListener("submit", heard);
  const dialog = control.closest("dialog");
  const submits = control.type === "submit" && control.form?.getAttribute("method") === "dialog";
  if (dialog?.hasAttribute("open") && submits && !cancelled) dialog.close(control.value);
}

/** Sets or removes a part of `navigator` that jsdom lacks. */
export function browserHas(name: "clipboard" | "share", value: unknown): void {
  if (value === undefined) Reflect.deleteProperty(navigator, name);
  else Object.defineProperty(navigator, name, { configurable: true, value });
}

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

/** Whether the element this selector finds is shown. */
export function shown(selector: string): boolean {
  return isShown(document.querySelector(selector));
}

/** The words of the element this selector finds, as they read, shown or not; none if there is none. */
export function text(selector: string): string {
  return words(document.querySelector(selector));
}

/** The words of each element this selector finds, as they read. */
export function each(selector: string): string[] {
  return [...document.querySelectorAll(selector)].map(words);
}

/** The shown button with these words on it. */
export function button(label: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll("button")].find(
    (each) => isShown(each) && words(each) === label,
  );
}

/** The tab is hidden, or shown again, and the page hears of it. */
export function visibility(state: "hidden" | "visible"): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

/** The link that reads as this, shown or not. */
export function anchor(reads: string): HTMLAnchorElement | undefined {
  return [...document.querySelectorAll("a")].find((each) => words(each) === reads);
}

/**
 * The page's axe-core violations, each with the elements it names, for a test on a clock wound by
 * hand: axe-core keeps its own time, so the real clock runs while it reads the page.
 */
export async function violations() {
  vi.useRealTimers();
  // jsdom lays nothing out and reads no stylesheet, so colors are checked where the styles are.
  const found = await axe.run(document, { rules: { "color-contrast": { enabled: false } } });
  vi.useFakeTimers();
  return found.violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)]);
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

/**
 * Asks for the browser's menu on the target as a finger held on it does, a mouse's right click,
 * or Shift+F10, and says whether the page let it open.
 */
export function askForMenu(target: Element, by: "finger" | "mouse" | "key" = "finger"): boolean {
  const win = target.ownerDocument.defaultView as Window & typeof globalThis;
  target.dispatchEvent(
    by === "key"
      ? new win.KeyboardEvent("keydown", { bubbles: true, key: "F10", shiftKey: true })
      : new win.PointerEvent("pointerdown", {
          bubbles: true,
          pointerType: by === "finger" ? "touch" : "mouse",
        }),
  );
  return target.dispatchEvent(
    new win.MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
  );
}
