// How to play: the rules page's diagrams, and the dialog that shows the rules page in a game.
// Nothing here imports the engine as it loads; the diagrams' code, which needs the WebAssembly,
// is imported when they are drawn, so the page's words never wait for it.
import { documentOf, failureAlert, find, goToHeading, html } from "./dom";
import { adoptLinks, pageDialog, plainClick } from "./page-dialog";

type Diagrams = typeof import("./rules-diagrams");
type Load = () => Promise<Diagrams>;
type Shown = ReturnType<typeof pageDialog>;

const PAGE = "/rules.html";
/** The rules page's ids in the dialog, kept apart from the page's own. */
const PREFIX = "rules-";

const TITLE = "How to play";
const LOADING = "Loading How to play…";
const FAILED = "How to play couldn't load. Check your connection, then try again.";
const TRY_AGAIN = "Try again";
const NOT_DRAWN = "This picture couldn't be drawn. The words beside it say the same.";
/** The dialog's note on the play page. */
export const KEEPS_RUNNING =
  "The game behind this stays as it is, and its turn timer, if it has one, keeps running.";
/** The note in a lesson, which has no turn timer. */
export const STAYS = "The game behind this stays as it is.";

const loadDiagrams: Load = () => import("./rules-diagrams");

/** Draws every diagram under `root`, or says in each box that it couldn't be drawn. */
export async function showDiagrams(root: ParentNode, load: Load = loadDiagrams): Promise<void> {
  try {
    (await load()).drawDiagrams(root);
  } catch (error) {
    const doc = documentOf(root);
    for (const box of root.querySelectorAll("[data-diagram]")) {
      box.replaceChildren(html(doc, "p", { class: "not-drawn" }, NOT_DRAWN));
    }
    reportError(error);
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
  adoptLinks(adopted, app);
  for (const link of adopted.querySelectorAll('a[href^="#"]')) {
    link.setAttribute("href", PAGE + (link.getAttribute("href") ?? ""));
  }
  for (const heading of adopted.querySelectorAll("h2, h3")) heading.setAttribute("tabindex", "-1");
  return adopted;
}

/** Makes the header's link to /rules.html open the page in a dialog. `open` opens it at a part, by its id on the rules page. */
export function wireHowToPlay(
  doc: Document,
  options: { note?: string; fetchPage?: typeof fetch; load?: Load; app?: boolean } = {},
): { open(part?: string): Promise<void> } {
  const { note, fetchPage = fetch, load, app } = options;
  let parts: Shown | null = null;
  /** The article once it is in the dialog. A failure isn't kept, so the next try fetches again. */
  let article: HTMLElement | null = null;
  let loading: Promise<boolean> | null = null;

  function goTo(part: string): void {
    const heading = doc.getElementById(PREFIX + part);
    if (heading) goToHeading(heading);
  }

  function build() {
    const built = pageDialog(doc, { id: "how-to-play", title: TITLE, href: PAGE, note, app });
    built.body.addEventListener("click", (event) => {
      const link = (event.target as Element).closest(`a[href^="${PAGE}#"]`);
      if (!link || !plainClick(event)) return;
      event.preventDefault();
      goTo((link.getAttribute("href") ?? "").slice(PAGE.length + 1));
    });
    return built;
  }

  async function fetchArticle(app: boolean): Promise<HTMLElement> {
    const response = await fetchPage(PAGE);
    if (!response.ok) throw new Error(`${PAGE} answered ${response.status}`);
    const page = new DOMParser().parseFromString(await response.text(), "text/html");
    return adopt(doc, find(page, "article.rules"), app);
  }

  /** Puts the article in the dialog, fetching it the first time; false if it couldn't load. */
  function fillIn(shown: Shown): Promise<boolean> {
    const { body, heading } = shown;
    if (article) return Promise.resolve(true);
    loading ??= (async () => {
      body.replaceChildren(html(doc, "p", { class: "loading", role: "status" }, LOADING));
      try {
        const fetched = await fetchArticle(shown.app);
        body.replaceChildren(fetched);
        article = fetched;
        await showDiagrams(fetched, load);
        return true;
      } catch (error) {
        body.replaceChildren(
          failureAlert(doc, FAILED, TRY_AGAIN, () => {
            heading.focus();
            void fillIn(shown);
          }),
        );
        reportError(error);
        return false;
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  async function open(part?: string): Promise<void> {
    parts ??= build();
    parts.show(TITLE, PAGE);
    if ((await fillIn(parts)) && part) goTo(part);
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
