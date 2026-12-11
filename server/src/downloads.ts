// The desktop app's downloads and the updater's manifest, which publish.yml writes to the
// DOWNLOADS bucket and the Worker serves at /download/. Each release's files are kept under its
// version, and two manifests name the current one: downloads.json, for the home page and the
// links per system, and latest.json, for the updater.
import { isPlatform, PLATFORMS, SITE } from "@spirecrown/protocol/downloads";
import type { Asset, Downloads, Platform } from "@spirecrown/protocol/downloads";
import { status } from "./status.ts";

/** The type each file of a release is served as, by the end of its name. */
export const CONTENT_TYPES: Record<string, string> = {
  ".dmg": "application/x-apple-diskimage",
  ".exe": "application/vnd.microsoft.portable-executable",
  ".AppImage": "application/vnd.appimage",
  ".deb": "application/vnd.debian.binary-package",
  ".rpm": "application/x-rpm",
  ".tar.gz": "application/gzip",
  ".sig": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json",
};

/** The type a file is served as: its suffix's in CONTENT_TYPES, or plain bytes. */
export function contentTypeOf(name: string): string {
  const found = Object.entries(CONTENT_TYPES).find(([suffix]) => name.endsWith(suffix));
  return found?.[1] ?? "application/octet-stream";
}

/** The release's file for each system, from all its files; a system with none or two throws. */
export function downloadsFrom(version: string, date: string, assets: Asset[]): Downloads {
  const entries = Object.entries(PLATFORMS).map(([platform, suffix]) => {
    const found = assets.filter(({ name }) => name.endsWith(suffix));
    const [file] = found;
    if (!file) throw new Error(`The release has no ${suffix} file.`);
    if (found.length > 1) {
      const names = found.map(({ name }) => name).join(", ");
      throw new Error(`The release has two ${suffix} files: ${names}.`);
    }
    return [platform, { name: file.name, size: file.size }];
  });
  return { version, date, files: Object.fromEntries(entries) as Downloads["files"] };
}

/** The updater's latest.json, as far as the publish script reads it. */
interface Manifest {
  version?: string;
  pub_date?: string;
  platforms?: Record<string, { url: string }>;
}

/**
 * The entries of latest.json an installed copy looks for, for each system and installer the
 * release builds. tauri-plugin-updater reads `<os>-<arch>-<installer>` and then `<os>-<arch>`, so
 * without its own entry a copy installed from the .deb would be offered the AppImage.
 */
export const UPDATER_TARGETS = [
  "darwin-aarch64",
  "darwin-aarch64-app",
  "darwin-x86_64",
  "darwin-x86_64-app",
  "windows-x86_64",
  "windows-x86_64-nsis",
  "linux-x86_64",
  "linux-x86_64-appimage",
  "linux-x86_64-deb",
  "linux-x86_64-rpm",
];

/** A file of a release as GitHub lists it: `gh release view <tag> --json assets`. */
export interface GitHubAsset {
  name: string;
  /** `https://api.github.com/repos/<owner>/<repo>/releases/assets/<id>`. */
  apiUrl: string;
}

/** The id of a release's file in its address on GitHub's API; undefined for another address. */
function assetId(url: string): string | undefined {
  return /\/releases\/assets\/(\d+)$/.exec(new URL(url).pathname)?.[1];
}

/** The day a release was built, in UTC, from its latest.json's `pub_date`: `2026-12-20`. */
export function releaseDay(latest: string): string {
  const { pub_date } = JSON.parse(latest) as Manifest;
  const day = pub_date ? new Date(pub_date) : undefined;
  if (!day || Number.isNaN(day.getTime())) throw new Error("latest.json has no pub_date.");
  return day.toISOString().slice(0, 10);
}

/**
 * The updater's latest.json for the bucket: the one tauri-action wrote for the release, with
 * every file's address moved from GitHub to `<origin>/download/<version>/<file>`. tauri-action
 * names each file by its asset's address on GitHub's API, which ends in an id, so `assets`, the
 * release's files as GitHub lists them, gives the name. Everything else, the signatures among it,
 * is kept as it was. Another version's manifest, one that lacks an entry the release builds, or
 * a file not among `assets`, throws.
 */
