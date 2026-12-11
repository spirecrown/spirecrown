// How to play: the rules page's diagrams, and the dialog that shows the rules page in a game.
// Nothing here imports the engine as it loads; the diagrams' code, which needs the WebAssembly,
// is imported when they are drawn, so the page's words never wait for it.
import { documentOf, failureAlert, html } from "./dom";
import { inApp } from "./site";

type Diagrams = typeof import("./rules-diagrams");
type Load = () => Promise<Diagrams>;

const PAGE = "/rules.html";
/** The rules page's ids in the dialog, kept apart from the page's own. */
const PREFIX = "rules-";

const TITLE = "How to play";
const NEW_TAB = "Open in a new tab";
const CLOSE = "Close";
const LOADING = "Loading How to play…";
const FAILED = "How to play couldn't load. Check your connection, then try again.";
const TRY_AGAIN = "Try again";
const IN_NEW_TAB = ", in a new tab";
const NOT_DRAWN = "This picture couldn't be drawn. The words beside it say the same.";
/** The dialog's note on the play page. */
export const KEEPS_RUNNING =
  "The game behind this stays as it is, and its turn timer, if it has one, keeps running.";

const loadDiagrams: Load = () => import("./rules-diagrams");

/** A click with no key held and the main button: one a link may take over. */
function plainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}

/** Draws every diagram under `root`, or says in each box that it couldn't be drawn. */
export async function showDiagrams(root: ParentNode, load: Load = loadDiagrams): Promise<void> {
  try {
    (await load()).drawDiagrams(root);
  } catch (error) {
    const doc = documentOf(root);
    for (const box of root.querySelectorAll("[data-diagram]")) {
      box.replaceChildren(html(doc, "p", { class: "not-drawn" }, NOT_DRAWN));
    }
    console.error(error);
  }
}

/**
 * The rules page's article, made to live in another page: its ids prefixed, its in-page links
 * pointed at the rules page, its links elsewhere opened in a new tab, and its headings focusable.
 * The apps have one window, so there a link to another page becomes its words.
 */
function adopt(doc: Document, article: Element, app: boolean): HTMLElement {
  const adopted = doc.adoptNode(article) as HTMLElement;
  for (const element of adopted.querySelectorAll("[id]")) element.id = PREFIX + element.id;
  for (const element of adopted.querySelectorAll("[aria-labelledby]")) {
    const ids = element.getAttribute("aria-labelledby")?.split(" ") ?? [];
    element.setAttribute("aria-labelledby", ids.map((id) => PREFIX + id).join(" "));
  }
  for (const link of adopted.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const href = link.getAttribute("href") ?? "";
    if (href.startsWith("#")) {
      link.setAttribute("href", PAGE + href);
    } else if (app) {
      link.replaceWith(...link.childNodes);
    } else {
      link.target = "_blank";
      link.append(html(doc, "span", { class: "visually-hidden" }, IN_NEW_TAB));
    }
  }
  for (const heading of adopted.querySelectorAll("h2, h3")) heading.setAttribute("tabindex", "-1");
  return adopted;
}

/** Makes the header's link to /rules.html open the page in a dialog. `open` opens it at a part, by its id on the rules page. */
export function wireHowToPlay(
  doc: Document,
  options: { note?: string; fetchPage?: typeof fetch; load?: Load; app?: boolean } = {},
): { open(part?: string): Promise<void> } {
  const { note, fetchPage = fetch, load } = options;
  // Asked when the dialog opens, not as it is wired, so pages and tests without a location can wire it.
  const app = () => options.app ?? inApp();
  let parts: { dialog: HTMLDialogElement; heading: HTMLElement; body: HTMLElement } | null = null;
  /** The article once it is in the dialog. A failure isn't kept, so the next try fetches again. */
  let article: HTMLElement | null = null;
  let loading: Promise<boolean> | null = null;
  /** What had the focus when the dialog opened, which gets it back when the dialog closes. */
  let opener: Element | null = null;

  function goTo(part: string): void {
    const heading = doc.getElementById(PREFIX + part);
    if (!heading) return;
    heading.scrollIntoView({ block: "start" });
    heading.focus({ preventScroll: true });
  }

  function build() {
    const heading = html(doc, "h2", { id: "how-to-play-heading", tabindex: -1 }, TITLE);
    const close = html(doc, "button", { type: "button", class: "close" }, CLOSE);
    const body = html(doc, "div", { class: "how-to-play-body" });
    const dialog = html(
      doc,
      "dialog",
      {
        class: "how-to-play",
        "aria-labelledby": "how-to-play-heading",
        ...(note ? { "aria-describedby": "how-to-play-note" } : {}),
        closedby: "any",
      },
      html(
        doc,
        "div",
        { class: "how-to-play-bar" },
        heading,
        ...(app() ? [] : [html(doc, "a", { href: PAGE, target: "_blank" }, NEW_TAB)]),
        close,
      ),
      ...(note
        ? [html(doc, "p", { id: "how-to-play-note", class: "how-to-play-note" }, note)]
        : []),
      body,
    );
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => (opener as HTMLElement | null)?.focus());
    body.addEventListener("click", (event) => {
      const link = (event.target as Element).closest(`a[href^="${PAGE}#"]`);
      if (!link || !plainClick(event)) return;
      event.preventDefault();
      goTo((link.getAttribute("href") ?? "").slice(PAGE.length + 1));
    });
    doc.body.append(dialog);
    return { dialog, heading, body };
  }

  async function fetchArticle(): Promise<HTMLElement> {
    const response = await fetchPage(PAGE);
    if (!response.ok) throw new Error(`${PAGE} answered ${response.status}`);
    const page = new DOMParser().parseFromString(await response.text(), "text/html");
    const found = page.querySelector("article.rules");
    if (!found) throw new Error(`${PAGE} has no article.rules`);
    return adopt(doc, found, app());
  }

  /** Puts the article in the dialog, fetching it the first time; false if it couldn't load. */
  function fillIn(body: HTMLElement, heading: HTMLElement): Promise<boolean> {
    if (article) return Promise.resolve(true);
    loading ??= (async () => {
      body.replaceChildren(html(doc, "p", { class: "loading", role: "status" }, LOADING));
      try {
        const fetched = await fetchArticle();
        body.replaceChildren(fetched);
        article = fetched;
        await showDiagrams(fetched, load);
        return true;
      } catch (error) {
        body.replaceChildren(
          failureAlert(doc, FAILED, TRY_AGAIN, () => {
            heading.focus();
            void fillIn(body, heading);
          }),
        );
        console.error(error);
        return false;
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  async function open(part?: string): Promise<void> {
    parts ??= build();
    const { dialog, heading, body } = parts;
    if (!dialog.open) {
      opener = doc.activeElement;
      dialog.showModal();
    }
    heading.focus();
    if ((await fillIn(body, heading)) && part) goTo(part);
  }

  const link = doc.querySelector<HTMLAnchorElement>(`.play-header a[href="${PAGE}"]`);
  link?.addEventListener("click", (event) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    // Safari doesn't focus a link that is clicked, and the focus comes back to it on close.
    link.focus();
    void open();
  });
  return { open };
}
