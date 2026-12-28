// What every app does, on the desktop and on the phones: the site's pages from the app's own
// origin, in the system webview, under the app's CSP, which e2e/tauri.e2e.json points at the local
// server rather than the site.
import { readdirSync } from "node:fs";
import { PROTOCOL_VERSION } from "@spirecrown/protocol/version";
import { $, browser, expect } from "@wdio/globals";
import { loaded, path, visit } from "./pages";
import { ORIGIN, SERVER } from "./server";

describe("every app", () => {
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
    await visit("/play.html");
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
    // Everything the page loaded came from the app, or went to Tauri's IPC, which iOS reaches
    // through its ipc: scheme.
    const outside = await browser.execute(
      (origin) =>
        performance
          .getEntriesByType("resource")
          .map((entry) => entry.name)
          .filter((name) => !name.startsWith(`${origin}/`) && !name.startsWith("ipc:")),
      ORIGIN,
    );
    expect(outside).toEqual([]);
  });

  it("creates a room on a server that allows the app", async () => {
    // The function runs in the page, so it takes from here only what it is passed.
    const result = await browser.execute(
      async (server, version) => {
        const response = await fetch(`${server}/api/rooms?v=${version}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ turnTime: "standard" }),
        });
        const { room } = (await response.json()) as { room: string };
        const opened = await new Promise<boolean>((resolve) => {
          const socket = new WebSocket(
            `${server.replace("http", "ws")}/api/rooms/${room}?v=${version}`,
          );
          socket.onopen = () => {
            socket.close();
            resolve(true);
          };
          socket.onerror = () => resolve(false);
        });
        return { status: response.status, room, opened };
      },
      SERVER,
      PROTOCOL_VERSION,
    );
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
});
