// @vitest-environment jsdom
//
// The header's account link, on play.html: "Sign in", or the signed-in name, kept on the device
// under spirecrown.account.
import { beforeEach, describe, expect, it } from "vitest";
import { ACCOUNT_KEY, rememberName, showAccountLink, signedInName } from "../src/account-link";
import { siteStorage } from "../src/storage";
import { showPage } from "./dom-helpers";
import { memory } from "./helpers";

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
    expect(link().getAttribute("href")).toBe("/account.html");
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
});
