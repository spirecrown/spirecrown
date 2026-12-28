import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "vite";
import type { Plugin } from "vite";
import type { Entry } from "../src/precache.ts";
import { pagePath } from "./pages.ts";
import { setAside } from "./source-maps.ts";

export { CACHE } from "../src/precache.ts";

const WEB = resolve(import.meta.dirname, "..");

/**
 * The built files the service worker doesn't keep, which always come from the server: those no
 * page loads, and the account, moderators', game, profile, leaderboard, and tournament pages, which
 * work only with the server and so must be its version, never one kept from an earlier visit. A
 * name ending in `/` is a folder.
 */
export const NOT_OFFLINE: readonly string[] = [
  "account.html",
  "game.html",
  "leaderboard.html",
  "mod.html",
  "profile.html",
  "tournament.html",
  "tournaments.html",
  "_headers",
  ".assetsignore",
  "robots.txt",
  "sitemap.xml",
  "spirecrown-share.png",
  "fonts/OFL.txt",
  "screenshots/",
  "sw.js",
];

/**
 * The most bytes the offline copy may hold: 879,183 measured on 2026-12-11, with the install
 * icons, the lessons, the unit figures, the rules' diagrams, the account code, and My games' daily
 * games, × 1.1, rounded up to the next 5 KiB, the rule of the performance budgets
 * (lighthouserc.json). A change that adds sound or art raises it, saying why.
 */
export const OFFLINE_BUDGET = 967_680;

/** Why the build stops: an offline copy of `total` bytes over `budget`; null when it fits. */
export function overBudget(total: number, budget: number): string | null {
  return total > budget
    ? `The offline copy is ${total} bytes, over its budget of ${budget} (web/scripts/offline.ts, OFFLINE_BUDGET).`
    : null;
}

/** A file the service worker keeps, and its size. */
export interface OfflineEntry extends Entry {
  bytes: number;
}

/**
 * The entry for `file`, a path under dist with `/` between folders: a page is served at its clean
 * address and its file name, the clean one first; the key adds the first 16 hex digits of the
 * SHA-256 of `headers`, the site's `_headers`, and its bytes, and the integrity is its bytes'
 * SHA-256 as Subresource Integrity writes it. The cache keeps each response with the headers it
 * was served with, so a change to them, as to the Content Security Policy, stores every file anew.
 */
export function offlineEntry(file: string, contents: Uint8Array, headers = ""): OfflineEntry {
  const paths = file.endsWith(".html") ? [pagePath(file), `/${file}`] : [`/${file}`];
  const version = createHash("sha256").update(headers).update(contents).digest("hex");
  return {
    paths,
    key: `${paths[0]}?v=${version.slice(0, 16)}`,
    integrity: `sha256-${createHash("sha256").update(contents).digest("base64")}`,
    bytes: contents.length,
  };
}

/** Whether `file` is one of NOT_OFFLINE's names or in one of its folders. */
const skipped = (file: string) =>
  NOT_OFFLINE.some((name) => (name.endsWith("/") ? file.startsWith(name) : file === name));

/** An entry for every file under `dist` but the skipped ones, sorted by address. */
export function offlineFiles(dist: string): OfflineEntry[] {
  const headers = readFileSync(join(dist, "_headers"), "utf8");
  return readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((found) => found.isFile())
    .map((found) =>
      join(found.parentPath, found.name)
        .slice(dist.length + 1)
        .replaceAll("\\", "/"),
    )
    .filter((file) => !skipped(file))
    .map((file) => offlineEntry(file, readFileSync(join(dist, file)), headers))
    .sort((a, b) => ((a.paths[0] ?? "") < (b.paths[0] ?? "") ? -1 : 1));
}

/** A file a built service worker keeps: the path it fetches, its key, and its integrity. */
export interface Kept {
  path: string;
  key: string;
  integrity: string;
}

/**
 * Runs `worker`, the text of a built sw.js, as the browser would start it, against a stand-in
 * scope whose fetch answers with what it was asked for and whose cache keeps what it stores. The
 * worker's event listeners by type, and what it has stored.
 */
function startWorker(worker: string) {
  const origin = "https://spirecrown.test";
  const handlers = new Map<string, (event: unknown) => void>();
  const kept: Kept[] = [];
  const scope = {
    location: { origin, pathname: "/sw.js" },
    addEventListener: (type: string, handler: (event: unknown) => void) =>
      handlers.set(type, handler),
    caches: {
      open: async () => ({
        match: async () => undefined,
        put: async (url: string, response: Response) => {
          const { path, integrity } = (await response.json()) as Omit<Kept, "key">;
          kept.push({ path, key: url.slice(origin.length), integrity });
        },
      }),
    },
    fetch: async (path: string, { integrity }: RequestInit) => Response.json({ path, integrity }),
  };
  new Function("self", "globalThis", worker)(scope, scope);
  return { handlers, kept };
}

/**
 * The files `worker`, the text of a built sw.js, keeps, as it fetches and stores them when it
 * installs. Its list is the build's, while dist/assets may also hold the live build's files a
 * deploy keeps.
 */
export async function keptBy(worker: string): Promise<Kept[]> {
  const { handlers, kept } = startWorker(worker);
  const installs: Promise<unknown>[] = [];
  handlers.get("install")?.({ waitUntil: (promise: Promise<unknown>) => installs.push(promise) });
  await Promise.all(installs);
  return kept;
}

/** The events `worker`, the text of a built sw.js, listens for, in order. */
export function eventsOf(worker: string): string[] {
  return [...startWorker(worker).handlers.keys()].sort();
}

const kB = (bytes: number) => Math.round(bytes / 1000);

/**
 * Writes /sw.js once the pages are built: one classic script, with the list of the built files
 * and the build compiled in, so that its bytes change whenever any file's do. Stops the build
 * when the files are over OFFLINE_BUDGET.
 */
export function serviceWorker(buildId: string): Plugin {
  return {
    name: "spirecrown-service-worker",
    apply: "build",
    async closeBundle() {
      if (this.environment.name !== "client") return;
      const { root, build: options } = this.environment.config;
      const dist = resolve(root, options.outDir);
      const entries = offlineFiles(dist);
      const total = entries.reduce((sum, { bytes }) => sum + bytes, 0);
      const over = overBudget(total, OFFLINE_BUDGET);
      if (over) throw new Error(over);
      await build({
        configFile: false,
        root: WEB,
        logLevel: "warn",
        publicDir: false,
        define: {
          __BUILD__: JSON.stringify(buildId),
          __OFFLINE__: JSON.stringify(
            entries.map(({ paths, key, integrity }) => ({ paths, key, integrity })),
          ),
        },
        build: {
          outDir: dist,
          emptyOutDir: false,
          copyPublicDir: false,
          sourcemap: "hidden",
          minify: true,
          lib: {
            entry: "src/sw.ts",
            formats: ["iife"],
            name: "spirecrownOffline",
            fileName: () => "sw.js",
          },
        },
      });
      setAside(dist, "sw.js.map");
      console.log(
        `Offline copy: ${entries.length} files, ${kB(total)} kB of ${kB(OFFLINE_BUDGET)} kB.`,
      );
    },
  };
}