export function manifestFor(
  latest: string,
  version: string,
  assets: GitHubAsset[],
  origin: string = SITE,
): string {
  const manifest = JSON.parse(latest) as Manifest;
  if (manifest.version !== version) {
    throw new Error(`latest.json is for version ${manifest.version}, not ${version}.`);
  }
  const platforms = manifest.platforms ?? {};
  const missing = UPDATER_TARGETS.filter((target) => !Object.hasOwn(platforms, target));
  if (missing.length > 0) throw new Error(`latest.json has no ${missing.join(", ")}.`);
  const names = new Map(assets.map(({ name, apiUrl }) => [assetId(apiUrl), name]));
  for (const platform of Object.values(platforms)) {
    const id = assetId(platform.url);
    const name = id && names.get(id);
    if (!name) {
      throw new Error(`latest.json names ${platform.url}, which isn't one of the release's files.`);
    }
    platform.url = `${origin}/download/${version}/${encodeURIComponent(name)}`;
  }
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** A version's folder: SemVer, as the app's crate gives it. */
const VERSION = String.raw`\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?`;
const FILE_PATH = new RegExp(`^/download/(${VERSION})/([A-Za-z0-9._-]+)$`);

/** The first and last byte of a range, counted from 0. */
export interface Bytes {
  start: number;
  end: number;
}

/**
 * The bytes a Range header asks for in a file of this size. It is null for the whole file: with
 * no header, or one this doesn't read, several ranges among them, which a server may ignore (RFC
 * 9110, 14.2). It is "none" when the file has none of the bytes, for a 416.
 */
export function requestedBytes(header: string | null, size: number): Bytes | null | "none" {
  const [, first = "", last = ""] = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "") ?? [];
  if (first === "" && last === "") return null;
  if (first === "") {
    const suffix = Number(last);
    return suffix > 0 && size > 0 ? { start: Math.max(size - suffix, 0), end: size - 1 } : "none";
  }
  const start = Number(first);
  const end = last === "" ? size - 1 : Math.min(Number(last), size - 1);
  if (start >= size) return "none";
  // A last byte before the first makes the header invalid, so it is ignored (RFC 9110, 14.1.1).
  return end < start ? null : { start, end };
}

/**
 * A file from the bucket with the metadata it was stored with, its ETag, a range of it when one
 * is asked for, and 304 when the copy the client holds is current. `cacheControl` replaces the
 * stored Cache-Control.
 */
async function serveObject(
  request: Request,
  env: Env,
  key: string,
  cacheControl?: string,
): Promise<Response> {
  // The range is checked against the file's size here, so the bucket is only asked for bytes it has.
  let bytes: Bytes | null = null;
  const header = request.headers.get("Range");
  if (header) {
    const stored = await env.DOWNLOADS.head(key);
    if (!stored) return status(404, "No such download.");
    const asked = requestedBytes(header, stored.size);
    if (asked === "none") {
      return status(416, "The file has no such range.", {
        "Content-Range": `bytes */${stored.size}`,
      });
    }
    bytes = asked;
  }
  const range = bytes ? { offset: bytes.start, length: bytes.end - bytes.start + 1 } : undefined;
  const object = await env.DOWNLOADS.get(key, { onlyIf: request.headers, ...(range && { range }) });
  if (!object) return status(404, "No such download.");
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("ETag", object.httpEtag);
  headers.set("Accept-Ranges", "bytes");
  if (cacheControl) headers.set("Cache-Control", cacheControl);
  // Without a body, a condition failed: the client's copy is current, or it isn't the one asked for.
  if (!("body" in object)) {
    const current =
      request.headers.has("If-None-Match") || request.headers.has("If-Modified-Since");
    return new Response(null, { status: current ? 304 : 412, headers });
  }
  if (bytes) headers.set("Content-Range", `bytes ${bytes.start}-${bytes.end}/${object.size}`);
  const body = request.method === "HEAD" ? null : object.body;
  if (!body) headers.set("Content-Length", String(range ? range.length : object.size));
  return new Response(body, { status: bytes ? 206 : 200, headers });
}

/** `/download/<platform>`: a redirect to the current release's file for that system. */
async function redirect(env: Env, platform: Platform): Promise<Response> {
  const listed = await env.DOWNLOADS.get("downloads.json");
  if (!listed) return status(404, "No download yet.");
  const { version, files } = await listed.json<Downloads>();
  return new Response(null, {
    status: 302,
    headers: {
      Location: `/download/${version}/${files[platform].name}`,
      "Cache-Control": "no-cache",
    },
  });
}

/** The routes under /download/, for GET and HEAD. */
export async function serveDownload(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return status(405, "Only GET and HEAD.", { Allow: "GET, HEAD" });
  }
  const { pathname } = new URL(request.url);
  const name = pathname.slice("/download/".length);
  if (name === "latest.json" || name === "downloads.json") {
    return serveObject(request, env, name, "no-cache");
  }
  if (isPlatform(name)) return redirect(env, name);
  const file = FILE_PATH.exec(pathname);
  if (file) return serveObject(request, env, `${file[1]}/${file[2]}`);
  return status(404, "No such download.");
}
