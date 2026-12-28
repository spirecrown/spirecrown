import { otherSide } from "@spirecrown/engine";
// The dev setup, run for real: this starts the site's Vite dev server as `pnpm dev` does and
// talks to it over HTTP and WebSockets.
//
// Online plan, what changes: web/vite.config.ts "adds `cloudflare({ configPath:
// "../server/wrangler.jsonc" })`, so `pnpm dev` serves the site and the Worker together".
// Rust-engine plan, later rows: "One check to add to it: that `@cloudflare/vite-plugin`, which
// runs the Worker inside Vite, resolves `#wasm` to the `workerd` loader and imports the `.wasm`
// as a module." The Worker's modules call the engine as they load (the protocol reads UNITS for
// its schemas), so a Worker that answers at all has loaded the WebAssembly, which neither the
// browser's loader nor Node's can do inside workerd.
//
// The last test is also the rust-engine plan's other check, across two hosts: the games here
// replay every command with the engine Node loaded, and compare each state with the one the
// Worker reached with the engine workerd loaded ("States are bit-identical everywhere the
// engine runs").
//
// If the plugin can't do it and the plan's fallback applies (Vite and `wrangler dev` side by
// side, Vite proxying /api), `startDev` is the one place to change: it must start both.
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import type { Side } from "@spirecrown/engine";
import { PROTOCOL_VERSION, startedCount } from "@spirecrown/protocol";
import type { ArchivedGame, Leaderboard, SeekOptions } from "@spirecrown/protocol";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DUEL } from "../../protocol/tests/helpers";
import { fromLog, summarize } from "../../server/scripts/summary";
import { softPasskey } from "../../server/tests/authenticator";
import { Arenas } from "../src/arenas";
import type { Connection, ConnectionOptions } from "../src/connection";
import { OnlineGame, roomSocket } from "../src/online";
import { createRoom } from "../src/rooms";
import { loadToken } from "../src/seats";
import { seekOf } from "./arenas-helpers";
import { fakeStorage } from "./helpers";
import { home, matchOf, MIDDLE, stepUp, strike } from "./online-helpers";

const WEB = `${import.meta.dirname}/..`;
const HOST = "127.0.0.1";
const STARTS_WITHIN = 90_000;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, HOST, () => {
      const address = probe.address();
      probe.close(() => {
        if (address && typeof address === "object") resolve(address.port);
        else reject(new Error("no free port"));
      });
    });
  });
}

/** This process's environment without what Vitest put in it, which would tell Vite it is under test. */
function devEnvironment(): NodeJS.ProcessEnv {
  const vitests = /^(VITEST.*|NODE_ENV|MODE|DEV|PROD|SSR|BASE_URL|TEST)$/;
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !vitests.test(name)));
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Makes the accounts' tables where the dev Worker keeps its local D1, as `pnpm dev` does first,
 * then runs `vite` in web/ on a free port, and resolves once it serves the play page.
 */
async function startDev() {
  const migrated = spawnSync("pnpm", ["run", "migrate:local"], {
    cwd: `${WEB}/../server`,
    env: devEnvironment(),
    encoding: "utf8",
  });
  if (migrated.status !== 0) {
    throw new Error(`the migrations failed:\n${migrated.stdout}${migrated.stderr}`);
  }
  const port = await freePort();
  const origin = `http://${HOST}:${port}`;
  const output: string[] = [];
  const child = spawn(
    process.execPath,
    [
      `${WEB}/node_modules/vite/bin/vite.js`,
      "--host",
      HOST,
      "--port",
      String(port),
      "--strictPort",
    ],
    { cwd: WEB, env: devEnvironment(), stdio: ["ignore", "pipe", "pipe"] },
  );
  let exited = false;
  child.once("exit", () => (exited = true));
  child.stdout.on("data", (chunk) => output.push(String(chunk)));
  child.stderr.on("data", (chunk) => output.push(String(chunk)));

  const stop = (): Promise<void> =>
    new Promise((resolve) => {
      if (exited) return resolve();
      child.once("exit", () => resolve());
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5_000).unref();
    });

  const started = Date.now();
  for (;;) {
    if (exited) throw new Error(`the dev server stopped:\n${output.join("")}`);
    if (Date.now() - started > STARTS_WITHIN) {
      await stop();
      throw new Error(`the dev server did not serve /play.html in time:\n${output.join("")}`);
    }
    const served = await fetch(`${origin}/play.html`).then(
      (response) => response.ok,
      () => false,
    );
    if (served) return { origin, port, output, stop };
    await pause(250);
  }
}

