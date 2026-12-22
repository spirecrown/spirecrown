import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseHeaders } from "../scripts/headers";

const FILE = readFileSync(new URL("../../web/public/_headers", import.meta.url), "utf8");
const RULES = parseHeaders(FILE);
const SITE = RULES.get("/*") ?? new Map<string, string>();

/** A header's value, or a failed test when the `/*` rule doesn't set it. */
function site(name: string): string {
  const value = SITE.get(name);
  if (value === undefined) throw new Error(`/* sets no ${name}`);
  return value;
}

/** The CSP's directives, each with its sources. */
function directives(): Map<string, string[]> {
  const parsed = new Map<string, string[]>();
  for (const directive of site("content-security-policy").split(";")) {
    const [name, ...sources] = directive.trim().split(/\s+/);
    if (name) {
      expect(parsed.has(name), `${name} is listed twice`).toBe(false);
      parsed.set(name, sources);
    }
  }
  return parsed;
}

describe("headers", () => {
  it("headers: parseHeaders reads paths and headers, skips comments and blank lines, and joins a repeated header with a comma", () => {
    const rules = parseHeaders("# c\n/*\n  A: 1\n  b: x: y\n\n/assets/*\n  A: 2\n  A: 3\n");
    expect([...rules.keys()]).toEqual(["/*", "/assets/*"]);
    expect(Object.fromEntries(rules.get("/*") ?? [])).toEqual({ a: "1", b: "x: y" });
    expect(Object.fromEntries(rules.get("/assets/*") ?? [])).toEqual({ a: "2, 3" });
  });

  it("headers: every file gets the 8 security headers from the /* rule, and nothing else", () => {
    expect([...RULES.keys()].sort()).toEqual(["/*", "/assets/*"]);
    expect([...SITE.keys()].sort()).toEqual(
      [
        "content-security-policy",
        "strict-transport-security",
        "referrer-policy",
        "x-content-type-options",
        "permissions-policy",
        "cross-origin-opener-policy",
        "cross-origin-embedder-policy",
        "cross-origin-resource-policy",
      ].sort(),
    );
  });

  it("headers: the CSP loads only from the site itself, with no inline code and no eval", () => {
    const csp = directives();
    expect(csp.get("default-src")).toEqual(["'none'"]);
    expect(csp.get("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    for (const name of [
      "style-src",
      "img-src",
      "font-src",
      "connect-src",
      "worker-src",
      "manifest-src",
      "form-action",
    ]) {
      expect(csp.get(name), name).toEqual(["'self'"]);
    }
    expect(csp.get("base-uri")).toEqual(["'none'"]);
    expect(csp.get("frame-ancestors")).toEqual(["'none'"]);
    for (const [name, sources] of csp) {
      for (const source of sources) {
        expect(["'unsafe-inline'", "'unsafe-eval'", "*"], `${name} ${source}`).not.toContain(
          source,
        );
        expect(/^(data|blob|http|https):/.test(source), `${name} ${source}`).toBe(false);
      }
    }
  });

  it("headers: HSTS lasts at least a year and covers subdomains, without asking for preload", () => {
    const parts = site("strict-transport-security")
      .split(";")
      .map((part) => part.trim());
    const age = Number(parts.find((part) => part.startsWith("max-age="))?.slice("max-age=".length));
    expect(age).toBeGreaterThanOrEqual(31_536_000);
    expect(parts).toContain("includeSubDomains");
    expect(parts).not.toContain("preload");
  });

  it("headers: Referrer-Policy is same-origin, which keeps the Origin header the Worker checks on its own POSTs", () => {
    // The Fetch standard's "append a request Origin header" sends `Origin: null` on a POST whose
    // referrer policy is no-referrer, even to the same origin, and the Worker refuses that.
    expect(site("referrer-policy")).toBe("same-origin");
  });

  it("headers: the site is cross-origin isolated, and its files are its own", () => {
    expect(site("cross-origin-opener-policy")).toBe("same-origin");
    expect(site("cross-origin-embedder-policy")).toBe("require-corp");
    expect(site("cross-origin-resource-policy")).toBe("same-origin");
  });

  it("headers: Permissions-Policy turns off every feature it lists, and leaves clipboard and share alone", () => {
    const entries = site("permissions-policy")
      .split(",")
      .map((entry) => entry.trim());
    for (const entry of entries) expect(entry).toMatch(/^[a-z-]+=\(\)$/);
    const names = entries.map((entry) => entry.slice(0, entry.indexOf("=")));
    expect(names.sort()).toEqual([
      "accelerometer",
      "camera",
      "geolocation",
      "gyroscope",
      "magnetometer",
      "microphone",
      "payment",
      "usb",
    ]);
    expect(names).not.toContain("clipboard-write");
    expect(names).not.toContain("web-share");
  });

  it("headers: /assets/* is cached for a year as immutable, and /* sets no Cache-Control", () => {
    expect(Object.fromEntries(RULES.get("/assets/*") ?? [])).toEqual({
      "cache-control": "public, max-age=31536000, immutable",
    });
    expect(SITE.has("cache-control")).toBe(false);
  });

  it("headers: every line fits Cloudflare's 2,000 characters", () => {
    for (const line of FILE.split("\n")) expect(line.length).toBeLessThanOrEqual(2000);
  });
});
