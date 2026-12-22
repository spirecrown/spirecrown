// @vitest-environment jsdom
//
// The header's account link, on play.html: "Sign in", or the signed-in name, kept on the device
// under spirecrown.account.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCOUNT_KEY,
  rememberName,
  showAccountLink,
  signedInName,
  startSync,
} from "../src/account-link";
import { siteStorage } from "../src/storage";
import { showPage } from "./dom-helpers";
import { memory } from "./helpers";

// The sync's start, which the page's sync would make.
const start = vi.hoisted(() => vi.fn());
vi.mock("../src/sync", () => ({ pageSync: () => ({ start }) }));

function link(): HTMLAnchorElement {
  const found = document.querySelector<HTMLAnchorElement>(".account-link");
  if (!found) throw new Error("play.html has no account link");
  return found;
}

/** The link's text as it shows: without the words only screen readers hear. */
function visible(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll(".visually-hidden")) hidden.remove();
  return copy.textContent ?? "";
}

describe("account link", () => {
  beforeEach(() => showPage("play"));

  it("account link: signed out it reads Sign in", () => {
    showAccountLink(document, memory());
    expect(link().textContent).toBe("Sign in");
    expect(link().getAttribute("href")).toBe("/account");
  });

  it("account link: signed in it reads the name, named Your account, keltz", () => {
    const storage = memory();
    rememberName(storage, "keltz");
    showAccountLink(document, storage);
    expect(visible(link())).toBe("keltz");
    expect(link().textContent).toBe("Your account, keltz");
  });

  it("account link: the apps have none, since their pages can't use a passkey", () => {
    const storage = memory();
    rememberName(storage, "keltz");
    showAccountLink(document, storage, true);
    expect(document.querySelector(".account-link")).toBeNull();
  });

  it("account link: a sign-in in another tab shows at once", () => {
    const storage = memory();
    showAccountLink(document, storage);
    // Another tab signs in: the storage event fires here, and only for other tabs' writes.
    storage.setItem(ACCOUNT_KEY, "keltz");
    window.dispatchEvent(new StorageEvent("storage", { key: ACCOUNT_KEY }));
    expect(visible(link())).toBe("keltz");
    storage.removeItem(ACCOUNT_KEY);
    window.dispatchEvent(new StorageEvent("storage", { key: "spirecrown.seats" }));
    expect(visible(link())).toBe("keltz");
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect(link().textContent).toBe("Sign in");
  });

  it("account link: signing out forgets the name, and blocked storage keeps the link at Sign in", () => {
    const storage = memory();
    rememberName(storage, "keltz");
    rememberName(storage, null);
    expect(signedInName(storage)).toBeNull();
    const blocked = siteStorage(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    rememberName(blocked, "keltz");
    rememberName(blocked, null);
    expect(signedInName(blocked)).toBeNull();
    const full = {
      ...memory(),
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    };
    rememberName(full, "keltz");
    showAccountLink(document, full);
    expect(link().textContent).toBe("Sign in");
  });

  // Play now and the team page have no room in their budgets for the sync, and a signed-out page
  // has no use for it.
  it("account link: startSync loads and starts the sync only on a page opened signed in", async () => {
    const storage = memory();
    startSync(storage, new EventTarget() as Window);
    await vi.dynamicImportSettled();
    expect(start).not.toHaveBeenCalled();
    rememberName(storage, "keltz");
    startSync(storage, new EventTarget() as Window);
    await vi.dynamicImportSettled();
    expect(start).toHaveBeenCalledOnce();
  });

  // Review: a page open while signed out never synced after a sign-in in another tab, or one
  // made before Back brought the page from the back/forward cache.
  it("account link: startSync starts the sync once a sign-in elsewhere shows here", async () => {
    start.mockClear();
    const storage = memory();
    const win = new EventTarget() as Window;
    startSync(storage, win);
    rememberName(storage, "keltz");
    win.dispatchEvent(new StorageEvent("storage", { key: "spirecrown.seats" }));
    win.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
    await vi.dynamicImportSettled();
    expect(start).not.toHaveBeenCalled();
    win.dispatchEvent(new StorageEvent("storage", { key: ACCOUNT_KEY }));
    win.dispatchEvent(new StorageEvent("storage", { key: ACCOUNT_KEY }));
    await vi.dynamicImportSettled();
    expect(start).toHaveBeenCalledOnce();

    // Back brings a page that was away while another page signed in.
    start.mockClear();
    const away = memory();
    const back = new EventTarget() as Window;
    startSync(away, back);
    rememberName(away, "keltz");
    back.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    await vi.dynamicImportSettled();
    expect(start).toHaveBeenCalledOnce();
  });
});