function until(check: () => boolean, what: string): Promise<void> {
  return vi.waitFor(
    () => {
      if (!check()) throw new Error(`still waiting: ${what}`);
    },
    { timeout: 20_000, interval: 20 },
  );
}

let dev: Awaited<ReturnType<typeof startDev>>;
const sockets: WebSocket[] = [];

beforeAll(async () => {
  dev = await startDev();
}, STARTS_WITHIN + 30_000);

afterAll(async () => {
  for (const socket of sockets) socket.close();
  vi.unstubAllGlobals();
  await dev?.stop();
}, 30_000);

/**
 * An Origin the dev Worker takes. Its ORIGINS differ with a developer's server/.dev.vars, so the
 * Worker is asked: a room's address without an upgrade answers 426 to an allowed Origin, and 403
 * to any other.
 */
async function allowedOrigin(): Promise<string> {
  const candidates = [
    dev.origin,
    `http://localhost:${dev.port}`,
    "http://localhost:5173",
    "https://spirecrown.com",
  ];
  const statuses: string[] = [];
  for (const candidate of candidates) {
    const response = await fetch(`${dev.origin}/api/rooms/0000000000`, {
      headers: { Origin: candidate },
    });
    if (response.status === 426) return candidate;
    statuses.push(`${candidate}: ${response.status}`);
  }
  throw new Error(`the dev Worker allows none of the origins tried (${statuses.join(", ")})`);
}

/**
 * A WebSocket to this address on the dev server, from a page on `pageOrigin`, with this session's
 * cookie if one is given, closed at the end.
 */
function socketTo(url: string, pageOrigin: string, cookie = ""): WebSocket {
  const address = new URL(url, dev.origin);
  address.protocol = "ws:";
  // Node's WebSocket takes headers, which a browser sets for itself.
  const headers = { Origin: pageOrigin, ...(cookie && { Cookie: cookie }) };
  const socket = new WebSocket(address, { headers } as never);
  sockets.push(socket);
  return socket;
}

/**
 * A page on the allowed origin, as the games think they are on: OnlineGame and Arenas build their
 * addresses from it. Its `connect` is a WebSocket with no heartbeat and no retries that says hello,
 * if there is one, as it opens, and that carries this session's cookie, if one is given.
 */
async function openPage(cookie = "") {
  const pageOrigin = await allowedOrigin();
  vi.stubGlobal("location", new URL(`${dev.origin}/play.html`));
  const connect = <Send, Hear>(options: ConnectionOptions<Send, Hear>): Connection<Send, Hear> => {
    const socket = socketTo(options.url, pageOrigin, cookie);
    socket.addEventListener("open", () => {
      options.onStatus("open", 0);
      const hello = options.hello();
      if (hello !== null) socket.send(JSON.stringify(hello));
    });
    socket.addEventListener("message", (event) => {
      options.onMessage(JSON.parse(String(event.data)) as Hear);
    });
    return {
      send(message: Send) {
        if (socket.readyState !== WebSocket.OPEN) return false;
        socket.send(JSON.stringify(message));
        return true;
      },
      close: () => socket.close(),
    } as unknown as Connection<Send, Hear>;
  };
  return { pageOrigin, connect };
}

/** `fetch` as a page on the allowed origin sends it. */
function asPage(pageOrigin: string): typeof fetch {
  return async (input, init) => {
    const request = new Request(
      input instanceof Request ? input : new URL(String(input), dev.origin),
      init,
    );
    return fetch(request.url, {
      method: request.method,
      headers: { ...Object.fromEntries(request.headers), Origin: pageOrigin },
      body: request.method === "POST" ? await request.text() : null,
    });
  };
}

