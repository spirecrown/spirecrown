// The service worker's work. It keeps every file of one build of the site in one cache and answers
// the site's own requests from there, so the game opens and plays with no connection. A worker
// serves the build it was made with and no other, whole, so a page never mixes one version's code
// with another's: a new version waits until no tab uses the old one, or the player presses Update.

/** The one cache, named in web/privacy.html. */
export const CACHE = "spirecrown.files";

/** A file of the build: the paths it is served at, its key in the cache, and its bytes' hash. */
export interface Entry {
  paths: string[];
  key: string;
  integrity: string;
}

/** What the worker uses of its global scope, so that tests can stand in for it. */
export interface Scope extends EventTarget {
  caches: CacheStorage;
  fetch: typeof fetch;
  location: { origin: string };
  clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  reportError(error: unknown): void;
}

interface Extendable extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface Fetching extends Event {
  request: Request;
  respondWith(response: Promise<Response>): void;
}

/** Paths that always go to the server: the game's API, and the app's downloads. */
const NETWORK = ["/api/", "/download/"];

/** Keeps `entries` in the cache and answers the requests for them from it. */
export function serveOffline(scope: Scope, entries: Entry[]): void {
  const byPath = new Map(
    entries.flatMap((entry) => entry.paths.map((path) => [path, entry] as const)),
  );
  const url = (key: string) => new URL(key, scope.location.origin).href;
  const keys = new Set(entries.map((entry) => url(entry.key)));

  const download = async () => {
    const cache = await scope.caches.open(CACHE);
    await Promise.all(
      entries.map(async ({ paths: [path = ""], key, integrity }) => {
        if (await cache.match(url(key))) return;
        const response = await scope.fetch(path, {
          cache: "no-cache",
          redirect: "error",
          integrity,
        });
        if (!response.ok) throw new Error(`${path} answered ${response.status}`);
        await cache.put(url(key), response);
      }),
    );
  };

  // Installing downloads the files this version doesn't have yet, refusing any that aren't the
  // build's bytes. One failure fails the install, and the browser tries again on the next visit.
  scope.addEventListener("install", (event) => {
    (event as Extendable).waitUntil(
      download().catch((error: unknown) => {
        scope.reportError(error);
        throw error;
      }),
    );
  });

  // Activating removes the files of earlier versions, then serves the open pages.
  scope.addEventListener("activate", (event) => {
    const cleanUp = async () => {
      const cache = await scope.caches.open(CACHE);
      const stale = (await cache.keys()).filter((request) => !keys.has(request.url));
      await Promise.all(stale.map((request) => cache.delete(request)));
      await scope.clients.claim();
    };
    (event as Extendable).waitUntil(cleanUp());
  });

  // A listed file is answered from the cache, whatever its query; everything else goes to the
  // network untouched.
  scope.addEventListener("fetch", (event) => {
    const { request } = event as Fetching;
    const { origin, pathname } = new URL(request.url);
    const entry =
      request.method === "GET" &&
      origin === scope.location.origin &&
      !NETWORK.some((start) => pathname.startsWith(start))
        ? byPath.get(pathname)
        : undefined;
    if (!entry) return;
    const answer = async () => {
      const cache = await scope.caches.open(CACHE);
      return (await cache.match(url(entry.key))) ?? scope.fetch(request);
    };
    (event as Fetching).respondWith(answer());
  });

  // Update, from a page: the waiting version takes over.
  scope.addEventListener("message", (event) => {
    const { data } = event as MessageEvent<unknown>;
    if (typeof data === "object" && data !== null && "type" in data && data.type === "update") {
      void scope.skipWaiting();
    }
  });
}
