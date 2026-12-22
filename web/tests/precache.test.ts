// The service worker's logic, in Node, against a stand-in for its global scope: a cache backed by
// a Map, a `fetch` that answers from a table, and events whose `waitUntil` and `respondWith`
// collect their promises.
import { describe, expect, it, vi } from "vitest";
import { CACHE, serveOffline } from "../src/precache";
import type { Entry, Scope } from "../src/precache";

const ORIGIN = "https://spirecrown.test";

const ENTRIES: Entry[] = [
  { paths: ["/", "/index.html"], key: "/?v=1111", integrity: "sha256-index" },
  { paths: ["/play", "/play.html"], key: "/play?v=2222", integrity: "sha256-play" },
  { paths: ["/assets/a-1.js"], key: "/assets/a-1.js?v=3333", integrity: "sha256-a" },
];

const KEYS = ENTRIES.map(({ key }) => `${ORIGIN}${key}`);

/** A cache that keeps responses by their exact URL, as the browser's does for URLs without Vary. */
class FakeCache {
  readonly stored = new Map<string, Response>();

  async match(url: string): Promise<Response | undefined> {
    return this.stored.get(url)?.clone();
  }

  async put(url: string, response: Response): Promise<void> {
    this.stored.set(url, response);
  }

  async keys(): Promise<Request[]> {
    return [...this.stored.keys()].map((url) => new Request(url));
  }

  async delete(request: Request): Promise<boolean> {
    return this.stored.delete(request.url);
  }
}

/** A stand-in for the worker's global scope; `answers` says what `fetch` answers for each path. */
function fakeScope(answers: Record<string, number> = {}) {
  const cache = new FakeCache();
  const order: string[] = [];
  const target = new EventTarget();
  const fetcher = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
    async (input) => {
      const path = input instanceof Request ? new URL(input.url).pathname : String(input);
      return new Response(`network ${path}`, { status: answers[path] ?? 200 });
    },
  );
  const scope = Object.assign(target, {
    caches: {
      open: async (name: string) => {
        expect(name).toBe(CACHE);
        return cache;
      },
    } as unknown as CacheStorage,
    fetch: fetcher as unknown as typeof fetch,
    location: { origin: ORIGIN },
    clients: { claim: vi.fn(async () => void order.push("claim")) },
    skipWaiting: vi.fn(async () => undefined),
    reportError: vi.fn(),
  });
  cache.delete = vi.fn(async (request: Request) => {
    order.push(`delete ${request.url}`);
    return cache.stored.delete(request.url);
  });
  serveOffline(scope satisfies Scope, ENTRIES);
  return { scope, cache, fetcher, order };
}

/** Dispatches a lifecycle event and returns the promise its handler gave `waitUntil`. */
function lifecycle(scope: EventTarget, type: "install" | "activate"): Promise<unknown> {
  const waited: Promise<unknown>[] = [];
  const event = Object.assign(new Event(type), {
    waitUntil: (promise: Promise<unknown>) => waited.push(promise),
  });
  scope.dispatchEvent(event);
  return Promise.all(waited);
}

/** Dispatches a fetch event; resolves to the answer given to `respondWith`, or null for none. */
async function request(scope: EventTarget, url: string, method = "GET"): Promise<Response | null> {
  const answers: Promise<Response>[] = [];
  const event = Object.assign(new Event("fetch"), {
    request: new Request(new URL(url, ORIGIN), { method }),
    respondWith: (answer: Promise<Response>) => answers.push(answer),
  });
  scope.dispatchEvent(event);
  return answers[0] ?? null;
}

/** A cache holding a response under each key, saying which file it is. */
function filled(cache: FakeCache): void {
  for (const key of KEYS) cache.stored.set(key, new Response(`cached ${key}`));
}

describe("precache: installing", () => {
  it("precache: install fetches each file once, with its integrity, no-cache, and no redirects, and stores it under its key", async () => {
    const { scope, cache, fetcher } = fakeScope();
    await lifecycle(scope, "install");
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls).toEqual(
      expect.arrayContaining(
        ENTRIES.map(({ paths, integrity }) => [
          paths[0],
          { cache: "no-cache", redirect: "error", integrity },
        ]),
      ),
    );
    expect([...cache.stored.keys()].sort()).toEqual([...KEYS].sort());
  });

  it("precache: install skips files already cached under their key", async () => {
    const { scope, cache, fetcher } = fakeScope();
    cache.stored.set(`${ORIGIN}/play?v=2222`, new Response("kept"));
    await lifecycle(scope, "install");
    expect(fetcher.mock.calls.map(([path]) => path).sort()).toEqual(["/", "/assets/a-1.js"]);
  });

  it("precache: install fails, and reports, when a file can't be fetched", async () => {
    const { scope } = fakeScope({ "/play": 404 });
    await expect(lifecycle(scope, "install")).rejects.toThrow("/play answered 404");
    expect(scope.reportError).toHaveBeenCalledOnce();
  });
});

describe("precache: activating", () => {
  it("precache: activate removes keys the list doesn't hold, then claims the pages", async () => {
    const { scope, cache, order } = fakeScope();
    filled(cache);
    cache.stored.set(`${ORIGIN}/play?v=old`, new Response("old"));
    await lifecycle(scope, "activate");
    expect([...cache.stored.keys()].sort()).toEqual([...KEYS].sort());
    expect(order).toEqual([`delete ${ORIGIN}/play?v=old`, "claim"]);
  });
});

describe("precache: answering requests", () => {
  it("precache: a page is answered from the cache at its address, its file name, and with any query", async () => {
    const { scope, cache } = fakeScope();
    filled(cache);
    for (const url of ["/play?room=abcdefghij", "/play.html", "/play"]) {
      expect(await (await request(scope, url))?.text(), url).toBe(`cached ${ORIGIN}/play?v=2222`);
    }
    expect(await (await request(scope, "/index.html"))?.text()).toBe(`cached ${ORIGIN}/?v=1111`);
  });

  it("precache: a listed file missing from the cache comes from the network", async () => {
    const { scope, fetcher } = fakeScope();
    const answer = await request(scope, "/assets/a-1.js");
    expect(await answer?.text()).toBe("network /assets/a-1.js");
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[0]).toBeInstanceOf(Request);
  });

  it("precache: the API, downloads, other methods, other origins, and unlisted paths are left to the network", async () => {
    const { scope, cache } = fakeScope();
    filled(cache);
    for (const [url, method] of [
      ["/api/rooms", "GET"],
      ["/download/latest.json", "GET"],
      ["/play", "POST"],
      ["https://elsewhere.test/play", "GET"],
      ["/g/abc", "GET"],
    ] as const) {
      expect(await request(scope, url, method), `${method} ${url}`).toBeNull();
    }
  });
});

describe("precache: updating", () => {
  it("precache: the update message, and only it, makes the waiting worker take over", () => {
    const { scope } = fakeScope();
    const message = (data: unknown) => scope.dispatchEvent(new MessageEvent("message", { data }));
    message({ type: "other" });
    message("update");
    expect(scope.skipWaiting).not.toHaveBeenCalled();
    message({ type: "update" });
    expect(scope.skipWaiting).toHaveBeenCalledOnce();
  });
});
