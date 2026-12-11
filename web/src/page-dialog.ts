// The dialog that shows another page's words over a game or a team in progress, as How to play
// and the unit guide do: a title bar with the heading, "Open in a new tab", and Close, an
// optional note, and a body for the words.
import { html } from "./dom";
import { inApp } from "./site";

const NEW_TAB = "Open in a new tab";
const CLOSE = "Close";
const IN_NEW_TAB = ", in a new tab";

/** A click with no key held and the main button: one a link may take over. */
export function plainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}

/**
 * Makes every link under `root` open in a new tab, and say so, except those `stay` matches: by
 * default, links within the page. The apps have one window, so there such a link becomes its words.
 */
export function adoptLinks(root: ParentNode, app: boolean, stay = '[href^="#"]'): void {
  for (const link of root.querySelectorAll<HTMLAnchorElement>(`a[href]:not(${stay})`)) {
    if (app) {
      link.replaceWith(...link.childNodes);
    } else {
      link.target = "_blank";
      link.append(html(link.ownerDocument, "span", { class: "visually-hidden" }, IN_NEW_TAB));
    }
  }
}

/**
 * Builds the dialog, named by its heading and described by its note, if any. `show` puts a title
 * and an address in its bar, opens it if it is closed, and focuses the heading. When it closes,
 * the focus goes back to what had it when it opened, if that is still shown, or else to
 * `fallback`'s element. The apps have one window, so there (`app`, by default where the page
 * runs) the bar has no new-tab link.
 */
export function pageDialog(
  doc: Document,
  options: {
    id: string;
    title: string;
    href: string;
    note?: string | undefined;
    fallback?: (() => HTMLElement | null) | undefined;
    app?: boolean | undefined;
  },
): {
  dialog: HTMLDialogElement;
  heading: HTMLElement;
  body: HTMLElement;
  /** Whether the dialog is in one of the apps, for `adoptLinks`. */
  app: boolean;
  show(title: string, href: string): void;
} {
  const { id, title, href, note, fallback, app = inApp() } = options;
  const heading = html(doc, "h2", { id: `${id}-heading`, tabindex: -1 }, title);
  const newTab = html(doc, "a", { href, target: "_blank" }, NEW_TAB);
  const close = html(doc, "button", { type: "button", class: "close" }, CLOSE);
  const body = html(doc, "div", { class: "page-dialog-body" });
  const dialog = html(
    doc,
    "dialog",
    {
      id,
      class: "page-dialog",
      "aria-labelledby": heading.id,
      ...(note ? { "aria-describedby": `${id}-note` } : {}),
      closedby: "any",
    },
    html(doc, "div", { class: "page-dialog-bar" }, heading, ...(app ? [] : [newTab]), close),
    ...(note ? [html(doc, "p", { id: `${id}-note`, class: "page-dialog-note" }, note)] : []),
    body,
  );
  /** What had the focus when the dialog opened, which gets it back when the dialog closes. */
  let opener: Element | null = null;
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    const back = opener?.isConnected && !opener.closest("[hidden]") ? opener : fallback?.();
    (back as HTMLElement | null | undefined)?.focus();
  });
  doc.body.append(dialog);

  function show(words: string, address: string): void {
    heading.textContent = words;
    newTab.setAttribute("href", address);
    if (!dialog.open) {
      opener = doc.activeElement;
      dialog.showModal();
    }
    heading.focus();
  }

  return { dialog, heading, body, app, show };
}
