import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseHeaders } from "../scripts/headers";
import { headerDifferences, loaded, pagePath } from "../scripts/smoke";

describe("smoke", () => {
  it("smoke: headerDifferences is empty when every header matches, whatever the case of its name", () => {
    const expected = new Map([["x-content-type-options", "nosniff"]]);
    const got = new Headers({ "X-Content-Type-Options": "nosniff", "X-Other": "1" });
    expect(headerDifferences(expected, got)).toEqual([]);
  });

  it("smoke: headerDifferences names a missing header and a changed one, with expected and got", () => {
    const expected = parseHeaders("/*\n  A: 1\n  B: 2\n").get("/*") ?? new Map<string, string>();
    expect(headerDifferences(expected, new Headers({ b: "3" }))).toEqual([
      'A: expected "1", got none',
      'B: expected "2", got "3"',
    ]);
  });

  it("smoke: pagePath gives / for index.html and /name for the rest", () => {
    expect(pagePath("index.html")).toBe("/");
    expect(pagePath("play.html")).toBe("/play");
  });

  it("smoke: loaded follows the pages' scripts to this build's files, not the live build's kept beside them", () => {
    const dist = mkdtempSync(join(tmpdir(), "dist-"));
    mkdirSync(join(dist, "assets"));
    const files = {
      "index.html": '<script type="module" src="/assets/start-new.js"></script>',
      "assets/start-new.js": 'import("./play-new.js")',
      "assets/play-new.js":
        'new Worker("/assets/opponent-worker-new.js"); fetch("/assets/rules-new.wasm")',
      "assets/opponent-worker-new.js": "",
      "assets/rules-new.wasm": "",
      "assets/start-old.js": 'import("./play-old.js")',
      "assets/play-old.js": 'new Worker("/assets/opponent-worker-old.js")',
      "assets/opponent-worker-old.js": "",
      "assets/rules-old.wasm": "",
    };
    for (const [path, text] of Object.entries(files)) writeFileSync(join(dist, path), text);
    expect(loaded(dist, ["index.html"])).toEqual([
      "opponent-worker-new.js",
      "play-new.js",
      "rules-new.wasm",
      "start-new.js",
    ]);
  });
});
