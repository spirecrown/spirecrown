import { otherSide } from "@spirecrown/engine";
import { env, exports } from "cloudflare:workers";
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isRoomId } from "@spirecrown/protocol";
import type { ErrorReport } from "@spirecrown/protocol";
import { opening, TEAM } from "../../protocol/tests/helpers";
import worker from "../src/worker";
import {
  BASE,
  createRoom,
  newAddress,
  open,
  ORIGIN,
  roomAddress,
  ROOMS,
  startedGame,
  storedKeys,
  surrender,
  upgrade,
} from "./clients";
import type { Client } from "./clients";
import { drawToken } from "./helpers";
import { DOWNLOADS, LATEST } from "./release";

afterEach(() => {
  vi.useRealTimers();
});

type WorkerEnv = Parameters<typeof worker.fetch>[1];

/** The Worker's bindings with some replaced, as a test stands them in. */
function envWith(replaced: Record<string, unknown>): WorkerEnv {
  return { ...env, ...replaced } as unknown as WorkerEnv;
}

/** Stands in for a rate-limiting binding, which Miniflare may not enforce: 10 for each key. */
function tenPerKey() {
  const counts = new Map<string, number>();
  return {
    limit: async ({ key }: { key: string }) => {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { success: count <= 10 };
    },
  };
}

/** Creates a room from an address and an Origin, 10 a minute from each address. */
function limitedCreate() {
  const limited = envWith({ CREATE_LIMIT: tenPerKey() });
  return (address: string, origin = ORIGIN) =>
    worker.fetch(
      new Request(BASE, {
        method: "POST",
        headers: {
          "cf-connecting-ip": address,
          "content-type": "application/json",
          Origin: origin,
        },
        body: JSON.stringify({ turnTime: "standard" }),
      }),
      limited,
    );
}

/** A socket that said hello and holds no seat. */
async function visitor(room: string): Promise<Client> {
  const client = await open(room);
  client.send({ type: "hello", token: null });
  await client.nextOfType("room");
  return client;
}

/** Whether the room sent this socket nothing before answering a ping. */
async function heardNothing(client: Client): Promise<boolean> {
  client.send("ping");
  return (await client.nextText()) === "pong";
}

function stubOf(room: string) {
  return env.ROOMS.get(env.ROOMS.idFromName(room));
}

describe("the Worker", () => {
  it("POST /api/rooms returns a room id, and a WebSocket to it needs an allowed Origin", async () => {
    const room = await createRoom();
    expect(isRoomId(room)).toBe(true);

    const allowed = await upgrade(room, ORIGIN);
    expect(allowed.status).toBe(101);
    allowed.webSocket?.accept();
    allowed.webSocket?.close();

    const refused = await upgrade(room, "https://evil.example");
    expect(refused.status).toBe(403);
  });

  // Review: `vite preview`, and a second dev server on another port, couldn't open rooms. A page
  // served by the Worker itself may, on whatever port it was served.
  it("a page on the Worker's own origin may create and open rooms, on any port", async () => {
    const site = "http://127.0.0.1:4173";
    const created = await exports.default.fetch(`${site}/api/rooms?v=1`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.7",
        Origin: site,
      },
      body: JSON.stringify({ turnTime: "standard" }),
    });
    expect(created.status).toBe(201);
    const { room } = (await created.json()) as { room: string };
    const socket = await exports.default.fetch(roomAddress(room, "1", site), {
      headers: { Upgrade: "websocket", Origin: site },
    });
    expect(socket.status).toBe(101);
    socket.webSocket?.accept();
    socket.webSocket?.close();
    const neighbour = await exports.default.fetch(roomAddress(room, "1", site), {
      headers: { Upgrade: "websocket", Origin: "http://127.0.0.1:4174" },
    });
    expect(neighbour.status).toBe(403);
  });

  it("a WebSocket with no Origin gets 403, even when ORIGINS has an empty entry", async () => {
    const room = await createRoom();
    const loose = envWith({ ORIGINS: "https://spirecrown.com, ," });
    const response = await worker.fetch(
      new Request(roomAddress(room), { headers: { Upgrade: "websocket" } }),
      loose,
    );
    expect(response.status).toBe(403);
  });

  const json = { "content-type": "application/json", Origin: ORIGIN };
  it.each<[string, Record<string, string>, string, number]>([
    ["from another Origin", { ...json, Origin: "https://evil.example" }, "{}", 403],
    ["with no Origin", { "content-type": "application/json" }, "{}", 403],
    ["that is not JSON", { ...json, "content-type": "text/plain" }, "{}", 415],
    ["over 1 KiB", json, JSON.stringify({ turnTime: "standard", pad: "x".repeat(1024) }), 413],
    ["with an unknown field", json, JSON.stringify({ turnTime: "standard", loud: true }), 400],
    // Errors-report plan: these checks moved into the one function error reports share.
    ["with an unknown turn time", json, JSON.stringify({ turnTime: "slow" }), 400],
  ])("POST /api/rooms %s is refused", async (_name, headers, body, code) => {
    const response = await exports.default.fetch(BASE, { method: "POST", headers, body });
    expect(response.status).toBe(code);
  });

  it("the 11th room created in a minute from one address gets 429", async () => {
    const create = limitedCreate();
    for (let made = 1; made <= 10; made++) expect((await create("203.0.113.5")).status).toBe(201);
    expect((await create("203.0.113.5")).status).toBe(429);
    expect((await create("203.0.113.6")).status).toBe(201);
  });
});

