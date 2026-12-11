// Moving between the app's pages, on every system.
import { browser, expect } from "@wdio/globals";
import { ORIGIN } from "./server";

/** The page's path once its address is the app's own. */
export async function path(): Promise<string> {
  const href = await browser.execute(() => location.href);
  expect(href.startsWith(`${ORIGIN}/`)).toBe(true);
  return href.slice(ORIGIN.length);
}

/** Waits until the page's rules have loaded and the loading line is gone. */
export async function loaded(): Promise<void> {
  await browser.waitUntil(
    () => browser.execute(() => document.querySelector(".loading") === null),
    { timeoutMsg: "the rules never loaded" },
  );
}

/**
 * Goes to one of the app's pages and waits until its rules have loaded, on a device already offered
 * the lessons, so that the play page opens on its new-game dialog.
 */
export async function visit(page: string): Promise<void> {
  await browser.execute(() => {
    if (!localStorage.getItem("spirecrown.learn")) {
      localStorage.setItem("spirecrown.learn", '{"offered":true,"done":[]}');
    }
  });
  await browser.url(`${ORIGIN}${page}`);
  await browser.waitUntil(async () => (await path()) === page);
  await loaded();
}

/** Creates a room on the local server through its API, as a friend's page would. */
export async function createRoom(server: string, version = 1): Promise<Response> {
  return fetch(`${server}/api/rooms?v=${version}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({ turnTime: "standard" }),
  });
}
