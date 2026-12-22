// @vitest-environment jsdom
//
// The page's side of offline play: registering the service worker, the update bar, and the
// functions that bring a page up to date. jsdom has no service workers, so a stand-in container
// takes the place of `navigator.serviceWorker`, and a stand-in window carries it with a `location`
// whose reloads are recorded. Each test loads the module afresh, as each page does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { frame, isShown, polyfillDialogs, words } from "./dom-helpers";

const READY = "A new version of Spirecrown is ready.";

class FakeWorker extends EventTarget {
  readonly posted: unknown[] = [];

  constructor(public state: ServiceWorkerState) {
    super();
  }

  postMessage(message: unknown): void {
    this.posted.push(message);
  }

  /** Moves to `state`, as the browser does, with a statechange event. */
  to(state: ServiceWorkerState): void {
    this.state = state;
    this.dispatchEvent(new Event("statechange"));
  }
}

class FakeRegistration extends EventTarget {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  active: FakeWorker | null = new FakeWorker("activated");
  update = vi.fn(async (): Promise<void> => undefined);

  /** A new version found: it installs, then waits. */
  found(worker = new FakeWorker("installing")): FakeWorker {
    this.installing = worker;
    this.dispatchEvent(new Event("updatefound"));
    return worker;
  }

  /** The version being installed has installed and waits. */
  installed(): void {
    const worker = this.installing;
    if (!worker) throw new Error("nothing is installing");
    this.installing = null;
    this.waiting = worker;
    worker.to("installed");
  }
}

class FakeContainer extends EventTarget {
  readonly registration = new FakeRegistration();
  register = vi.fn<
    (url: string, options?: RegistrationOptions) => Promise<FakeRegistration | undefined>
  >(async () => this.registration);

  constructor(public controller: FakeWorker | null) {
    super();
  }

  /** Another worker takes over the page. */
  takeOver(): void {
    this.controller = this.registration.waiting ?? new FakeWorker("activated");
    this.registration.waiting = null;
    this.dispatchEvent(new Event("controllerchange"));
  }
}

interface Options {
  /** Whether a worker already serves the page, as on every visit after the first. */
  controlled?: boolean;
  href?: string;
  /** Service workers as the browser has them: there, missing, or blocked, which leaves them undefined. */
  workers?: "there" | "missing" | "blocked";
}

/** A window for the page in the document, with a stand-in container where `workers` has one. */
function fakeWindow({
  controlled = true,
  href = "https://spirecrown.test/play",
  workers = "there",
}: Options = {}) {
  const container = new FakeContainer(controlled ? new FakeWorker("activated") : null);
  const { protocol, hostname } = new URL(href);
  const location = { protocol, hostname, reload: vi.fn(), assign: vi.fn() };
  const win = Object.assign(new EventTarget(), {
    document,
    navigator: {
      there: { serviceWorker: container },
      missing: {},
      blocked: { serviceWorker: undefined },
    }[workers],
    location,
  }) as unknown as Window;
  return { win, container, registration: container.registration, location };
}

/** Lets what the page started run, up to the next frame, where a moved bar's words are set. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await frame();
}

/** The module, loaded afresh, and a page started with it and loaded. */
async function started(options: Options = {}, enabled = true) {
  const offline = await import("../src/offline");
  const page = fakeWindow(options);
  offline.startOffline(page.win, enabled);
  page.win.dispatchEvent(new Event("load"));
  await settle();
  return { offline, ...page };
}

const text = () => document.querySelector(".update-text");
const actions = () => document.querySelector(".update-actions");
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".update button")].find(
    (each) => words(each) === label,
  );

const manifests = () => [...document.head.querySelectorAll('link[rel="manifest"]')];

/** Whether the bar offers the new version. */
function offered(): boolean {
  const shown = words(text()) === READY && isShown(actions());
  expect(document.documentElement.classList.contains("has-update")).toBe(shown);
  return shown;
}

