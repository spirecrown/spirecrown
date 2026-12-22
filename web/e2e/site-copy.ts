// A copy of the built site, served by a small server of the test's own, which the test can stop
// to cut the network for the page and its service worker alike, and change to make a new version.
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { parseHeaders } from "../../server/scripts/headers.ts";
import { offlineEntry } from "../scripts/offline.ts";

const DIST = join(import.meta.dirname, "../dist");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

export interface SiteCopy {
  url: string;
  /** Stops the server, closing every open connection. */
  stop(): Promise<void>;
  /** Edits a file of the copy, and its hash in the copy's sw.js, as a deploy of a new version would. */
  change(file: string, edit: (text: string) => string): void;
}

/** Serves a copy of web/dist on a free port, with clean page addresses and the site's headers. */
export async function serveCopy(): Promise<SiteCopy> {
  const root = mkdtempSync(join(tmpdir(), "spirecrown-site-"));
  cpSync(DIST, root, { recursive: true });
  const written = readFileSync(join(root, "_headers"), "utf8");
  const headers = parseHeaders(written).get("/*") ?? new Map();

  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://copy");
    const page = pathname === "/" ? "index.html" : `${pathname.slice(1)}.html`;
    const file = extname(pathname) ? pathname.slice(1) : page;
    const path = join(root, file);
    const type = TYPES[extname(file)];
    if (!type || !existsSync(path)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { ...Object.fromEntries(headers), "Content-Type": type });
    response.end(readFileSync(path));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
    change(file, edit) {
      const before = readFileSync(join(root, file));
      const after = edit(before.toString("utf8"));
      writeFileSync(join(root, file), after);
      const old = offlineEntry(file, before, written);
      const made = offlineEntry(file, new TextEncoder().encode(after), written);
      const worker = readFileSync(join(root, "sw.js"), "utf8")
        .replace(old.key, made.key)
        .replace(old.integrity, made.integrity);
      writeFileSync(join(root, "sw.js"), worker);
    },
  };
}