/** JSON posted to the API's path, at the protocol's version, as a page on an allowed origin posts it. */
async function postAsPage(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return asPage(await allowedOrigin())(`${path}?v=${PROTOCOL_VERSION}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

describe("pnpm dev: the site and the Worker together", () => {
  // The page's origin must be localhost, not 127.0.0.1: a passkey's relying party is a domain.
  it("dev: the account routes answer through the dev server, with the tables made", async () => {
    const origin = `http://localhost:${dev.port}`;
    const options = await fetch(`${origin}/api/sign-in/options?v=${PROTOCOL_VERSION}`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: "{}",
    });
    expect(options.status).toBe(200);
    const { options: sent } = (await options.json()) as { options: { challenge: string } };
    expect(sent.challenge).toMatch(/^[\w-]+$/);
    const account = await fetch(`${origin}/api/account?v=${PROTOCOL_VERSION}`);
    expect(account.status).toBe(401);
    expect(await account.json()).toEqual({ problem: "signed-out" });
  });

  // Moderation plan: 0002 applied through migrate:local. Review: a request with no cookie is
  // refused before any SQL runs, so each request carries a made-up session. Its lookup reads
  // columns 0002 adds, and answers 401 with them or 500 without.
  it("dev: the moderation migration is applied to the dev database", async () => {
    const origin = `http://localhost:${dev.port}`;
    const cookie = "session=made-up";
    const queue = await fetch(`${origin}/api/mod/queue?v=${PROTOCOL_VERSION}`, {
      headers: { Cookie: cookie },
    });
    expect(queue.status).toBe(401);
    expect(await queue.json()).toEqual({ problem: "signed-out" });
    const report = await fetch(`${origin}/api/reports?v=${PROTOCOL_VERSION}`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", Cookie: cookie },
      body: "{}",
    });
    expect(report.status).toBe(401);
    expect(await report.json()).toEqual({ problem: "signed-out" });
  });

  // Review: a dev server on a port other than 5173, as a second worktree's, couldn't open rooms.
  // This one runs on a free port, and the Worker lets its own pages in.
  it("dev: a page on the dev server's own origin may open rooms, whatever its port", async () => {
    expect(await allowedOrigin()).toBe(dev.origin);
  });

  it("dev: Vite serves the play page and its modules", async () => {
    const page = await fetch(`${dev.origin}/play.html`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('data-page="play"');

    const module = await fetch(`${dev.origin}/src/start.ts`);
    expect(module.status).toBe(200);
    expect(module.headers.get("content-type")).toMatch(/javascript/);
  });

  it("dev: the home page has its picture of the board, as in the build", async () => {
    const page = await fetch(`${dev.origin}/`);
    expect(page.status).toBe(200);
    const text = await page.text();
    expect(text).toContain('<figure class="showcase"><svg class="board"');
    expect(text).toContain("mailto:contact@spirecrown.com");
  });

  it("dev: the Worker answers on the same port, so #wasm resolved to the workerd loader and the engine ran", async () => {
    const response = await fetch(`${dev.origin}/api/rooms/not-a-room`);
    // The Worker's own answer (server/src/worker.ts), from the protocol's isRoomId.
    expect(response.status).toBe(400);
    expect(await response.text()).toBe("That is not a room id.");
  });

  it("dev: an error report reaches the dev server's log", async () => {
    const message = `Error: dev trial ${crypto.randomUUID()}`;
    const response = await postAsPage("/api/errors", {
      kind: "error",
      message,
      stack: "",
      build: "0123456789ab",
      page: "/play",
    });
    expect(response.status).toBe(204);
    await vi.waitFor(
      () => {
        const log = dev.output.join("");
        expect(log).toContain("page-error");
        expect(log).toContain(message);
      },
      { timeout: 10_000, interval: 50 },
    );
  });

  it("dev: a game count reaches the dev server's log", async () => {
    const response = await postAsPage("/api/counts", startedCount("screen", ""), {
      "Accept-Language": "es-MX",
    });
    expect(response.status).toBe(204);
    const line =
      'count {"event":"game-started","mode":"screen","level":"","ending":"","winner":"","turns":0,"language":"es-MX"}';
    await vi.waitFor(() => expect(dev.output.join("")).toContain(line), {
      timeout: 10_000,
      interval: 50,
    });
  });

  it("dev: a malformed report is refused and not logged", async () => {
    const reports = () => dev.output.join("").split("page-error").length;
    const before = reports();
    expect((await postAsPage("/api/errors", { kind: "error" })).status).toBe(400);
    await pause(1_000);
    expect(reports()).toBe(before);
  });

  it("dev: two players play through the dev server, and each game's replay agrees with every state the Worker sends", async () => {
    const { pageOrigin, connect } = await openPage();
    const room = await createRoom({ turnTime: "standard" }, asPage(pageOrigin));
    const seat = (role: "host" | "guest") => ({
      game: new OnlineGame({ room, team: DUEL, role, storage: fakeStorage(), connect }),
    });
    const north = seat("host");
    await until(() => north.game.screen.kind === "waiting", "the host's seat");
    const south = seat("guest");
    await until(() => south.game.screen.kind === "join", "the guest's join screen");
    south.game.join();
    const both = [north, south];
    await until(() => both.every(({ game }) => game.screen.kind === "playing"), "the game");

    /** Does something at one screen and waits until both have the server's answer to it. */
    const answered = async (act: () => void): Promise<void> => {
      const lines = matchOf(north).log.length;
      act();
      await until(
        () => both.every((each) => matchOf(each).log.length > lines && !matchOf(each).waiting),
        "the server's answer on both screens",
      );
      // Each game replayed the command and reached the Worker's state, or it would say outdated.
      for (const { game } of both) expect(game.screen).toEqual({ kind: "playing" });
      expect(matchOf(south).state).toEqual(matchOf(north).state);
      expect(matchOf(south).log).toEqual(matchOf(north).log);
    };

    // The Worker drew who moves first (rule 3.1).
    const first: Side = matchOf(north).state.toMove;
    const [mover, waiter] = first === "north" ? [north, south] : [south, north];
    await answered(() => stepUp(matchOf(mover), first));
    await answered(() => strike(matchOf(mover), MIDDLE, home(otherSide(first))));
    await answered(() => matchOf(mover).endTurn());
    await answered(() => strike(matchOf(waiter), home(otherSide(first)), MIDDLE));
    // Knight on knight draws a block roll, so the Worker's dice were in play.
    expect(matchOf(north).log.some((line) => /blocks\.|takes \d+ damage\./.test(line))).toBe(true);

    matchOf(waiter).surrender();
    const over = ({ game }: (typeof both)[number]) =>
      game.screen.kind === "over" && game.screen.diceChecked !== null;
    await until(() => both.every(over), "the end and the revealed seed");
    for (const { game } of both) expect(game.screen).toEqual({ kind: "over", diceChecked: true });
    expect(matchOf(south).state).toEqual(matchOf(north).state);
    expect(matchOf(north).state.result).toEqual({ kind: "win", winner: first, by: "surrender" });

    // The room counted the game once for each seat, as it began and as it ended. A room an earlier
    // run left open keeps its clock in the dev Worker's saved state and can time out meanwhile,
    // so the end is told apart by how it ended.
    const counted = (event: string, ending = "") => {
      const line = `count {"event":"${event}","mode":"online","level":"","ending":"${ending}"`;
      return dev.output.join("").split(line).length - 1;
    };
    await until(() => counted("game-ended", "surrender") === 2, "the counts of the game's end");
    expect(counted("game-started")).toBe(2);
  }, 90_000);

  // Game archive plan, test 65: the room writes the finished game to the dev database, the Worker
  // serves the built page for /g/<id> with the game's tags in its head, and draws the picture. A
  // link preview's crawler and the page's own script both ask without an Origin.
  it("dev: a game played to the end through the dev server has its page and its picture", async () => {
    const { pageOrigin, connect } = await openPage();
    const room = await createRoom({ turnTime: "standard" }, asPage(pageOrigin));
    const seat = (role: "host" | "guest") => ({
      game: new OnlineGame({ room, team: DUEL, role, storage: fakeStorage(), connect }),
    });
    const north = seat("host");
    await until(() => north.game.screen.kind === "waiting", "the host's seat");
    const south = seat("guest");
    await until(() => south.game.screen.kind === "join", "the guest's join screen");
    south.game.join();
    const both = [north, south];
    await until(() => both.every(({ game }) => game.screen.kind === "playing"), "the game");
    matchOf(south).surrender();
    await until(() => both.every(({ game }) => game.archived !== null), "the game in the archive");
    const id = north.game.archived ?? "";
    expect(south.game.archived).toBe(id);

    const answered = await fetch(`${dev.origin}/api/games/${id}`);
    expect(answered.status).toBe(200);
    const archived = (await answered.json()) as ArchivedGame;
    expect(archived.id).toBe(id);
    expect(archived.final).toEqual(matchOf(north).state);

    const page = await fetch(`${dev.origin}/g/${id}`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toMatch(/^text\/html/);
    const html = await page.text();
    const tag = /<meta\b[^>]*\bproperty="og:image"[^>]*>/.exec(html)?.[0] ?? "";
    expect(/\bcontent="([^"]*)"/.exec(tag)?.[1]).toMatch(new RegExp(`/g/${id}\\.png$`));
    expect(html).toContain('data-page="game"');

    const picture = await fetch(`${dev.origin}/g/${id}.png`);
    expect(picture.status).toBe(200);
    expect(picture.headers.get("content-type")).toBe("image/png");
    const bytes = new Uint8Array(await picture.arrayBuffer());
    expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  }, 90_000);

  // Profiles plan, test 46: the Worker runs first for /@/* under `vite dev`, ahead of Vite's own
  // /@vite/ and /@fs/, and serves the profile's page named for the player. The account is made on
  // localhost, a passkey's relying party being a domain, with the server tests' software passkey.
  // The dev database outlasts a run, so each run makes a name of its own.
  it("dev: a profile is served by the Worker through the dev server", async () => {
    const origin = `http://localhost:${dev.port}`;
    const name = `dev${Date.now()}`;
    const post = (path: string, body: object) =>
      fetch(`${origin}${path}?v=${PROTOCOL_VERSION}`, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const passkey = softPasskey({ rpId: "localhost", origin });
    const started = await post("/api/sign-up/options", { name, terms: true });
    expect(started.status).toBe(200);
    const { challenge, options } = (await started.json()) as {
      challenge: string;
      options: Parameters<typeof passkey.create>[0];
    };
    const made = await post("/api/sign-up", {
      challenge,
      response: await passkey.create(options),
      seats: [],
    });
    expect(made.status).toBe(201);
    const cookie = made.headers.get("Set-Cookie")?.split(";")[0] ?? "";

    // The account hosts a game against a guest, who surrenders it.
    const signedIn = await openPage(cookie);
    const guest = await openPage();
    const room = await createRoom({ turnTime: "standard" }, asPage(guest.pageOrigin));
    const seat = (role: "host" | "guest", connect: typeof guest.connect) => ({
      game: new OnlineGame({ room, team: DUEL, role, storage: fakeStorage(), connect }),
    });
    const north = seat("host", signedIn.connect);
    await until(() => north.game.screen.kind === "waiting", "the host's seat");
    const south = seat("guest", guest.connect);
    await until(() => south.game.screen.kind === "join", "the guest's join screen");
    south.game.join();
    const both = [north, south];
    await until(() => both.every(({ game }) => game.screen.kind === "playing"), "the game");
    matchOf(south).surrender();
    await until(() => both.every(({ game }) => game.archived !== null), "the game in the archive");

    const page = await fetch(`${dev.origin}/@/${name}`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toMatch(/^text\/html/);
    expect(/<title>([^<]*)<\/title>/.exec(await page.text())?.[1]).toBe(`${name} | Spirecrown`);

    const answered = await fetch(`${dev.origin}/api/players/${name}?v=${PROTOCOL_VERSION}`);
    expect(answered.status).toBe(200);
    expect(await answered.json()).toMatchObject({
      kind: "open",
      name,
      totals: { games: 1, won: 1, lost: 0, drew: 0 },
    });
    for (const { game } of both) game.leave();
  }, 90_000);

  // Leaderboard plan, test 22: `vite dev` runs no Cron Trigger by itself, and the Cloudflare
  // plugin runs one when asked at this address, as server/README.md's curl does. The run is the
  // Worker's own `scheduled`, picked by the expression in the query.
  it("dev: the leaderboard is made by its Cron Trigger and read through the dev server", async () => {
    const started = Date.now();
    const run = await fetch(`${dev.origin}/cdn-cgi/local/scheduled?cron=*/10+*+*+*+*`);
    expect(run.status).toBe(200);

    const answered = await fetch(`${dev.origin}/api/leaderboard?v=${PROTOCOL_VERSION}`);
    expect(answered.status).toBe(200);
    const { refreshedAt } = (await answered.json()) as Leaderboard;
    expect(refreshedAt).toEqual(expect.any(Number));
    expect(refreshedAt).toBeGreaterThanOrEqual(started);

    const page = await fetch(`${dev.origin}/leaderboard`);
    expect(page.status).toBe(200);
    expect(/<title>([^<]*)<\/title>/.exec(await page.text())?.[1]).toBe("Leaderboard | Spirecrown");
  });

  // Quick-phrases plan: "two pages through the real Worker".
  it("dev: a phrase said by one player reaches the other through the dev server, and one off the list is refused", async () => {
    const { pageOrigin, connect } = await openPage();
    const room = await createRoom({ turnTime: "standard" }, asPage(pageOrigin));
    const storage = fakeStorage();
    const host = new OnlineGame({ room, team: DUEL, role: "host", storage, connect });
    await until(() => host.screen.kind === "waiting", "the host's seat");
    const guest = new OnlineGame({
      room,
      team: DUEL,
      role: "guest",
      storage: fakeStorage(),
      connect,
    });
    await until(() => guest.screen.kind === "join", "the guest's join screen");
    guest.join();
    await until(
      () => host.screen.kind === "playing" && guest.screen.kind === "playing",
      "the game",
    );

    expect(host.say("good-luck")).toBe(true);
    const side = host.side;
    if (!side) throw new Error("the host has no side");
    await until(() => guest.said[side]?.phrase === "good-luck", "the phrase on the guest's page");

    // A socket in the host's seat, by its token, as a tool would send.
    const socket = socketTo(roomSocket(room), pageOrigin);
    const heard: string[] = [];
    socket.addEventListener("message", (event) => void heard.push(String(event.data)));
    await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
    socket.send(JSON.stringify({ type: "hello", token: loadToken(storage, room) }));
    await until(() => heard.some((text) => text.includes(`"you":"${side}"`)), "the seat");
    socket.send(JSON.stringify({ type: "phrase", phrase: "gl" }));
    await until(
      () => heard.includes('{"type":"refused","reason":"malformed"}'),
      "the refusal of a phrase off the list",
    );
    for (const game of [host, guest]) game.leave();
  }, 60_000);

  // Spectate plan: "three pages through the real Worker".
  it("dev: a third page watches a game live through the dev server, and its socket can't send a command", async () => {
    const { pageOrigin, connect } = await openPage();
    const room = await createRoom({ turnTime: "standard" }, asPage(pageOrigin));
    const host = new OnlineGame({
      room,
      team: DUEL,
      role: "host",
      storage: fakeStorage(),
      connect,
    });
    await until(() => host.screen.kind === "waiting", "the host's seat");
    const guest = new OnlineGame({
      room,
      team: DUEL,
      role: "guest",
      storage: fakeStorage(),
      connect,
    });
    await until(() => guest.screen.kind === "join", "the guest's join screen");
    guest.join();
    await until(
      () => host.screen.kind === "playing" && guest.screen.kind === "playing",
      "the game",
    );

    const watcher = new OnlineGame({
      room,
      team: [],
      role: "watcher",
      storage: fakeStorage(),
      connect,
    });
    await until(() => watcher.screen.kind === "playing", "the spectator's board");
    expect(matchOf({ game: watcher }).state).toEqual(matchOf({ game: host }).state);
    await until(() => host.watchers === 1, "the count on the host's page");

    const first: Side = matchOf({ game: host }).state.toMove;
    const mover = first === host.side ? host : guest;
    stepUp(matchOf({ game: mover }), first);
    await until(
      () => matchOf({ game: watcher }).log.length === 1,
      "the move on the spectator's page",
    );
    expect(matchOf({ game: watcher }).state).toEqual(matchOf({ game: mover }).state);

    // A spectator's socket, as a tool would open one, that sends a command after its hello.
    const address = new URL(roomSocket(room, true));
    address.protocol = "ws:";
    const socket = new WebSocket(address, { headers: { Origin: pageOrigin } } as never);
    sockets.push(socket);
    const heard: string[] = [];
    socket.addEventListener("message", (event) => void heard.push(String(event.data)));
    const closed = new Promise<number>((resolve) =>
      socket.addEventListener("close", ({ code }) => resolve(code)),
    );
    await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
    socket.send(JSON.stringify({ type: "hello", token: null }));
    await until(() => heard.some((text) => text.includes('"type":"sync"')), "the game");
    socket.send(JSON.stringify({ type: "command", command: { type: "pass" }, at: 1 }));
    await until(
      () => heard.includes('{"type":"refused","reason":"watching"}'),
      "the refusal of a spectator's command",
    );
    expect(await closed).toBe(1008);
    expect(matchOf({ game: host }).log).toHaveLength(1);
    for (const game of [host, guest, watcher]) game.leave();
  }, 60_000);

  // Arenas plan: "the two directions of the roadmap's "two browsers find each other" against the
  // real Worker in `dev-server.test.ts`, using the page's own `Arenas` and `OnlineGame`".
  describe("dev: strangers in the arenas", () => {
    /** A player in the arenas, and the rooms the lobby paired them into. */
    async function stranger(connect: Awaited<ReturnType<typeof openPage>>["connect"]) {
      const paired: [string, SeekOptions][] = [];
      const arenas = new Arenas({ connect, onPaired: (...pairing) => void paired.push(pairing) });
      await until(() => arenas.counts !== null, "the lobby's first message");
      return { arenas, paired };
    }

    /** Both paired into one room join it, as play.ts has them, and reach the game. */
    async function play(
      connect: Awaited<ReturnType<typeof openPage>>["connect"],
      pairs: [string, SeekOptions][][],
      options: SeekOptions,
    ) {
      await until(() => pairs.every((paired) => paired.length === 1), "both paired");
      const [[room, heard] = []] = pairs[0] ?? [];
      for (const paired of pairs) expect(paired).toEqual([[room, options]]);
      expect(heard).toEqual(options);
      const games = pairs.map(([[id = ""] = []]) => ({
        game: new OnlineGame({
          room: id,
          team: DUEL,
          role: "paired",
          storage: fakeStorage(),
          connect,
        }),
      }));
      await until(() => games.every(({ game }) => game.screen.kind === "playing"), "the game");
      expect(games.map(({ game }) => game.side).sort()).toEqual(["north", "south"]);
      return games;
    }

    it("dev: two strangers press Quick game and play each other through the dev server", async () => {
      const { connect } = await openPage();
      const standard: SeekOptions = { turnTime: "standard", rated: false };
      const a = await stranger(connect);
      a.arenas.quickGame(standard);
      await until(
        () => a.arenas.state.kind === "waiting" && a.arenas.state.seek !== null,
        "A's arena",
      );
      const b = await stranger(connect);
      expect(b.arenas.seeks).toContainEqual({ id: seekOf(a), options: standard, player: null });
      b.arenas.quickGame(standard);
      const games = await play(connect, [a.paired, b.paired], standard);

      const [first] = games;
      if (!first) throw new Error("no game");
      matchOf(first).surrender();
      await until(() => games.every(({ game }) => game.screen.kind === "over"), "the end");
      for (const { game } of games) game.leave();
    }, 60_000);

    it("dev: a stranger sits at an open arena and both reach the game", async () => {
      const { connect } = await openPage();
      const long: SeekOptions = { turnTime: "long", rated: false };
      const a = await stranger(connect);
      a.arenas.quickGame(long);
      await until(
        () => a.arenas.state.kind === "waiting" && a.arenas.state.seek !== null,
        "A's arena",
      );
      const b = await stranger(connect);
      expect(b.arenas.sit(seekOf(a))).toBe(true);
      const games = await play(connect, [a.paired, b.paired], long);
      for (const { game } of games) game.leave();
    }, 60_000);
  });

  it("dev: the summary script reads the dev server's log", () => {
    const summary = summarize(fromLog(dev.output.join("")), "From dev");
    expect(summary).toMatch(/^At one screen: [1-9]\d* started;/m);
    expect(summary).toContain("Online, counted by seat: ");
  });
});