beforeEach(() => {
  vi.resetModules();
  // A new body, which the bars of earlier tests' pages no longer watch.
  const body = document.createElement("body");
  body.append(document.createElement("main"));
  document.body.replaceWith(body);
  document.documentElement.classList.remove("has-update");
  for (const link of manifests()) link.remove();
  // The page is still loading until the test says it has loaded.
  Object.defineProperty(document, "readyState", { value: "loading", configurable: true });
});

afterEach(() => {
  vi.useRealTimers();
  delete (document as { readyState?: unknown }).readyState;
});

describe("offline: registering the service worker", () => {
  it("offline: registers /sw.js for the whole site once the page has loaded", async () => {
    const offline = await import("../src/offline");
    const { win, container } = fakeWindow();
    offline.startOffline(win, true);
    await settle();
    expect(container.register).not.toHaveBeenCalled();
    win.dispatchEvent(new Event("load"));
    await settle();
    expect(container.register).toHaveBeenCalledOnce();
    expect(container.register).toHaveBeenCalledWith("/sw.js", { scope: "/" });
  });

  it.each([
    ["outside a production build", {}, false],
    ["in the app, at tauri://localhost", { href: "tauri://localhost/play" }, true],
    ["in the app, at http://tauri.localhost", { href: "http://tauri.localhost/play" }, true],
    ["without service workers", { workers: "missing" }, true],
    ["where service workers are blocked", { workers: "blocked" }, true],
  ] as const)(
    "offline: registers nothing %s, and the bar's live region is there, empty",
    async (_where, options, enabled) => {
      const { container } = await started(options, enabled);
      expect(container.register).not.toHaveBeenCalled();
      expect(text()).not.toBeNull();
      expect(text()?.getAttribute("role")).toBe("status");
      expect(text()?.textContent).toBe("");
    },
  );

  // Fitting the performance budgets: a first visit, which Lighthouse measures, would download
  // the manifest beside the page.
  it("offline: a page the worker serves links the manifest, and a first visit or the app doesn't", async () => {
    await started({ controlled: false });
    expect(manifests()).toEqual([]);
    await started({ href: "tauri://localhost/play" });
    expect(manifests()).toEqual([]);
    await started();
    expect(manifests().map((link) => link.getAttribute("href"))).toEqual(["/manifest.webmanifest"]);
  });

  it("offline: a registration that fails, or that the browser answers with none, leaves the site as it is", async () => {
    const offline = await import("../src/offline");
    const answers: Promise<FakeRegistration | undefined>[] = [
      Promise.reject(new Error("blocked")),
      Promise.resolve(undefined),
    ];
    for (const answer of answers) {
      answer.catch(() => undefined);
      const { win, container } = fakeWindow();
      container.register.mockReturnValueOnce(answer);
      offline.startOffline(win, true);
      win.dispatchEvent(new Event("load"));
      await settle();
      expect(container.register).toHaveBeenCalledOnce();
      expect(await offline.ensureLatest(win)).toBe(false);
    }
  });
});

