import { otherSide } from "@spirecrown/engine";
import { env, exports } from "cloudflare:workers";
import {
  createExecutionContext,
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isRoomId,
  lessonEnded,
  lessonStarted,
  PROTOCOL_VERSION,
  startedCount,
} from "@spirecrown/protocol";
import type { ErrorReport } from "@spirecrown/protocol";
import { opening, TEAM } from "../../protocol/tests/helpers";
import { HEARTBEAT_MS } from "../src/limits";
import type { RoomRecord } from "../src/room";
import worker from "../src/worker";
import {
  BASE,
  createRoom,
  MINUTE_LIMITED,
  newAddress,
  open,
  openWatcher,
  ORIGIN,
  pagePost,
  ROOM_BODY,
  roomAddress,
  ROOMS,
  startedGame,
  storedKeys,
  surrender,
  upgrade,
  VERSION,
  watchUpgrade,
} from "./clients";
import type { Client } from "./clients";
import { drawToken, recorder } from "./helpers";
import { DOWNLOADS, LATEST } from "./release";

afterEach(() => {
  vi.useRealTimers();
});

type WorkerEnv = Parameters<typeof worker.fetch>[1];

/** The Worker's bindings with some replaced, as a test stands them in. */
function envWith(replaced: Record<string, unknown>): WorkerEnv {
  return { ...env, ...replaced } as unknown as WorkerEnv;
}

/** Stands in for a rate-limiting binding, which Miniflare may not enforce: `most` for each key. */
function perKey(most: number) {
  const counts = new Map<string, number>();
  return {
    limit: async ({ key }: { key: string }) => {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { success: count <= most };
    },
  };
}

