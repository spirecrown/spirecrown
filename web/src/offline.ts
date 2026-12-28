// The page's side of offline play. It registers the service worker, /sw.js, which keeps the site
// on the device, and shows a bar when a new version is ready, but never in the middle of a game.
// Every reload a page offers goes through `reloadLatest`, so that it brings the new version.
import { html, nextFrame, setText } from "./dom";
import { inApp } from "./site";

/**
 * How long the page waits for a new version: long enough for its files on a slow phone network,
 * short enough that a stalled check doesn't hold up a game.
 */
export const UPDATE_WAIT_MS = 10_000;

const READY = "A new version of Spirecrown is ready.";
const UPDATING = "Updating Spirecrown…";

/** The registration, once the page has one; null when it registers nothing. */
let registered: Promise<ServiceWorkerRegistration | null> = Promise.resolve(null);
let registration: ServiceWorkerRegistration | null = null;
/** Whether the page has work a reload would lose, which holds the bar back. */
let busy = () => false;
/** Whether this page asked for the takeover, which then reloads it. */
let asked = false;
/** Another tab applied the new version under this page. */
let takenOver = false;
/** Not now was pressed: the new version waits for the next visit. */
let dismissed = false;
let refresh = () => {};

const wait = (ms: number) => new Promise<false>((resolve) => setTimeout(resolve, ms, false));

/** Resolves once `worker` has installed, or failed to. */
function installed(worker: ServiceWorker): Promise<void> {
  return new Promise((resolve) => {
    const settled = () => worker.state !== "installing" && worker.state !== "parsed";
    if (settled()) return resolve();
    worker.addEventListener("statechange", () => {
      if (settled()) resolve();
    });
  });
}

/**
 * Registers /sw.js for the whole site: the one worker, which keeps the site offline and shows the
 * notifications. Null where the browser blocks service workers, by answering with no registration
 * or by refusing, as some private windows do: the site works online as it is.
 */
export async function registerWorker<Registration>(container: {
  register(url: string, options: RegistrationOptions): Promise<Registration | undefined>;
}): Promise<Registration | null> {
  try {
    return (await container.register("/sw.js", { scope: "/" })) ?? null;
  } catch {
    return null;
  }
}

/**
 * Registers /sw.js for the whole site once the page has loaded, in a production build on the site
 * and in a browser with service workers, and puts the update bar on the page, empty until needed.
 * A page the worker serves links the web app manifest, so the site offers to install only once it
 * plays offline, and a first visit doesn't download the manifest beside the page.
 */
export function startOffline(win: Window = window, enabled = import.meta.env.PROD): void {
  const doc = win.document;
  // Absent, or undefined where the browser blocks service workers.
  const container = win.navigator.serviceWorker ?? null;
  const text = html(doc, "p", { class: "update-text", role: "status" });
  const update = html(doc, "button", { type: "button", class: "primary" }, "Update");
  const notNow = html(doc, "button", { type: "button" }, "Not now");
  const actions = html(doc, "p", { class: "update-actions", hidden: "" }, update, notNow);
  const bar = html(doc, "div", { class: "update" }, text, actions);
  let updating = false;
  /**
   * The dialogs open, the last opened last. A modal dialog makes the rest of the page inert, so
   * the bar goes in the top one, where it can still be used.
   */
  const dialogs: HTMLElement[] = [];
  const top = () => dialogs.at(-1) ?? doc.body;
  doc.body.append(bar);

  const show = () => {
    if (updating) return;
    const controlled = container?.controller != null;
    const ready = (registration?.waiting != null && controlled) || takenOver;
    const shown = ready && !dismissed && !busy();
    setText(text, shown ? READY : "");
    actions.hidden = !shown;
    doc.documentElement.classList.toggle("has-update", shown);
  };
  // The document's own window, whose classes its elements are made from.
  const view = doc.defaultView ?? window;
  const track = (changes: MutationRecord[]) => {
    for (const { target } of changes) {
      if (target instanceof view.HTMLDialogElement) {
        const at = dialogs.indexOf(target);
        if (at >= 0) dialogs.splice(at, 1);
        if (target.open) dialogs.push(target);
      }
    }
  };
  const observer = new view.MutationObserver((changes) => {
    track(changes);
    refresh();
  });
  observer.observe(doc.body, { attributeFilter: ["open"], subtree: true });

  refresh = () => {
    // A dialog opened in this task, as the result is when a game ends, is on top already.
    track(observer.takeRecords());
    if (top() === bar.parentElement) return show();
    top().append(bar);
    // A live region is read only when its words change after it is in the accessibility tree, so
    // the words for a bar just moved wait a frame.
    nextFrame(doc, show);
  };

  update.addEventListener("click", () => {
    if (updating) return;
    updating = true;
    setText(text, UPDATING);
    for (const button of [update, notNow]) button.setAttribute("aria-disabled", "true");
    void reloadLatest(win);
  });
  notNow.addEventListener("click", () => {
    if (updating) return;
    dismissed = true;
    refresh();
    // The focus was on a button now hidden; it stays on the page, or in the dialog the bar is in.
    const place = dialogs.at(-1) ?? doc.querySelector<HTMLElement>("main") ?? doc.body;
    if (!place.hasAttribute("tabindex")) place.tabIndex = -1;
    place.focus();
  });

  if (!enabled || !container || inApp(win.location)) return;
  const hadController = container.controller !== null;
  if (hadController) {
    doc.head.append(html(doc, "link", { rel: "manifest", href: "/manifest.webmanifest" }));
  }
  container.addEventListener("controllerchange", () => {
    // On the first install the worker claims the page, which is no new version.
    if (!asked && hadController) takenOver = true;
    refresh();
  });

  const watch = (worker: ServiceWorker | null) => {
    if (worker) void installed(worker).then(refresh);
  };
  const register = async () => {
    registration = await registerWorker(container);
    const found = registration;
    if (!found) return null;
    found.addEventListener("updatefound", () => watch(found.installing));
    watch(found.installing);
    refresh();
    return found;
  };
  registered = new Promise((resolve) => {
    // After the page has loaded, so that downloading the offline copy doesn't slow it.
    if (doc.readyState === "complete") resolve(register());
    else win.addEventListener("load", () => resolve(register()), { once: true });
  });
}

