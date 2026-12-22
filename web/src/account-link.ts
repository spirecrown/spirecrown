// The header's link to the account page: "Sign in", or the signed-in player's name. The name is
// kept on the device, so every page's header draws it at once without asking the server; the
// account page corrects it whenever the server answers.
import { html } from "./dom";
import { inApp } from "./site";
import { siteStorage } from "./storage";
import type { SiteStore, Store } from "./storage";

export const ACCOUNT_KEY = "spirecrown.account";

/** The name the device is signed in as, or null. */
export function signedInName(storage: Store): string | null {
  return storage.getItem(ACCOUNT_KEY);
}

/** Keeps the signed-in name, or forgets it on signing out. */
export function rememberName(storage: SiteStore, name: string | null): void {
  try {
    if (name) storage.setItem(ACCOUNT_KEY, name);
    else storage.removeItem(ACCOUNT_KEY);
  } catch {
    // Storage full or blocked: the header reads "Sign in" until the account page is opened.
  }
}

/**
 * Keeps the teams and settings in step with the account from when the page in `win` is signed in:
 * as it opens, or once another tab signs in, or a page that Back brings shows a sign-in made while
 * it was away. The sync's code loads only then, so a page never signed in never loads it.
 */
export function startSync(storage: SiteStore = siteStorage(), win: Window = window): void {
  let started = false;
  const start = () => {
    if (started || signedInName(storage) === null) return;
    started = true;
    import("./sync").then(
      ({ pageSync }) => pageSync().start(),
      (error: unknown) => reportError(error),
    );
  };
  start();
  win.addEventListener("storage", (event) => {
    if (event.key === ACCOUNT_KEY || event.key === null) start();
  });
  win.addEventListener("pageshow", (event) => {
    if (event.persisted) start();
  });
}

/** The documents whose headers follow another tab's sign-in already, and the storage each reads. */
const following = new WeakMap<Document, SiteStore>();

/**
 * Fills each header's `.account-link`: "Sign in", or the name, which screen readers hear as "Your
 * account, keltz" so that the link's name holds its visible text (WCAG 2.5.3). It follows a
 * sign-in or sign-out in another tab at once; calling it again redraws. In the apps it removes the
 * link: a passkey works only on the site's own pages, so an app signs in through the system
 * browser, which none of them opens yet.
 */
export function showAccountLink(
  doc: Document,
  storage: SiteStore = siteStorage(),
  app = inApp(),
): void {
  const links = doc.querySelectorAll(".account-link");
  if (app) {
    for (const link of links) link.remove();
    return;
  }
  const name = signedInName(storage);
  for (const link of links) {
    const hidden = () => html(doc, "span", { class: "visually-hidden" }, "Your account, ");
    link.replaceChildren(...(name ? [hidden(), name] : ["Sign in"]));
  }
  const view = doc.defaultView;
  const followed = following.has(doc);
  following.set(doc, storage);
  if (!view || followed) return;
  view.addEventListener("storage", (event) => {
    if (event.key === ACCOUNT_KEY || event.key === null)
      showAccountLink(doc, following.get(doc) ?? storage);
  });
}
