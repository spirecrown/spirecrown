// Helpers for the tests that run in Vitest's jsdom environment, against a page of the site.
import { readFileSync } from "node:fs";

export type Page = "index" | "play" | "team";

/** Makes the page's HTML the document. jsdom runs no module script, so none of the page's has run. */
export function showPage(page: Page): void {
  // From the folder: under jsdom, Vite rewrites `new URL(…, import.meta.url)` into a page address.
  const html = readFileSync(`${import.meta.dirname}/../${page}.html`, "utf8");
  const parsed = new DOMParser().parseFromString(html, "text/html");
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

const UNSHOWN = "[hidden], dialog:not([open]), noscript, template, script, style";

/** The text under `root` that is shown: nothing hidden, and nothing in a dialog that is closed. */
export function shownText(root: Element = document.body): string {
  const read = (element: Element): string =>
    element.matches(UNSHOWN)
      ? ""
      : [...element.childNodes]
          .map((node) => (node instanceof Element ? ` ${read(node)} ` : (node.textContent ?? "")))
          .join("");
  return read(root).replace(/\s+/g, " ").trim();
}

/** Whether the element is shown: neither it nor anything around it is hidden or in a closed dialog. */
export function isShown(element: Element | null | undefined): element is Element {
  return !!element && element.isConnected && !element.closest(UNSHOWN);
}

/** The shown button with these words on it. */
export function button(words: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll("button")].find(
    (each) => isShown(each) && each.textContent?.replace(/\s+/g, " ").trim() === words,
  );
}

/** A call of `fetch` as the request it would send from this page. */
export function requestOf([input, init]: Parameters<typeof fetch>): Request {
  return input instanceof Request
    ? input
    : new Request(new URL(String(input), location.href), init);
}