/**
 * Holds the update bar back while `busy` says the page has work a reload would lose: a game on
 * the board, or a team not saved. Returns `recheck`, which shows or hides the bar as things stand.
 */
export function holdUpdates(working: () => boolean): () => void {
  busy = working;
  return () => refresh();
}

/**
 * Whether a new version is ready to apply: at once on a page another tab has brought up to date,
 * and otherwise asks the server for /sw.js, and waits for a new version to install, at most
 * `waitMs`. False offline, with nothing new, or when it takes longer, and at once on a page no
 * worker serves, which came from the server and is its version.
 */
export async function ensureLatest(
  win: Window = window,
  waitMs = UPDATE_WAIT_MS,
): Promise<boolean> {
  if (!win.navigator.serviceWorker?.controller) return false;
  if (takenOver) return true;
  const check = async () => {
    const found = await registered;
    if (!found) return false;
    await found.update();
    if (found.installing) await installed(found.installing);
    return found.waiting !== null;
  };
  return Promise.race([check().catch(() => false), wait(waitMs)]);
}

const go = (win: Window, to?: string) =>
  to === undefined ? win.location.reload() : win.location.assign(to);

/**
 * Applies the version waiting: once it takes over, reloads the page, or goes to `to`, and is
 * true; at once on a page another tab has brought up to date, where a reload brings the new
 * version. False, leaving the page as it is, with none waiting or when it hasn't taken over within
 * UPDATE_WAIT_MS, so that a game can go ahead on this version instead of reloading again.
 */
export async function applyLatest(win: Window = window, to?: string): Promise<boolean> {
  if (takenOver) {
    go(win, to);
    return true;
  }
  const waiting = registration?.waiting;
  if (!waiting) return false;
  asked = true;
  const changed = new Promise<true>((resolve) =>
    win.navigator.serviceWorker.addEventListener("controllerchange", () => resolve(true), {
      once: true,
    }),
  );
  waiting.postMessage({ type: "update" });
  const applied = await Promise.race([changed, wait(UPDATE_WAIT_MS)]);
  if (applied) go(win, to);
  return applied;
}

/**
 * Reloads the page, or goes to `to`, on the newest version. With none waiting it checks for one
 * first, since the page is served from the cache and a plain reload brings back this version.
 * It reloads either way, after at most UPDATE_WAIT_MS for the check and as long for the takeover.
 */
export async function reloadLatest(win: Window = window, to?: string): Promise<void> {
  if (!registration?.waiting) await ensureLatest(win);
  if (!(await applyLatest(win, to))) go(win, to);
}
