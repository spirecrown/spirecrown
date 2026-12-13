// The local game server every end-to-end run plays against: the server as deployed, allowing the
// apps' two origins, which each configuration starts before its tests and stops after them.
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DEPLOYED_VARS } from "../../../server/wrangler-config";

/** The game server the tests create rooms on, which e2e/tauri.e2e.json lets the app reach. */
export const SERVER = "http://127.0.0.1:8787";

/** The app's own origin: Android's and Windows' webviews serve it over http. */
export const ORIGIN = ["win32", "android"].includes(
  process.env.SPIRECROWN_PLATFORM ?? process.platform,
)
  ? "http://tauri.localhost"
  : "tauri://localhost";

let server: ChildProcess | undefined;

/** Stops the game server, with the wrangler and workerd processes pnpm started under it. */
export function stopServer(): void {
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
export async function until(check: () => Promise<boolean>, failure: string): Promise<void> {
  for (let tries = 0; tries < 120; tries++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(failure);
}

export async function answers(address: string): Promise<boolean> {
  try {
    return (await fetch(address)).ok;
  } catch {
    return false;
  }
}

/** Starts the server as deployed, allowing the app's two origins, and waits until it answers. */
export async function startServer(): Promise<void> {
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
      cwd: fileURLToPath(new URL("../../../server/", import.meta.url)),
      stdio: "ignore",
      shell: process.platform === "win32",
      detached: process.platform !== "win32",
    },
  );
  // A run stopped early, with Control-C included, ends here rather than in onComplete.
  process.once("exit", stopServer);
  await until(() => answers(SERVER), `The game server never answered at ${SERVER}.`);
}