// The desktop app's pages come from tauri://localhost, or http://tauri.localhost on Windows, and
// post to the site across origins, so the room requests answer CORS for the origins ORIGINS names.
describe("the Worker, for the desktop app", () => {
  const preflight = (origin: string) =>
    exports.default.fetch(BASE, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });

  it("a preflight from the app is allowed, and one from another origin is refused", async () => {
    const allowed = await preflight("tauri://localhost");
    expect(allowed.status).toBe(204);
    expect(Object.fromEntries(allowed.headers)).toMatchObject({
      "access-control-allow-origin": "tauri://localhost",
      "access-control-allow-methods": "POST",
      "access-control-allow-headers": "Content-Type",
      "access-control-max-age": "7200",
      vary: "Origin",
    });

    const refused = await preflight("https://evil.example");
    expect(refused.status).toBe(403);
    expect(refused.headers.has("access-control-allow-origin")).toBe(false);
  });

  it("a room created from the app says the app may read the answer, the 429 too", async () => {
    const app = "http://tauri.localhost";
    const limited = limitedCreate();
    const create = () => limited("203.0.113.9", app);

    const created = await create();
    expect(created.status).toBe(201);
    expect(created.headers.get("access-control-allow-origin")).toBe(app);
    expect(created.headers.get("vary")).toBe("Origin");
    expect(isRoomId(((await created.json()) as { room: string }).room)).toBe(true);
    for (let made = 2; made <= 10; made++) expect((await create()).status).toBe(201);
    const refused = await create();
    expect(refused.status).toBe(429);
    expect(refused.headers.get("access-control-allow-origin")).toBe(app);
    expect(refused.headers.get("vary")).toBe("Origin");
  });

  it("a room created from the site itself has no CORS headers", async () => {
    const response = await exports.default.fetch(BASE, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.10",
        Origin: ORIGIN,
      },
      body: JSON.stringify({ turnTime: "standard" }),
    });
    expect(response.status).toBe(201);
    expect(response.headers.has("access-control-allow-origin")).toBe(false);
    expect(response.headers.has("vary")).toBe(false);
  });

  it("a socket opened from the app is let in", async () => {
    const response = await upgrade(await createRoom(), "tauri://localhost");
    expect(response.status).toBe(101);
    response.webSocket?.accept();
    response.webSocket?.close();
  });
});

const OUTDATED = "This version of Spirecrown is out of date.";

