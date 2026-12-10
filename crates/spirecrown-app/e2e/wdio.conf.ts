// The end-to-end tests, run on the real app in the system webview through the WebDriver server
// that the `webdriver` feature builds into it. `pnpm app:e2e` builds that binary first.
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { browser } from "@wdio/globals";
import type { TauriCapabilities } from "@wdio/tauri-service";
import { DEPLOYED_VARS } from "../../../server/deployed-vars";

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

/** The game server the tests create rooms on, which e2e/tauri.e2e.json lets the app reach. */
export const SERVER = "http://127.0.0.1:8787";

let server: ChildProcess | undefined;

/** Stops the game server, with the wrangler and workerd processes pnpm started under it. */
function stopServer(): void {
  const pid = server?.pid;
  server = undefined;
  if (pid === undefined) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(pid), "/t", "/f"]);
    return;
  }
  try {
    // The server leads its own process group, so this reaches all of it.
    process.kill(-pid);
  } catch {
    // It had already stopped.
  }
}

/** Waits until `check` passes, asking every half second for up to a minute. */
async function until(check: () => Promise<boolean>, failure: string): Promise<void> {
  for (let tries = 0; tries < 120; tries++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(failure);
}

async function answers(address: string): Promise<boolean> {
  try {
    return (await fetch(address)).ok;
  } catch {
    return false;
  }
}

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
  specs: ["./*.e2e.ts"],
  maxInstances: 1,
  services: [["@wdio/tauri-service", { driverProvider: "embedded" }]],
  capabilities: [APP],
  framework: "mocha",
  reporters: ["spec"],
  mochaOpts: { timeout: 60_000 },
  waitforTimeout: 20_000,
  logLevel: "warn",
  // The server as deployed, allowing the app's two origins.
  async onPrepare() {
    // A server left running by another run would answer for this one, with its own ORIGINS.
    if (await answers(SERVER)) throw new Error(`Something already answers at ${SERVER}.`);
    server = spawn(
      "pnpm",
      [
        "exec",
        "wrangler",
        "dev",
        "--ip=127.0.0.1",
        "--port=8787",
        ...Object.entries(DEPLOYED_VARS).map(([name, value]) => `--var=${name}:${value}`),
      ],
      {
        cwd: fileURLToPath(new URL("server/", ROOT)),
        stdio: "ignore",
        shell: process.platform === "win32",
        detached: process.platform !== "win32",
      },
    );
    // A run stopped early, with Control-C included, ends here rather than in onComplete.
    process.once("exit", stopServer);
    await until(() => answers(SERVER), `The game server never answered at ${SERVER}.`);
  },
  beforeTest: prepare,
  onReload: prepare,
  onComplete: stopServer,
};
