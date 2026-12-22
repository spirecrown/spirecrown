// Checks a deployed site against the build it was deployed from, `web/dist`: its pages and their
// headers, the WebAssembly, the computer's worker, the service worker and the files it keeps, the
// lobby, a room two players join and play in, and the two small endpoints. Nothing it does is
// counted or logged. Exits 1 if a check fails.
//
//   pnpm --filter @spirecrown/server smoke https://spirecrown.com
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { GameState } from "@spirecrown/engine";
import { startedCount } from "@spirecrown/protocol/counts";
import { versioned } from "@spirecrown/protocol/version";
import { keptBy } from "../../web/scripts/offline.ts";
import { pagePath } from "../../web/scripts/pages.ts";
import { parseHeaders } from "./headers.ts";
import { createRoom, opening, seat, toRoom, visitLobby } from "./players.ts";
import type { Player } from "./players.ts";

const DIST = join(import.meta.dirname, "../../web/dist");
/** How long the first check waits for this build to be served, and how often it asks. */
const WAIT_SECONDS = 300;
const RETRY_SECONDS = 10;
/** Global Privacy Control, which keeps the smoke test's games out of the counts. */
const GPC = { "Sec-GPC": "1" };
const SIDES = { north: "North", south: "South" };

/** A header's name as `_headers` writes it: `x-content-type-options` is `X-Content-Type-Options`. */
function written(name: string): string {
  return name.replace(
    /(^|-)([a-z])/g,
    (_match, dash: string, letter: string) => `${dash}${letter.toUpperCase()}`,
  );
}

/** One line for each expected header that was missing or had another value. */
export function headerDifferences(expected: Map<string, string>, got: Headers): string[] {
  const differences: string[] = [];
  for (const [name, value] of expected) {
    const served = got.get(name);
    if (served !== value) {
      const was = served === null ? "none" : `"${served}"`;
      differences.push(`${written(name)}: expected "${value}", got ${was}`);
    }
  }
  return differences;
}

/** A check that failed, with a line for each reason. */
class Failed extends Error {
  readonly reasons: string[];

  constructor(reasons: string[]) {
    super(reasons.join("; "));
    this.reasons = reasons;
  }
}

const list = new Intl.ListFormat("en", { type: "conjunction" });
const seconds = (ms: number) => Math.round(ms / 1000);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The files in `assets` that the pages load, directly or through the scripts they load. A deploy
 * keeps the live build's files in the same folder, so the folder alone doesn't say which are
 * this build's.
 */
export function loaded(dist: string, pages: string[]): string[] {
  const files = new Set(readdirSync(join(dist, "assets")));
  const found = new Set<string>();
  const follow = (text: string) => {
    for (const [, name = ""] of text.matchAll(/(?:assets\/|\.\/)([\w.-]+)/g)) {
      if (files.has(name) && !found.has(name)) {
        found.add(name);
        if (name.endsWith(".js")) follow(readFileSync(join(dist, "assets", name), "utf8"));
      }
    }
  };
  for (const page of pages) follow(readFileSync(join(dist, page), "utf8"));
  return [...found].sort();
}

/** Why `response` isn't a script: its status if not 200, and a Content-Type that isn't JavaScript. */
function notScript(response: Response): string[] {
  const reasons: string[] = [];
  if (response.status !== 200) reasons.push(`answered ${response.status}`);
  const type = response.headers.get("Content-Type") ?? "none";
  if (!/^(text|application)\/javascript/.test(type)) {
    reasons.push(`Content-Type: expected JavaScript, got "${type}"`);
  }
  return reasons;
}

/** The one file of this build whose name matches. */
function asset(own: string[], pattern: RegExp): string {
  const found = own.filter((name) => pattern.test(name));
  if (found.length !== 1) {
    throw new Failed([`this build's pages load ${found.length} files matching ${pattern}, not 1`]);
  }
  return `/assets/${found[0]}`;
}