// Every online request carries the protocol's version, `?v=`, and the Worker serves one version.
describe("the Worker, for another version of the protocol", () => {
  it("a room is created only at the protocol's version", async () => {
    const post = (address: string, origin = ORIGIN) =>
      exports.default.fetch(address, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "203.0.113.20",
          Origin: origin,
        },
        body: JSON.stringify({ turnTime: "standard" }),
      });
    expect((await post(`${ROOMS}?v=1`)).status).toBe(201);
    for (const address of [`${ROOMS}?v=0`, `${ROOMS}?v=2`, `${ROOMS}?v=x`, ROOMS]) {
      const refused = await post(address);
      expect(refused.status, address).toBe(410);
      expect(await refused.text()).toBe(OUTDATED);
    }
    const fromApp = await post(`${ROOMS}?v=0`, "tauri://localhost");
    expect(fromApp.status).toBe(410);
    expect(fromApp.headers.get("access-control-allow-origin")).toBe("tauri://localhost");
  });

  it("a preflight passes whatever the version", async () => {
    const response = await exports.default.fetch(`${ROOMS}?v=0`, {
      method: "OPTIONS",
      headers: {
        Origin: "tauri://localhost",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    expect(response.status).toBe(204);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "access-control-allow-origin": "tauri://localhost",
      "access-control-allow-methods": "POST",
      "access-control-allow-headers": "Content-Type",
      "access-control-max-age": "7200",
    });
  });

  it("an old version's socket closes with 4012", async () => {
    const room = await createRoom();
    const response = await upgrade(room, ORIGIN, "0");
    expect(response.status).toBe(101);
    const socket = response.webSocket;
    if (!socket) throw new Error("no WebSocket");
    const closed = new Promise<CloseEvent>((resolve) => {
      socket.addEventListener("close", resolve);
    });
    socket.accept();
    const { code, reason } = await closed;
    expect([code, reason]).toEqual([4012, OUTDATED]);

    const current = await open(room);
    current.send({ type: "hello", token: null });
    expect(await current.nextOfType("room")).toMatchObject({ type: "room", phase: "waiting" });
  });

  it("an old version from another origin is refused as before", async () => {
    const room = await createRoom();
    expect((await upgrade(room, "https://evil.example", "0")).status).toBe(403);
  });
});

const DMG = "0.1.0/Spirecrown_0.1.0_universal.dmg";
const FILE_HEADERS = {
  "content-type": "application/x-apple-diskimage",
  "content-disposition": "attachment",
  "cache-control": "public, max-age=31536000, immutable",
  "accept-ranges": "bytes",
};

function download(path: string, init: RequestInit = {}): Promise<Response> {
  return exports.default.fetch(`https://spirecrown.com/download/${path}`, {
    redirect: "manual",
    ...init,
  });
}

async function emptyBucket(): Promise<void> {
  const { objects } = await env.DOWNLOADS.list();
  await Promise.all(objects.map(({ key }) => env.DOWNLOADS.delete(key)));
}