describe("offline: the update bar", () => {
  it("offline: a first install shows no bar", async () => {
    const offline = await import("../src/offline");
    const { win, container, registration } = fakeWindow({ controlled: false });
    const worker = new FakeWorker("installing");
    registration.installing = worker;
    offline.startOffline(win, true);
    win.dispatchEvent(new Event("load"));
    await settle();
    registration.installed();
    await settle();
    worker.to("activated");
    container.takeOver();
    await settle();
    expect(text()?.textContent).toBe("");
    expect(offered()).toBe(false);
  });

  it("offline: a waiting version shows the bar when no game is on the board", async () => {
    const offline = await import("../src/offline");
    const { win, registration } = fakeWindow();
    registration.waiting = new FakeWorker("installed");
    offline.startOffline(win, true);
    win.dispatchEvent(new Event("load"));
    await settle();
    expect(offered()).toBe(true);
  });

  it("offline: the bar waits during a game and shows when it ends", async () => {
    const { offline, registration } = await started();
    let busy = true;
    const recheck = offline.holdUpdates(() => busy);
    registration.found();
    registration.installed();
    await settle();
    expect(text()?.textContent).toBe("");
    expect(offered()).toBe(false);
    busy = false;
    recheck();
    expect(offered()).toBe(true);
  });

  it("offline: Update asks the waiting worker to take over, then reloads", async () => {
    const { registration, container, location } = await started();
    const waiting = registration.found();
    registration.installed();
    await settle();
    button("Update")?.click();
    expect(words(text())).toBe("Updating Spirecrown…");
    for (const label of ["Update", "Not now"]) {
      expect(button(label)?.getAttribute("aria-disabled"), label).toBe("true");
    }
    expect(waiting.posted).toEqual([{ type: "update" }]);
    expect(location.reload).not.toHaveBeenCalled();
    container.takeOver();
    await settle();
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it("offline: Not now hides the bar for this page and keeps the focus on the page", async () => {
    const { registration } = await started();
    registration.found();
    registration.installed();
    await settle();
    button("Not now")?.focus();
    button("Not now")?.click();
    expect(text()?.textContent).toBe("");
    expect(isShown(actions())).toBe(false);
    expect(offered()).toBe(false);
    expect(document.activeElement).toBe(document.querySelector("main"));

    registration.waiting = null;
    registration.found();
    registration.installed();
    await settle();
    expect(offered()).toBe(false);
  });

  // Found in the build: a modal dialog, as the result of a game, leaves the rest of the page inert,
  // so the bar goes in the dialog on top, where Update can be pressed.
  it("offline: the bar goes in the dialog open on top, and back when it closes", async () => {
    polyfillDialogs();
    const { registration } = await started();
    registration.found();
    registration.installed();
    const [result, setup] = ["result", "setup"].map((name) => {
      const dialog = document.createElement("dialog");
      dialog.className = name;
      document.body.append(dialog);
      return dialog;
    }) as [HTMLDialogElement, HTMLDialogElement];
    const bar = () => document.querySelector(".update")?.parentElement;

    result.showModal();
    await settle();
    expect(bar()).toBe(result);
    expect(offered()).toBe(true);
    setup.showModal();
    await settle();
    expect(bar()).toBe(setup);
    setup.close();
    await settle();
    expect(bar()).toBe(result);

    button("Not now")?.click();
    expect(document.activeElement).toBe(result);
    result.close();
    await settle();
    expect(bar()).toBe(document.body);
  });

  // Review: as a game ends, the result dialog opens and the bar is rechecked in one task, before
  // the dialog is seen to open. The words were set in the inert page and then moved, already
  // there, into the dialog, where screen readers needn't read them (WCAG 4.1.3).
  it("offline: a dialog opened in the task that rechecks the bar gets it first, and its words a frame later", async () => {
    polyfillDialogs();
    const { offline, registration } = await started();
    let busy = true;
    const recheck = offline.holdUpdates(() => busy);
    registration.found();
    registration.installed();
    await settle();
    const result = document.createElement("dialog");
    document.body.append(result);

    result.showModal();
    busy = false;
    recheck();
    expect(document.querySelector(".update")?.parentElement).toBe(result);
    expect(text()?.textContent).toBe("");
    await frame();
    expect(offered()).toBe(true);
  });

  it("offline: a takeover the page didn't ask for never reloads, and offers Update", async () => {
    const { container, registration, location } = await started();
    const waiting = registration.found();
    registration.installed();
    // Another tab applied the update.
    container.takeOver();
    await settle();
    expect(location.reload).not.toHaveBeenCalled();
    expect(offered()).toBe(true);
    button("Update")?.click();
    await settle();
    expect(location.reload).toHaveBeenCalledOnce();
    expect(waiting.posted).toEqual([]);
  });
});

describe("offline: bringing the page up to date", () => {
  it("offline: ensureLatest is true when a new version finishes installing", async () => {
    const { offline, win, registration } = await started();
    registration.update.mockImplementation(async () => {
      registration.found();
      setTimeout(() => registration.installed(), 10);
    });
    expect(await offline.ensureLatest(win)).toBe(true);
  });

  it("offline: ensureLatest is false offline, with nothing new, or after its wait", async () => {
    const { offline, win, registration } = await started();
    registration.update.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await offline.ensureLatest(win)).toBe(false);

    expect(await offline.ensureLatest(win)).toBe(false);

    registration.update.mockImplementation(async () => void registration.found());
    const began = Date.now();
    expect(await offline.ensureLatest(win, 50)).toBe(false);
    expect(Date.now() - began).toBeLessThan(200);
  });

  it("offline: ensureLatest is false with no registration", async () => {
    const offline = await import("../src/offline");
    expect(await offline.ensureLatest(fakeWindow().win)).toBe(false);
  });

  it("offline: ensureLatest is false at once on a page no worker serves, without asking the server", async () => {
    const { offline, win, registration } = await started({ controlled: false });
    expect(await offline.ensureLatest(win)).toBe(false);
    expect(registration.update).not.toHaveBeenCalled();
  });

  // Review: after another tab applied a new version, a friend game still started on this page's
  // old code, since nothing new was found or waited.
  it("offline: a page another tab brought up to date is outdated, and applyLatest goes to the new version at once", async () => {
    const { offline, win, container, registration, location } = await started();
    const waiting = registration.found();
    registration.installed();
    container.takeOver();
    await settle();
    expect(await offline.ensureLatest(win)).toBe(true);
    expect(registration.update).not.toHaveBeenCalled();
    expect(await offline.applyLatest(win, "/play?opponent=online&updated")).toBe(true);
    expect(location.assign).toHaveBeenCalledWith("/play?opponent=online&updated");
    expect(waiting.posted).toEqual([]);
  });

  // Review: a page on a version that never took over reloaded onto it again, and again.
  it("offline: applyLatest is false, and reloads nothing, when the new version doesn't take over in time", async () => {
    const { offline, win, registration, location } = await started();
    const waiting = registration.found();
    registration.installed();
    vi.useFakeTimers();
    const applied = offline.applyLatest(win, "/play?opponent=online&updated");
    expect(waiting.posted).toEqual([{ type: "update" }]);
    await vi.advanceTimersByTimeAsync(offline.UPDATE_WAIT_MS);
    expect(await applied).toBe(false);
    expect(location.reload).not.toHaveBeenCalled();
    expect(location.assign).not.toHaveBeenCalled();
  });

  // Review: with nothing waiting, reloadLatest reloaded at once, and the cache served the same old
  // version again.
  it("offline: reloadLatest goes to the given address after the takeover, and with none waiting asks for a new version first", async () => {
    const { offline, win, container, registration, location } = await started();
    const waiting = registration.found();
    registration.installed();
    const done = offline.reloadLatest(win, "/play?opponent=online&updated");
    expect(waiting.posted).toEqual([{ type: "update" }]);
    expect(location.assign).not.toHaveBeenCalled();
    container.takeOver();
    await done;
    expect(location.assign).toHaveBeenCalledWith("/play?opponent=online&updated");
    expect(location.reload).not.toHaveBeenCalled();

    registration.update.mockImplementationOnce(async () => {
      registration.found();
      setTimeout(() => registration.installed(), 10);
    });
    const next = offline.reloadLatest(win);
    await vi.waitFor(() => expect(registration.waiting?.posted).toEqual([{ type: "update" }]));
    expect(location.reload).not.toHaveBeenCalled();
    container.takeOver();
    await next;
    expect(location.reload).toHaveBeenCalledOnce();

    await offline.reloadLatest(win);
    expect(registration.update).toHaveBeenCalledTimes(2);
    expect(location.reload).toHaveBeenCalledTimes(2);
  });
});