async function smoke(base: URL, print: (line: string) => void): Promise<boolean> {
  const origin = { Origin: base.origin };
  const get = (path: string) => fetch(new URL(path, base), { headers: origin, redirect: "manual" });
  const rules = parseHeaders(readFileSync(join(DIST, "_headers"), "utf8"));
  const site = rules.get("/*") ?? new Map<string, string>();
  const cached = rules.get("/assets/*")?.get("cache-control");
  const others = readdirSync(DIST).filter(
    (name) => name.endsWith(".html") && name !== "index.html",
  );
  const pages = ["index.html", ...others.sort()];
  const own = loaded(DIST, pages);
  const sw = readFileSync(join(DIST, "sw.js"), "utf8");

  let checks = 0;
  let failed = 0;
  /** Runs a check and prints its line: its title on success, `failing` and the reasons if not. */
  async function check(failing: string, run: () => Promise<string>): Promise<void> {
    checks += 1;
    try {
      print(`✓ ${await run()}`);
    } catch (error) {
      failed += 1;
      const reasons = error instanceof Failed ? error.reasons : [String(error)];
      print(`✗ ${failing}`);
      for (const reason of reasons) print(`  ${reason}`);
    }
  }

  print(`Smoke test of ${base.href.replace(/\/$/, "")}, against the files in web/dist`);

  const first = "/ serves this build's index.html";
  await check(first, async () => {
    const index = readFileSync(join(DIST, "index.html"), "utf8");
    const started = Date.now();
    let last: string;
    for (;;) {
      try {
        const response = await get("/");
        const body = await response.text();
        if (response.status === 200 && body === index) {
          return `${first} (after ${seconds(Date.now() - started)} seconds)`;
        }
        last = `${response.status}, ${new Intl.NumberFormat("en").format(body.length)} bytes`;
      } catch (error) {
        last = String(error);
      }
      if (Date.now() - started >= WAIT_SECONDS * 1000) {
        throw new Failed([
          `after ${WAIT_SECONDS} seconds it still served something else (last answer: ${last})`,
        ]);
      }
      await sleep(RETRY_SECONDS * 1000);
    }
  });

  const served = `${list.format(pages.map(pagePath))} answer 200 with this build's pages and the ${site.size} headers in web/dist/_headers`;
  await check(served, async () => {
    const reasons: string[] = [];
    for (const page of pages) {
      const path = pagePath(page);
      const response = await get(path);
      const body = await response.text();
      if (response.status !== 200) reasons.push(`${path}: answered ${response.status}`);
      else if (body !== readFileSync(join(DIST, page), "utf8")) {
        reasons.push(
          `${path}: the body differs from web/dist/${page} (the zone may be rewriting HTML; see server/README.md, Going live)`,
        );
      }
      reasons.push(...headerDifferences(site, response.headers).map((each) => `${path}: ${each}`));
    }
    if (reasons.length > 0) throw new Failed(reasons);
    return served;
  });

  const wasm = `The rules' WebAssembly is application/wasm, cached for a year, with the ${site.size} headers`;
  await check(wasm, async () => {
    const response = await get(asset(own, /\.wasm$/));
    await response.arrayBuffer();
    const expected = new Map(site).set("content-type", "application/wasm");
    if (cached !== undefined) expected.set("cache-control", cached);
    const reasons = headerDifferences(expected, response.headers);
    if (response.status !== 200) reasons.unshift(`answered ${response.status}`);
    if (reasons.length > 0) throw new Failed(reasons);
    return wasm;
  });

  const worker = `The computer's worker script is JavaScript, with the ${site.size} headers`;
  await check(worker, async () => {
    const response = await get(asset(own, /^opponent-worker-.*\.js$/));
    await response.text();
    const reasons = [...notScript(response), ...headerDifferences(site, response.headers)];
    if (reasons.length > 0) throw new Failed(reasons);
    return worker;
  });

  const lobby = "The lobby's socket opened and sent its snapshot";
  await check(lobby, async () => {
    (await visitLobby(base, "lobby", origin)).close();
    return lobby;
  });

  const serviceWorker = "/sw.js is this build's service worker, served as JavaScript";
  await check(serviceWorker, async () => {
    const response = await get("/sw.js");
    const reasons = notScript(response);
    if ((await response.text()) !== sw) {
      reasons.push("the body differs from web/dist/sw.js");
    }
    if (reasons.length > 0) throw new Failed(reasons);
    return serviceWorker;
  });

  const kept = await keptBy(sw);
  const keptTitle = `The ${kept.length} files the service worker keeps are served with the bytes it lists`;
  await check(keptTitle, async () => {
    const reasons: string[] = [];
    for (const { path, integrity } of kept) {
      const response = await get(path);
      const hash = createHash("sha256").update(new Uint8Array(await response.arrayBuffer()));
      if (response.status !== 200) reasons.push(`${path}: answered ${response.status}`);
      else if (`sha256-${hash.digest("base64")}` !== integrity) {
        reasons.push(
          `${path}: the bytes differ from web/dist (the zone may be rewriting files; see server/README.md, Going live)`,
        );
      }
    }
    if (reasons.length > 0) throw new Failed(reasons);
    return keptTitle;
  });

  let room: string | undefined;
  await check("POST /api/rooms made a room", async () => {
    room = await createRoom(base, origin);
    return `POST /api/rooms made room ${room}`;
  });

  const skipped = (title: string) => (room ? title : `${title}: skipped, no room`);
  const players: Player[] = [];
  try {
    const joined = `Two players joined room ${room}`;
    let state: GameState | undefined;
    await check(room ? joined : skipped("Two players joined a room"), async () => {
      if (!room) throw new Failed([]);
      const sockets = { ...origin, ...GPC };
      players.push(toRoom(base, room, "north", sockets), toRoom(base, room, "south", sockets));
      const [north, south] = players as [Player, Player];
      state = await seat(north, south);
      return `${joined}, and the server chose ${SIDES[state.toMove]} to move first`;
    });

    await check(skipped("The first command was played"), async () => {
      if (!state) throw new Failed(room ? ["the players weren't seated"] : []);
      const { side, command } = opening(state);
      const player = players[side === "north" ? 0 : 1] as Player;
      const answered = player.next("played");
      player.send(command);
      await answered;
      return `${SIDES[side]}'s first command was played`;
    });
  } finally {
    for (const player of players) player.close();
  }

  const counted = "POST /api/counts from a browser sending Global Privacy Control answers 204";
  await check(counted, async () => {
    const response = await fetch(versioned("/api/counts", base), {
      method: "POST",
      headers: { ...origin, ...GPC, "Content-Type": "application/json" },
      body: JSON.stringify(startedCount("computer", "easy")),
    });
    if (response.status !== 204) throw new Failed([`answered ${response.status}`]);
    return counted;
  });

  const refused = "POST /api/errors with a body that isn't a report answers 400";
  await check(refused, async () => {
    const response = await fetch(versioned("/api/errors", base), {
      method: "POST",
      headers: { ...origin, "Content-Type": "application/json" },
      body: "{}",
    });
    if (response.status !== 400) throw new Failed([`answered ${response.status}`]);
    return refused;
  });

  print(
    failed === 0
      ? `Smoke test passed: ${checks} of ${checks} checks.`
      : `Smoke test failed: ${failed} of ${checks} checks failed.`,
  );
  return failed === 0;
}

if (import.meta.main) {
  const [address] = process.argv.slice(2);
  if (!address) {
    console.error("Usage: node server/scripts/smoke.ts <base-url>");
    process.exitCode = 1;
  } else if (!(await smoke(new URL(address), console.log))) {
    process.exitCode = 1;
  }
}