// The desktop app's downloads, from the DOWNLOADS bucket that publish.yml fills.
describe("the downloads", () => {
  beforeEach(async () => {
    await env.DOWNLOADS.put("downloads.json", JSON.stringify(DOWNLOADS), {
      httpMetadata: { contentType: "application/json" },
    });
    await env.DOWNLOADS.put("latest.json", JSON.stringify(LATEST), {
      httpMetadata: { contentType: "application/json" },
    });
    await env.DOWNLOADS.put(DMG, new Uint8Array(1000).fill(7), {
      httpMetadata: {
        contentType: "application/x-apple-diskimage",
        contentDisposition: "attachment",
        cacheControl: "public, max-age=31536000, immutable",
      },
    });
  });

  afterEach(emptyBucket);

  it("a platform address redirects to its current file", async () => {
    for (const [platform, { name }] of Object.entries(DOWNLOADS.files)) {
      const response = await download(platform);
      expect(response.status, platform).toBe(302);
      expect(response.headers.get("location")).toBe(`/download/0.1.0/${name}`);
      expect(response.headers.get("cache-control")).toBe("no-cache");
    }
    expect((await download("macos")).headers.get("location")).toBe(`/download/${DMG}`);
  });

  it("no download before the first release", async () => {
    await emptyBucket();
    const response = await download("windows");
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("No download yet.");
  });

  it("a file is served with its metadata, ranges, and validators", async () => {
    const whole = await download(DMG);
    expect(whole.status).toBe(200);
    expect(Object.fromEntries(whole.headers)).toMatchObject(FILE_HEADERS);
    const etag = whole.headers.get("etag");
    expect(etag).toBeTruthy();
    expect((await whole.arrayBuffer()).byteLength).toBe(1000);

    const part = await download(DMG, { headers: { Range: "bytes=0-99" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 0-99/1000");
    expect((await part.arrayBuffer()).byteLength).toBe(100);

    const last = await download(DMG, { headers: { Range: "bytes=-100" } });
    expect(last.status).toBe(206);
    expect(last.headers.get("content-range")).toBe("bytes 900-999/1000");

    const current = await download(DMG, { headers: { "If-None-Match": etag ?? "" } });
    expect(current.status).toBe(304);
    expect(current.headers.get("etag")).toBe(etag);
    const changed = await download(DMG, { headers: { "If-Match": '"another"' } });
    expect(changed.status).toBe(412);

    const head = await download(DMG, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(Object.fromEntries(head.headers)).toMatchObject({
      ...FILE_HEADERS,
      etag,
      "content-length": "1000",
    });
    expect(await head.text()).toBe("");
  });

  it("a range the file can't give is refused, and a ranged HEAD gives the range's length", async () => {
    for (const range of ["bytes=5000-", "bytes=1000-1099"]) {
      const response = await download(DMG, { headers: { Range: range } });
      expect(response.status, range).toBe(416);
      expect(response.headers.get("content-range")).toBe("bytes */1000");
    }
    const head = await download(DMG, { method: "HEAD", headers: { Range: "bytes=0-99" } });
    expect(head.status).toBe(206);
    expect(head.headers.get("content-range")).toBe("bytes 0-99/1000");
    expect(head.headers.get("content-length")).toBe("100");
  });

  it("the manifests are never cached", async () => {
    for (const [name, seeded] of [
      ["latest.json", LATEST],
      ["downloads.json", DOWNLOADS],
    ] as const) {
      const response = await download(name);
      expect(response.status, name).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-cache");
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(await response.json()).toEqual(seeded);
    }
  });

  it("unknown downloads and methods are refused", async () => {
    for (const path of ["beos", "0.1.0/../secret", "0.1.0/missing.dmg", "latest/x.dmg"]) {
      const response = await download(path);
      expect(response.status, path).toBe(404);
      expect(await response.text()).toBe("No such download.");
    }
    const posted = await download("macos", { method: "POST" });
    expect(posted.status).toBe(405);
    expect(posted.headers.get("allow")).toBe("GET, HEAD");
  });
});

describe("error reports", () => {
  const REPORT: ErrorReport = {
    kind: "error",
    message: "TypeError: x is undefined",
    stack: "TypeError: x is undefined\n    at f (https://spirecrown.com/assets/play-1a.js:1:40)",
    build: "0123456789ab",
    page: "/play.html",
  };
  const SAFARI =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

  const ERRORS = `${ORIGIN}/api/errors?v=1`;

  /** A report as Safari on an iPhone posts it, from an address of its own. */
  function reportRequest(
    body: string,
    headers: Record<string, string> = {},
    address = ERRORS,
  ): Request {
    return new Request(address, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": newAddress(),
        "User-Agent": SAFARI,
        Origin: ORIGIN,
        ...headers,
      },
      body,
    });
  }

  const postReport = (body: string, headers: Record<string, string> = {}) =>
    exports.default.fetch(reportRequest(body, headers));

  function spyOnLog() {
    return vi.spyOn(console, "error").mockImplementation(() => undefined);
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("POST /api/errors logs the report with the browser and answers 204", async () => {
    const logged = spyOnLog();
    const request = reportRequest(JSON.stringify(REPORT));
    const address = request.headers.get("cf-connecting-ip") ?? "";
    const response = await exports.default.fetch(request);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(logged).toHaveBeenCalledExactlyOnceWith({
      event: "page-error",
      ...REPORT,
      browser: "Safari 18 on iOS",
    });
    expect(JSON.stringify(logged.mock.calls)).not.toContain(address);
  });

  it("an error report from another origin, or none, gets 403 and logs nothing", async () => {
    const logged = spyOnLog();
    const body = JSON.stringify(REPORT);
    expect((await postReport(body, { Origin: "https://evil.test" })).status).toBe(403);
    const none = reportRequest(body);
    none.headers.delete("Origin");
    expect((await exports.default.fetch(none)).status).toBe(403);
    expect(logged).not.toHaveBeenCalled();
  });

  it("an error report that isn't JSON gets 415, one over 32 KiB 413, and one that isn't a report 400", async () => {
    const logged = spyOnLog();
    const text = await postReport(JSON.stringify(REPORT), { "content-type": "text/plain" });
    expect(text.status).toBe(415);
    expect(await text.text()).toBe("Expected application/json.");
    const over = await postReport(" ".repeat(32 * 1024 + 1));
    expect(over.status).toBe(413);
    const partial = await postReport(JSON.stringify({ kind: "error" }));
    expect(partial.status).toBe(400);
    expect(await partial.text()).toBe("The body is not an error report.");
    expect(logged).not.toHaveBeenCalled();
  });

  it("the 11th error report in a minute from one address gets 429", async () => {
    const logged = spyOnLog();
    const limited = envWith({ REPORT_LIMIT: tenPerKey() });
    const send = () =>
      worker.fetch(
        reportRequest(JSON.stringify(REPORT), { "cf-connecting-ip": "203.0.113.9" }),
        limited,
      );
    for (let sent = 1; sent <= 10; sent++) expect((await send()).status).toBe(204);
    const refused = await send();
    expect(refused.status).toBe(429);
    expect(await refused.text()).toBe("Too many error reports; try again in a minute.");
    expect(logged).toHaveBeenCalledTimes(10);
  });

  it("an error report from the desktop app is let through its preflight, logged, and answered with CORS", async () => {
    const logged = spyOnLog();
    const app = "tauri://localhost";
    const preflight = await exports.default.fetch(ERRORS, {
      method: "OPTIONS",
      headers: {
        Origin: app,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(app);
    const response = await postReport(JSON.stringify(REPORT), { Origin: app });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(app);
    expect(logged).toHaveBeenCalledOnce();
  });

  it("an error report at another version of the protocol, or none, gets 410 and logs nothing", async () => {
    const logged = spyOnLog();
    for (const address of [`${ORIGIN}/api/errors?v=0`, `${ORIGIN}/api/errors`]) {
      const response = await exports.default.fetch(
        reportRequest(JSON.stringify(REPORT), {}, address),
      );
      expect(response.status, address).toBe(410);
    }
    expect(logged).not.toHaveBeenCalled();
  });

  it("an exception in the Worker is logged as a server error and answered 500", async () => {
    const logged = spyOnLog();
    const broken = envWith({
      ROOMS: {
        getByName() {
          throw new Error("trial");
        },
      },
    });
    const request = new Request(BASE, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.10",
        Origin: ORIGIN,
      },
      body: JSON.stringify({ turnTime: "standard" }),
    });
    expect((await worker.fetch(request, broken)).status).toBe(500);
    expect(logged).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ event: "server-error", where: "worker", message: "Error: trial" }),
    );
  });
});

describe("a room's sockets", () => {
  it("two sockets join, both get sync, and a command reaches both as played", async () => {
    const { players, syncs, first } = await startedGame();
    expect(syncs[0]).toEqual(syncs[1]);

    players[first].send({ type: "command", command: opening(first), at: 0 });
    const [mine, theirs] = await Promise.all([
      players[first].nextOfType("played"),
      players[otherSide(first)].nextOfType("played"),
    ]);
    expect(mine).toEqual(theirs);
    expect(mine.entry).toEqual({ by: first, command: opening(first), rolls: [] });
  });

  // Review: a tile 2^32 past one on the board passed the protocol, the engine threw on it, and the
  // socket heard nothing. Both a command and a join with one are refused malformed.
  it("a command or a join with a tile 2^32 past one on the board is refused malformed", async () => {
    const { players, first } = await startedGame();
    const good = opening(first) as { type: "move"; unit: string; to: { x: number; y: number } };
    const to = { x: good.to.x + 2 ** 32, y: good.to.y };
    players[first].send({ type: "command", command: { ...good, to }, at: 0 });
    expect(await players[first].nextText()).toBe('{"type":"refused","reason":"malformed"}');

    const client = await visitor(await createRoom());
    const team = TEAM.map((unit, index) => (index === 0 ? { ...unit, x: unit.x + 2 ** 32 } : unit));
    client.send({ type: "join", team, token: drawToken() });
    expect(await client.nextText()).toBe('{"type":"refused","reason":"malformed"}');
  });

  it("a message over 4 KiB closes the socket with 1009", async () => {
    const client = await open(await createRoom());
    client.send("x".repeat(4 * 1024 + 1));
    expect(await client.closed).toBe(1009);
  });

  it("a socket sending 21 messages in 10 seconds gets refused rate", async () => {
    const client = await open(await createRoom());
    for (let sent = 0; sent < 21; sent++) client.send({ type: "hello", token: null });
    expect(await client.nextOfType("refused")).toEqual({ type: "refused", reason: "rate" });
    expect(client.socket.readyState).toBe(WebSocket.OPEN);
  });

  it('"ping" is answered "pong"', async () => {
    const client = await open(await createRoom());
    client.send("ping");
    expect(await client.nextText()).toBe("pong");
  });

  it("an unknown room id gets refused no-room, and the object's storage stays empty", async () => {
    const room = "0000000000";
    const client = await open(room);
    client.send({ type: "hello", token: null });
    expect(await client.nextOfType("refused")).toEqual({ type: "refused", reason: "no-room" });
    await client.closed;

    expect(await storedKeys(stubOf(room))).toEqual([]);
  });
});

describe("who is in a room", () => {
  it("played, sync, and reveal reach the seats only, not a visitor", async () => {
    const game = await startedGame();
    const watcher = await visitor(game.room);
    await surrender(game);
    expect(await heardNothing(watcher)).toBe(true);
  });

  it("a phrase reaches both seats' sockets and no visitor", async () => {
    const { room, players } = await startedGame();
    const watcher = await visitor(room);
    players.north.send({ type: "phrase", phrase: "thanks" });
    const said = { type: "phrase", side: "north", phrase: "thanks" };
    expect(await players.north.nextOfType("phrase")).toEqual(said);
    expect(await players.south.nextOfType("phrase")).toEqual(said);
    expect(await heardNothing(watcher)).toBe(true);
  });

  it("a phrase not on the list or with free text is refused malformed and reaches no one", async () => {
    const { players } = await startedGame();
    players.north.send(JSON.stringify({ type: "phrase", phrase: "you lose" }));
    players.north.send(JSON.stringify({ type: "phrase", phrase: "oops", text: "x" }));
    for (let refused = 0; refused < 2; refused++) {
      expect(await players.north.nextText()).toBe('{"type":"refused","reason":"malformed"}');
    }
    players.north.send({ type: "phrase", phrase: "oops" });
    expect(await players.south.nextOfType("phrase")).toEqual({
      type: "phrase",
      side: "north",
      phrase: "oops",
    });
  });

  it.each([
    ["a third join, refused full", { type: "join", team: TEAM, token: drawToken() }],
    [
      "a command with no seat, refused not-seated",
      { type: "command", command: { type: "pass" }, at: 0 },
    ],
  ] as const)("%s, closes the socket", async (_name, message) => {
    const { room } = await startedGame();
    const client = await visitor(room);
    client.send(message);
    await client.nextOfType("refused");
    expect(await client.closed).toBe(1000);
  });

  it("a socket that says no hello for 10 seconds is closed at the room's next event", async () => {
    const room = await createRoom();
    const silent = await open(room);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 10_001);
    await open(room);
    expect(await silent.closed).toBe(1008);
  });

  it("a full room lets a visitor go for a returning player, whose old socket is closed", async () => {
    const { room, players, tokens } = await startedGame();
    const visitors = [];
    for (let count = 0; count < 4; count++) visitors.push(await visitor(room));

    const back = await open(room);
    expect(await visitors[0]?.closed).toBe(1008);
    back.send({ type: "hello", token: tokens[0] ?? null });
    expect(await back.nextOfType("room")).toMatchObject({ you: "north" });
    await back.nextOfType("sync");
    expect(await players.north.closed).toBe(4000);
  });

  // Review: the join's answer was lost with its socket, and the join sent again took a second seat.
  it("a join sent again on a new socket takes back its seat, and closes the old socket", async () => {
    const room = await createRoom();
    const first = await visitor(room);
    const token = drawToken();
    first.send({ type: "join", team: TEAM, token });
    await first.nextOfType("room");

    const again = await visitor(room);
    again.send({ type: "join", team: TEAM, token });
    expect(await again.nextOfType("room")).toMatchObject({ you: "north" });
    expect(await first.closed).toBe(4000);
    const seats = await runInDurableObject(stubOf(room), (_instance, state) =>
      state.storage.get<{ seats: Record<string, unknown> }>("room"),
    );
    expect(Object.keys(seats?.seats ?? {})).toEqual(["north"]);
  });

  it("a seat whose socket closes after asking for a rematch has its ask taken back", async () => {
    const game = await startedGame();
    const { room, players } = game;
    await surrender(game);
    players.north.send({ type: "rematch" });
    expect((await players.south.nextOfType("room")).seats.north.rematch).toBe(true);
    players.north.socket.close(1000);
    expect((await players.south.nextOfType("room")).seats.north).toEqual({
      taken: true,
      connected: false,
      rematch: false,
    });
    const stored = await runInDurableObject(stubOf(room), (_instance, state) =>
      state.storage.get<{ seats: { north: { rematch: boolean } } }>("room"),
    );
    expect(stored?.seats.north.rematch).toBe(false);
  });

  it("closing a seat's socket tells the other seat it lost connection", async () => {
    const { players } = await startedGame();
    players.north.socket.close(1000);
    const { seats } = await players.south.nextOfType("room");
    expect(seats.north).toEqual({ taken: true, connected: false, rematch: false });
  });

  it("a refused command leaves the stored room and its alarm alone", async () => {
    const { room, players, first } = await startedGame();
    const marker = Date.now() + 99 * 60 * 1000;
    await runInDurableObject(stubOf(room), (_instance, state) => state.storage.setAlarm(marker));

    players[otherSide(first)].send({ type: "command", command: { type: "pass" }, at: 0 });
    expect(await players[otherSide(first)].nextOfType("refused")).toMatchObject({
      reason: "not-your-turn",
    });
    const alarm = await runInDurableObject(stubOf(room), (_instance, state) =>
      state.storage.getAlarm(),
    );
    expect(alarm).toBe(marker);
  });
});

