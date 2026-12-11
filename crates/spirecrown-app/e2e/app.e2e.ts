// What only the desktop app does: restarting from its window, the home address, and handing
// outside pages to the default browser. shared.e2e.ts has the tests every app passes.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { $, browser, expect } from "@wdio/globals";
import { loaded, path, visit } from "./pages";
import { ORIGIN } from "./server";
import { OPENED, restart } from "./wdio.conf";

/** Clicks a link the test adds to the page, after clearing what the app has handed over. */
async function follow(href: string, target = ""): Promise<void> {
  rmSync(OPENED, { force: true });
  await browser.execute(
    (href, target) => {
      document.querySelector("#followed")?.remove();
      const link = document.createElement("a");
      link.href = href;
      link.target = target;
      link.id = "followed";
      link.textContent = "Followed";
      document.body.prepend(link);
    },
    href,
    target,
  );
  await $("#followed").click();
}

/** The addresses the app has handed to the default browser, once it has handed one. */
async function opened(): Promise<string[]> {
  await browser.waitUntil(async () => existsSync(OPENED), {
    timeoutMsg: "no address was handed to the browser",
  });
  return readFileSync(OPENED, "utf8").trimEnd().split("\n");
}

describe("the desktop app", () => {
  it("keeps a saved team after a restart", async () => {
    await browser.execute(() => localStorage.clear());
    await visit("/team.html");
    await $("#save").click();
    const saved = () =>
      browser.execute(() =>
        [...document.querySelectorAll("#saved-list [data-id]")].map((team) => team.textContent),
      );
    expect(await saved()).toHaveLength(1);

    await restart();
    // The reopened window is still loading its first page, which a single read can miss.
    await browser.waitUntil(async () => (await path()) === "/play.html", {
      timeoutMsg: "the app didn't reopen on the board",
    });
    await visit("/team.html");
    expect(await saved()).toHaveLength(1);
  });

  it("goes to the board from the home address", async () => {
    // From another page, so that ending on the board shows the home page sent the window there.
    await visit("/team.html");
    await browser.url(`${ORIGIN}/`);
    await browser.waitUntil(async () => (await path()) === "/play.html", {
      timeoutMsg: "the home address stayed",
    });
  });

  // Review: the link opened the default browser on every run, and the test never checked that it
  // did. The test build writes each address it hands over to OPENED instead.
  it("opens outside pages in the default browser, not the window", async () => {
    await loaded();
    const before = await path();
    await follow("https://example.com/");
    expect(await opened()).toEqual(["https://example.com/"]);
    expect(await path()).toBe(before);
  });

  // Review: a new window went to the default browser whatever its address, the app's own pages
  // included. The outside page after it shows the handler has run, and it is the only address.
  it("keeps the app's own pages out of the default browser in a new window", async () => {
    await loaded();
    const before = await path();
    await follow("/team.html", "_blank");
    await follow("https://example.com/", "_blank");
    expect(await opened()).toEqual(["https://example.com/"]);
    expect(await path()).toBe(before);
  });
});
