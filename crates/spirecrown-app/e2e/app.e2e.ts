// The app as players get it: the site's pages from the app's own origin, in the system webview,
// under the app's CSP, which e2e/tauri.e2e.json points at the local server rather than the site.
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { $, browser, expect } from "@wdio/globals";
import { OPENED, restart, SERVER } from "./wdio.conf";

const ORIGIN = process.platform === "win32" ? "http://tauri.localhost" : "tauri://localhost";

/** The page's path once its address is the app's own. */
async function path(): Promise<string> {
  const href = await browser.execute(() => location.href);
  expect(href.startsWith(`${ORIGIN}/`)).toBe(true);
  return href.slice(ORIGIN.length);
}

/** Goes to one of the app's pages and waits until its rules have loaded. */
async function visit(page: string): Promise<void> {
  await browser.url(`${ORIGIN}${page}`);
  await browser.waitUntil(async () => (await path()) === page);
  await loaded();
}

/** Waits until the page's rules have loaded and the loading line is gone. */
async function loaded(): Promise<void> {
  await browser.waitUntil(
    () => browser.execute(() => document.querySelector(".loading") === null),
    { timeoutMsg: "the rules never loaded" },
  );
}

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
  it("opens the board from the app's own origin", async () => {
    await loaded();
    expect(await path()).toBe("/play.html");
    expect(await $('#board [role="grid"]').isExisting()).toBe(true);
  });

  it("serves the rules' WebAssembly as application/wasm", async () => {
    const assets = new URL("../../../web/dist/assets/", import.meta.url);
    const [wasm] = readdirSync(assets).filter((file) => file.endsWith(".wasm"));
    if (!wasm) throw new Error("web/dist has no WebAssembly; build the site first");
    const type = await browser.execute(
      async (file) => (await fetch(`/assets/${file}`)).headers.get("Content-Type"),
      wasm,
    );
    expect(type).toBe("application/wasm");
  });

  it("plays the computer with no network", async () => {
    await $('input[name="opponent"][value="computer"]').click();
    await $('#setup button[type="submit"]').click();
    const moves = () => browser.execute(() => document.querySelectorAll("#log li").length);
    const before = await moves();
    const endTurn = await $("button=End turn");
    if (await endTurn.isEnabled()) await endTurn.click();
    // The player's End turn is one line; the computer's move is at least one more.
    await browser.waitUntil(async () => (await moves()) > before + 1, {
      timeoutMsg: "the computer never moved",
    });
  });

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
    expect(await path()).toBe("/play.html");
    await visit("/team.html");
    expect(await saved()).toHaveLength(1);
  });

  it("creates a room on a server that allows the app", async () => {
    const result = await browser.execute(async (server) => {
      const response = await fetch(`${server}/api/rooms?v=1`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ turnTime: "standard" }),
      });
      const { room } = (await response.json()) as { room: string };
      const opened = await new Promise<boolean>((resolve) => {
        const socket = new WebSocket(`${server.replace("http", "ws")}/api/rooms/${room}?v=1`);
        socket.onopen = () => {
          socket.close();
          resolve(true);
        };
        socket.onerror = () => resolve(false);
      });
      return { status: response.status, room, opened };
    }, SERVER);
    expect(result.status).toBe(201);
    expect(result.room).toMatch(/^[a-z0-9]{10}$/);
    expect(result.opened).toBe(true);
  });

  it("an old version is told to update", async () => {
    const result = await browser.execute(async (server) => {
      const response = await fetch(`${server}/api/rooms?v=0`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ turnTime: "standard" }),
      });
      return { status: response.status, text: await response.text() };
    }, SERVER);
    expect(result).toEqual({ status: 410, text: "This version of Spirecrown is out of date." });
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