describe("the phone apps", () => {
  const UPLOAD = Array.from({ length: 32 }, () => "AB").join(":");
  const PATHS = ["/.well-known/apple-app-site-association", "/.well-known/assetlinks.json"];

  function appLinks(path: string, vars: Partial<Env>, method = "GET") {
    return worker.fetch(new Request(`${ORIGIN}${path}`, { method }), envWith(vars));
  }

  it("app links are served once configured", async () => {
    const vars = { APPLE_TEAM_ID: "ABCDE12345", ANDROID_CERT_SHA256: UPLOAD };
    const [apple, android] = await Promise.all(PATHS.map((path) => appLinks(path, vars)));
    for (const response of [apple, android]) {
      expect(response?.status).toBe(200);
      expect(response?.headers.get("Content-Type")).toBe("application/json");
      expect(response?.headers.get("Cache-Control")).toBe("public, max-age=3600");
    }
    expect(await apple?.json()).toEqual({
      applinks: {
        details: [
          {
            appIDs: ["ABCDE12345.com.spirecrown.game"],
            components: [{ "/": "/play.html" }, { "/": "/team.html" }],
          },
        ],
      },
    });
    expect(await android?.json()).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "com.spirecrown.game",
          sha256_cert_fingerprints: [UPLOAD],
        },
      },
    ]);
    const head = await appLinks(PATHS[1] ?? "", vars, "HEAD");
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");

    for (const unset of [
      { APPLE_TEAM_ID: "", ANDROID_CERT_SHA256: "" },
      { APPLE_TEAM_ID: "abc", ANDROID_CERT_SHA256: `${UPLOAD}:AB` },
    ]) {
      for (const path of PATHS) expect((await appLinks(path, unset)).status).toBe(404);
    }
    expect((await appLinks("/.well-known/security.txt", vars)).status).toBe(404);
    expect((await appLinks(PATHS[0] ?? "", vars, "POST")).status).toBe(405);
  });

  it("a room notifies an away seat when its turn starts", async () => {
    const pushed: Request[] = [];
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      pushed.push(new Request(input, init));
      return new Response(null, { status: 410 });
    });
    try {
      const { room, players, syncs } = await startedGame();
      const first = syncs[0]?.state.toMove;
      if (!first) throw new Error("no sync");
      const target = { service: "apns-sandbox", token: "a1b2c3d4" } as const;
      players[first].send({ type: "push", target });
      expect(await heardNothing(players[first])).toBe(true);
      const seat = () =>
        runInDurableObject(stubOf(room), async (_instance, state) => {
          const record = await state.storage.get<{ seats: Record<string, { push: unknown }> }>(
            "room",
          );
          return record?.seats[first]?.push;
        });
      // The pong comes without waking the room, so the push may be stored a moment later.
      await vi.waitFor(async () => expect(await seat()).toEqual(target));

      players[first].socket.close(1000);
      await vi.waitFor(() => expect(pushed).toHaveLength(1));
      expect(pushed[0]?.method).toBe("POST");
      expect(pushed[0]?.url).toBe("https://api.sandbox.push.apple.com/3/device/a1b2c3d4");
      await vi.waitFor(async () => expect(await seat()).toBeNull());
      expect(pushed).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("the room tells the page which services it notifies through", async () => {
    const room = await createRoom();
    const client = await open(room);
    client.send({ type: "hello", token: null });
    expect((await client.nextOfType("room")).push).toEqual(["apns"]);
  });
});