/** Creates a room from an address and an Origin, 10 a minute from each address. */
function limitedCreate() {
  const limited = envWith({ CREATE_LIMIT: perKey(10) });
  return (address: string, origin = ORIGIN) =>
    worker.fetch(
      pagePost(BASE, ROOM_BODY, { "cf-connecting-ip": address, Origin: origin }),
      limited,
      createExecutionContext(),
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

/** The preflight a page on this origin sends before it posts JSON to the address. */
function preflight(origin: string, address = BASE): Promise<Response> {
  return exports.default.fetch(address, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type",
    },
  });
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
    const created = await exports.default.fetch(
      pagePost(`${site}/api/rooms?v=${VERSION}`, ROOM_BODY, { Origin: site }),
    );
    expect(created.status).toBe(201);
    const { room } = (await created.json()) as { room: string };
    const socket = await exports.default.fetch(roomAddress(room, VERSION, site), {
      headers: { Upgrade: "websocket", Origin: site },
    });
    expect(socket.status).toBe(101);
    socket.webSocket?.accept();
    socket.webSocket?.close();
    const neighbour = await exports.default.fetch(roomAddress(room, VERSION, site), {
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
      createExecutionContext(),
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

  it("worker: every answer of the Worker carries nosniff, frame-ancestors 'none', and no-store unless it sets its own Cache-Control", async () => {
    const answers: [Response, number][] = [
      [await exports.default.fetch(pagePost(BASE, ROOM_BODY)), 201],
      [
        await exports.default.fetch(pagePost(BASE, ROOM_BODY, { Origin: "https://example.com" })),
        403,
      ],
      [await exports.default.fetch(pagePost(`${ORIGIN}/api/errors?v=${VERSION}`, "{}")), 400],
      [await exports.default.fetch(`${ORIGIN}/api/nothing?v=${VERSION}`), 404],
      [await exports.default.fetch(`${ORIGIN}/download/nothing`), 404],
    ];
    for (const [answer, code] of answers) {
      expect(answer.status).toBe(code);
      expect(answer.headers.get("Cache-Control")).toBe("no-store");
      expect(answer.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(answer.headers.get("Content-Security-Policy")).toBe(
        "default-src 'none'; frame-ancestors 'none'",
      );
    }
    await env.DOWNLOADS.put("downloads.json", "{}");
    const listed = await exports.default.fetch(`${ORIGIN}/download/downloads.json`);
    await listed.text();
    expect(listed.headers.get("Cache-Control")).toBe("no-cache");
    expect(listed.headers.get("X-Content-Type-Options")).toBe("nosniff");
    await env.DOWNLOADS.delete("downloads.json");
  });

  it("worker: a WebSocket upgrade is answered 101 with its socket", async () => {
    const answer = await upgrade(await createRoom(), ORIGIN);
    expect(answer.status).toBe(101);
    expect(answer.webSocket).not.toBeNull();
    answer.webSocket?.accept();
    answer.webSocket?.close();
  });
});

// The desktop app's pages come from tauri://localhost, or http://tauri.localhost on Windows, and
// post to the site across origins, so the room requests answer CORS for the origins ORIGINS names.
describe("the Worker, for the desktop app", () => {
  it("a preflight from the app is allowed, and one from another origin is refused", async () => {
    const allowed = await preflight("tauri://localhost");
    expect(allowed.status).toBe(204);
    expect(Object.fromEntries(allowed.headers)).toMatchObject({
      "access-control-allow-origin": "tauri://localhost",
      "access-control-allow-methods": "POST",
      "access-control-allow-headers": "Content-Type, Authorization",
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
    const response = await exports.default.fetch(pagePost(BASE, ROOM_BODY));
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
      exports.default.fetch(pagePost(address, ROOM_BODY, { Origin: origin }));
    expect((await post(`${ROOMS}?v=${VERSION}`)).status).toBe(201);
    for (const address of [
      `${ROOMS}?v=0`,
      `${ROOMS}?v=${PROTOCOL_VERSION + 1}`,
      `${ROOMS}?v=x`,
      ROOMS,
    ]) {
      const refused = await post(address);
      expect(refused.status, address).toBe(410);
      expect(await refused.text()).toBe(OUTDATED);
    }
    const fromApp = await post(`${ROOMS}?v=0`, "tauri://localhost");
    expect(fromApp.status).toBe(410);
    expect(fromApp.headers.get("access-control-allow-origin")).toBe("tauri://localhost");
  });

  it("a preflight passes whatever the version", async () => {
    const response = await preflight("tauri://localhost", `${ROOMS}?v=0`);
    expect(response.status).toBe(204);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "access-control-allow-origin": "tauri://localhost",
      "access-control-allow-methods": "POST",
      "access-control-allow-headers": "Content-Type, Authorization",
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

  const ERRORS = `${ORIGIN}/api/errors?v=${VERSION}`;

  /** A report as Safari on an iPhone posts it, from an address of its own. */
  const reportRequest = (body: string, headers: Record<string, string> = {}, address = ERRORS) =>
    pagePost(address, body, { "User-Agent": SAFARI, ...headers });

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
    const limited = envWith({ REPORT_LIMIT: perKey(10) });
    const send = () =>
      worker.fetch(
        reportRequest(JSON.stringify(REPORT), { "cf-connecting-ip": "203.0.113.9" }),
        limited,
        createExecutionContext(),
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
    const allowed = await preflight(app, ERRORS);
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("access-control-allow-origin")).toBe(app);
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
    expect(
      (await worker.fetch(pagePost(BASE, ROOM_BODY), broken, createExecutionContext())).status,
    ).toBe(500);
    expect(logged).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ event: "server-error", where: "worker", message: "Error: trial" }),
    );
  });
});

describe("game counts", () => {
  const STARTED = startedCount("computer", "easy");
  const COUNTS = `${ORIGIN}/api/counts?v=${VERSION}`;

  /** The Worker's bindings with a recording dataset and a limit of 60 counts a minute. */
  function countingEnv() {
    const games = recorder();
    return { games, env: envWith({ GAMES: games, COUNT_LIMIT: perKey(60) }) };
  }

  /** A count as a page on the allowed origin posts it, from an address of its own. */
  const postCount = (
    body: string,
    headers: Record<string, string>,
    env: WorkerEnv,
    address = COUNTS,
  ) =>
    worker.fetch(
      pagePost(address, body, { "Accept-Language": "pt-BR,pt;q=0.9", ...headers }),
      env,
      createExecutionContext(),
    );

  it("POST /api/counts writes the count with the browser's first language and answers 204", async () => {
    const { games, env } = countingEnv();
    const response = await postCount(JSON.stringify(STARTED), {}, env);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(games.points).toEqual([
      { indexes: ["game-started"], blobs: ["computer", "easy", "", "", "pt-BR"], doubles: [0] },
    ]);
  });

  it("POST /api/counts takes a lesson count and refuses an unknown lesson", async () => {
    const { games, env } = countingEnv();
    const lesson = lessonEnded("focus", 2, false);
    expect((await postCount(JSON.stringify(lesson), {}, env)).status).toBe(204);
    const unknown = { ...lessonStarted("moving"), level: "chess" };
    expect((await postCount(JSON.stringify(unknown), {}, env)).status).toBe(400);
    expect(games.points).toEqual([
      { indexes: ["lesson-ended"], blobs: ["lesson", "focus", "left", "", "pt-BR"], doubles: [2] },
    ]);
  });

  it("a browser that sends GPC or DNT gets 204 and is not counted", async () => {
    const { games, env } = countingEnv();
    for (const objection of [{ "Sec-GPC": "1" }, { DNT: "1" }]) {
      expect((await postCount(JSON.stringify(STARTED), objection, env)).status).toBe(204);
    }
    expect(games.points).toEqual([]);
  });

  it("a count from another origin, or none, gets 403 and writes nothing", async () => {
    const { games, env } = countingEnv();
    const body = JSON.stringify(STARTED);
    expect((await postCount(body, { Origin: "https://evil.test" }, env)).status).toBe(403);
    const none = pagePost(COUNTS, body);
    none.headers.delete("Origin");
    expect((await worker.fetch(none, env, createExecutionContext())).status).toBe(403);
    expect(games.points).toEqual([]);
  });

  it("a count that isn't JSON gets 415, one over 1 KiB 413, and one that isn't a count 400", async () => {
    const { games, env } = countingEnv();
    const body = JSON.stringify(STARTED);
    expect((await postCount(body, { "content-type": "text/plain" }, env)).status).toBe(415);
    expect((await postCount(" ".repeat(1025), {}, env)).status).toBe(413);
    const refused = [
      { ...STARTED, mode: "online", level: "" },
      { event: "game-started" },
      { ...STARTED, turns: 3 },
    ];
    for (const count of refused) {
      const response = await postCount(JSON.stringify(count), {}, env);
      expect(response.status).toBe(400);
      expect(await response.text()).toBe("The body is not a game count.");
    }
    expect(games.points).toEqual([]);
  });

  it("the 61st count in a minute from one address gets 429", async () => {
    const { games, env } = countingEnv();
    const send = () =>
      postCount(JSON.stringify(STARTED), { "cf-connecting-ip": "203.0.113.21" }, env);
    for (let sent = 1; sent <= 60; sent++) expect((await send()).status).toBe(204);
    const refused = await send();
    expect(refused.status).toBe(429);
    expect(await refused.text()).toBe("Too many game counts; try again in a minute.");
    expect(games.points).toHaveLength(60);
  });

  it("a count from the desktop app is let through its preflight, written, and answered with CORS", async () => {
    const { games, env } = countingEnv();
    const app = "tauri://localhost";
    const allowed = await preflight(app, COUNTS);
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("access-control-allow-origin")).toBe(app);
    const response = await postCount(JSON.stringify(STARTED), { Origin: app }, env);
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(app);
    expect(games.points).toHaveLength(1);
  });

  it("a count at another version of the protocol, or none, gets 410 and writes nothing", async () => {
    const { games, env } = countingEnv();
    for (const address of [`${ORIGIN}/api/counts?v=0`, `${ORIGIN}/api/counts`]) {
      const response = await postCount(JSON.stringify(STARTED), {}, env, address);
      expect(response.status, address).toBe(410);
    }
    expect(games.points).toEqual([]);
  });

  it("an online seat keeps its browser's language from the upgrade, or null when it objects", async () => {
    const languages = async (second: Record<string, string>) => {
      const { room } = await startedGame(undefined, [{ "Accept-Language": "en-US" }, second]);
      const record = await runInDurableObject(stubOf(room), (_object, state) =>
        state.storage.get<RoomRecord>("room"),
      );
      return [record?.seats.north?.language, record?.seats.south?.language];
    };
    expect(await languages({ "Accept-Language": "es" })).toEqual(["en-US", "es"]);
    expect(await languages({ "Accept-Language": "es", "Sec-GPC": "1" })).toEqual(["en-US", null]);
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
      name: null,
      rating: null,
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
    expect(seats.north).toEqual({
      taken: true,
      connected: false,
      rematch: false,
      name: null,
      rating: null,
    });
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
    return worker.fetch(
      new Request(`${ORIGIN}${path}`, { method }),
      envWith(vars),
      createExecutionContext(),
    );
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
            components: [
              { "/": "/play" },
              { "/": "/team" },
              { "/": "/play.html" },
              { "/": "/team.html" },
            ],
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

  it("a timeout whose save fails is counted once, when the retried alarm saves it", async () => {
    const { room } = await startedGame(undefined, [
      { "Accept-Language": "en-US" },
      { "Accept-Language": "es" },
    ]);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 301 * 1000 + 1);

    const written = await runInDurableObject(stubOf(room), async (instance, state) => {
      const points: unknown[] = [];
      const { GAMES } = (instance as unknown as { env: Env }).env;
      vi.spyOn(GAMES, "writeDataPoint").mockImplementation((point) => void points.push(point));
      vi.spyOn(state.storage, "put").mockRejectedValueOnce(new Error("Storage failed"));
      await expect(instance.alarm()).rejects.toThrow("Storage failed");
      expect(points).toEqual([]);
      await instance.alarm();
      return points;
    });
    expect(written).toEqual(
      ["en-US", "es"].map((language) => ({
        indexes: ["game-ended"],
        blobs: ["online", "", "timeout", "", language],
        doubles: [1],
      })),
    );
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

describe("spectators", () => {
  /** A started game, the side to move first, and a spectator who has heard the room and the game. */
  async function watchedGame() {
    const game = await startedGame();
    const first = game.syncs[0]?.state.toMove;
    if (!first) throw new Error("no sync");
    const watcher = await openWatcher(game.room);
    const heard = await watcher.nextOfType("room");
    const sync = await watcher.nextOfType("sync");
    return { ...game, first, watcher, heard, sync };
  }

  /** The record the room has stored. */
  function storedRecord(room: string) {
    return runInDurableObject(stubOf(room), async (_instance, state) => {
      const stored = await state.storage.get<{ game: { record: unknown[] } }>("room");
      return stored?.game.record;
    });
  }

  it("a watching socket hears the room and the game, then each move as the seats do", async () => {
    const { players, syncs, first, watcher, heard, sync } = await watchedGame();
    expect(heard).toMatchObject({ you: null, watchers: 1, delayed: false });
    // The same game, its clock read a moment later.
    expect({ ...sync, timeLeftMs: 0 }).toEqual({ ...syncs[0], timeLeftMs: 0 });

    players[first].send({ type: "command", command: opening(first), at: 0 });
    const [seat, watched] = await Promise.all([
      players[first].nextOfType("played"),
      watcher.nextOfType("played"),
    ]);
    expect(watched).toEqual(seat);
  });

  it("a watching socket that sends a command is refused watching and closed, and the game is unchanged", async () => {
    const { room, first, watcher } = await watchedGame();
    watcher.send({ type: "command", command: opening(first), at: 0 });
    expect(await watcher.nextOfType("refused")).toEqual({ type: "refused", reason: "watching" });
    expect(await watcher.closed).toBe(1008);
    expect(await storedRecord(room)).toEqual([]);
  });

  // Review: a watching socket's unreadable message was refused malformed and left it open.
  it("a watching socket that sends something unreadable is refused watching and closed", async () => {
    const { watcher } = await watchedGame();
    watcher.send("not json");
    expect(await watcher.nextOfType("refused")).toEqual({ type: "refused", reason: "watching" });
    expect(await watcher.closed).toBe(1008);
  });

  it("the seats hear the number of spectators as one comes and goes", async () => {
    const { room, players } = await startedGame();
    const watcher = await openWatcher(room);
    for (const seat of [players.north, players.south]) {
      expect((await seat.nextOfType("room")).watchers).toBe(1);
    }
    watcher.socket.close(1000);
    for (const seat of [players.north, players.south]) {
      expect((await seat.nextOfType("room")).watchers).toBe(0);
    }
  });

  it("a room takes 50 spectators, refuses the 51st crowded, and still seats a returning player", async () => {
    const { room, players, tokens } = await startedGame();
    for (let count = 0; count < 50; count++) {
      const watcher = await openWatcher(room);
      await watcher.nextOfType("sync");
    }
    const crowded = await openWatcher(room);
    expect(await crowded.nextOfType("refused")).toEqual({ type: "refused", reason: "crowded" });
    expect(await crowded.closed).toBe(1013);

    players.north.socket.close(1000);
    await players.north.closed;
    const back = await open(room);
    back.send({ type: "hello", token: tokens[0] ?? null });
    expect(await back.nextOfType("room")).toMatchObject({ you: "north", watchers: 50 });
    await back.nextOfType("sync");
  });

  it("spectators don't fill the players' 6, and a full room lets a visitor go, never a spectator", async () => {
    const { room, players, first } = await watchedGame();
    const second = await openWatcher(room);
    await second.nextOfType("sync");
    const visitors = [];
    for (let count = 0; count < 4; count++) visitors.push(await visitor(room));

    await open(room);
    expect(await visitors[0]?.closed).toBe(1008);
    players[first].send({ type: "command", command: opening(first), at: 0 });
    const seat = await players[first].nextOfType("played");
    expect(await second.nextOfType("played")).toEqual(seat);
  });

  // Review: one address could hold all 50 places, since only new sockets were limited.
  it("one address holds 10 spectators' sockets in a room, the 11th is refused crowded, and another address still watches", async () => {
    const { room } = await startedGame();
    const address = newAddress();
    for (let count = 0; count < 10; count++) {
      const watcher = await openWatcher(room, address);
      await watcher.nextOfType("sync");
    }
    const crowded = await openWatcher(room, address);
    expect(await crowded.nextOfType("refused")).toEqual({ type: "refused", reason: "crowded" });
    expect(await crowded.closed).toBe(1013);
    const elsewhere = await openWatcher(room);
    await elsewhere.nextOfType("sync");
  });

  // Review: a spectator's page that lost its network left a socket that counted for good.
  it("a spectator's socket with no ping in the heartbeat limit is closed at the room's next message, and the seats hear the count", async () => {
    const { players, watcher } = await watchedGame();
    for (const seat of [players.north, players.south]) {
      expect((await seat.nextOfType("room")).watchers).toBe(1);
    }
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + HEARTBEAT_MS + 1);
    players.north.send({ type: "phrase", phrase: "thanks" });
    expect(await watcher.closed).toBe(1001);
    expect(await watcher.reason).toBe("No heartbeat");
    // The sweep came with North's message, and North's seat is still there.
    expect(await players.south.nextOfType("room")).toMatchObject({
      watchers: 0,
      seats: { north: { connected: true }, south: { connected: true } },
    });
  });

  it(
    "the 31st watching connection in a minute from one address gets 429",
    MINUTE_LIMITED,
    async () => {
      const { room } = await startedGame();
      const address = newAddress();
      for (let count = 0; count < 30; count++) {
        const watcher = await openWatcher(room, address);
        await watcher.nextOfType("sync");
        watcher.socket.close(1000);
        await watcher.closed;
      }
      const refused = await watchUpgrade(room, address);
      expect(refused.status).toBe(429);
      expect(await refused.text()).toBe("Too many spectator connections; try again in a minute.");
      const elsewhere = await openWatcher(room);
      expect(await elsewhere.nextOfType("room")).toMatchObject({ you: null });
    },
  );

  it("after evictDurableObject with webSockets hibernate, a spectator still hears the next move and can still say nothing", async () => {
    const { room, players, first, watcher } = await watchedGame();
    await evictDurableObject(stubOf(room), { webSockets: "hibernate" });

    players[first].send({ type: "command", command: opening(first), at: 0 });
    const seat = await players[first].nextOfType("played");
    expect(await watcher.nextOfType("played")).toEqual(seat);
    watcher.send({ type: "hello", token: null });
    expect(await watcher.nextOfType("refused")).toEqual({ type: "refused", reason: "watching" });
    expect(await watcher.closed).toBe(1008);
  });
});
