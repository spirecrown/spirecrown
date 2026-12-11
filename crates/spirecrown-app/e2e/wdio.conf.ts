// The end-to-end tests, run on the real app in the system webview through the WebDriver server
// that the `webdriver` feature builds into it. `pnpm app:e2e` builds that binary first.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { browser } from "@wdio/globals";
import type { TauriCapabilities } from "@wdio/tauri-service";
import { answers, startServer, stopServer, until } from "./server";

const ROOT = new URL("../../../", import.meta.url);
/** The debug binary with the WebDriver server built in. */
const BINARY = fileURLToPath(
  new URL(`target/debug/spirecrown${process.platform === "win32" ? ".exe" : ""}`, ROOT),
);

const APP: TauriCapabilities = { browserName: "tauri", "tauri:options": { application: BINARY } };

/** Readies each session, the one a restart opens included. */
async function prepare(): Promise<void> {
  // The app's WebDriver server navigates without waiting for the page, and a script sent as the
  // page changes is lost, so it gives up in a few seconds and the test's wait asks again.
  await browser.setTimeout({ script: 5_000 });
  // The app has one window. Choosing it stops the service from asking the pages, which don't load
  // its plugin, which window has the focus, a question that waits 5 seconds before each command.
  await browser.switchToWindow(await browser.getWindowHandle());
}

/** The file the app writes an address to in place of opening it in the default browser. */
export const OPENED = fileURLToPath(new URL("target/e2e-opened.txt", ROOT));
// The app the service opens, and the one a restart opens, inherit it.
process.env.SPIRECROWN_OPENED = OPENED;

/**
 * Quits the app by closing its window, as a player does, and opens it again with its WebDriver
 * server on the same port, as the service first opened it.
 */
export async function restart(): Promise<void> {
  const port = String(browser.options.port);
  const status = `http://127.0.0.1:${port}/status`;
  // WebdriverIO reports closing the last window as an error, having ended the session; the wait
  // below checks the app quit.
  await browser.closeWindow().catch(() => undefined);
  await until(async () => !(await answers(status)), "The app stayed open.");
  const reopened = spawn(BINARY, [], {
    env: { ...process.env, TAURI_WEBDRIVER_PORT: port },
    stdio: "ignore",
  });
  // The service stops the app it opened, not this one, so this one goes when the tests do.
  process.once("exit", () => reopened.kill());
  await until(() => answers(status), "The app didn't open again.");
  await browser.reloadSession();
}

export const config: WebdriverIO.Config = {
  runner: "local",
  specs: ["./app.e2e.ts", "./shared.e2e.ts"],
  maxInstances: 1,
  services: [["@wdio/tauri-service", { driverProvider: "embedded" }]],
  capabilities: [APP],
  framework: "mocha",
  reporters: ["spec"],
  mochaOpts: { timeout: 60_000 },
  waitforTimeout: 20_000,
  logLevel: "warn",
  onPrepare: startServer,
  beforeTest: prepare,
  onReload: prepare,
  onComplete: stopServer,
};