describe("a room's object", () => {
  it("3.17: runDurableObjectAlarm applies the timeout", async () => {
    const { room, clients, first } = await startedGame();

    // The alarm is for the deadline plus the grace; the room checks the clock when it runs.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 301 * 1000 + 1);
    expect(await runDurableObjectAlarm(stubOf(room))).toBe(true);

    for (const client of clients) {
      const { entry, state } = await client.nextOfType("played");
      expect(entry).toEqual({ by: "clock", command: { type: "timeout" }, rolls: [] });
      expect(state.result).toEqual({ kind: "win", winner: otherSide(first), by: "surrender" });
    }
  });

  it("after evictDurableObject with webSockets hibernate, the next command still applies", async () => {
    const { room, players, first } = await startedGame();
    players[first].send({ type: "command", command: opening(first), at: 0 });
    await Promise.all([
      players[first].nextOfType("played"),
      players[otherSide(first)].nextOfType("played"),
    ]);

    await evictDurableObject(stubOf(room), { webSockets: "hibernate" });

    players[first].send({ type: "command", command: { type: "pass" }, at: 1 });
    const { entry } = await players[first].nextOfType("played");
    expect(entry).toEqual({ by: first, command: { type: "pass" }, rolls: [] });
    expect((await players[otherSide(first)].nextOfType("played")).entry).toEqual(entry);
  });
});
