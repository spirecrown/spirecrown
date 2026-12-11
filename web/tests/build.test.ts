// The build's id and the script that reads a logged stack through the build's source maps.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { buildId } from "../scripts/build-id";
import { mapStack } from "../scripts/stack";

/** A dist-maps folder with one hand-written map, for assets/play-1a.js, from build 0123456789ab. */
function mapsFolder(): string {
  const maps = mkdtempSync(`${tmpdir()}/dist-maps-`);
  mkdirSync(`${maps}/assets`);
  writeFileSync(`${maps}/build.txt`, "0123456789ab\n");
  // As Vite writes it, the source is named from the built file's folder, web/dist/assets.
  const map = { version: 3, sources: ["../../src/play.ts"], names: ["strike"], mappings: "AAAAA" };
  writeFileSync(`${maps}/assets/play-1a.js.map`, JSON.stringify(map));
  return maps;
}

describe("build: the build's id", () => {
  it("build: buildId is this checkout's commit, with -dirty when the tree has changes", () => {
    const id = buildId();
    expect(id).toMatch(/^[0-9a-f]{12}(-dirty)?$/);
    const head = execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8" });
    expect(id.slice(0, 12)).toBe(head.trim());
  });

  it("build: buildId is unknown outside a git checkout", () => {
    expect(buildId(mkdtempSync(`${tmpdir()}/no-git-`))).toBe("unknown");
  });
});

describe("stack: reading a logged stack", () => {
  it("stack: a frame of a built file is mapped to its source", () => {
    const report = {
      message: "TypeError: x is undefined",
      stack: [
        "TypeError: x is undefined",
        "    at f (https://spirecrown.com/assets/play-1a.js:1:1)",
        "    at g (https://spirecrown.com/assets/team-9z.js:2:5)",
      ].join("\n"),
      build: "0123456789ab",
    };
    expect(mapStack(report, mapsFolder()).split("\n")).toEqual([
      "TypeError: x is undefined",
      "    at f (src/play.ts:1:1 (strike))",
      "    at g (https://spirecrown.com/assets/team-9z.js:2:5)",
    ]);
  });

  it("stack: a stack with no line naming the error gets the message first", () => {
    const report = {
      message: "TypeError: x is undefined",
      stack: "strike@https://spirecrown.com/assets/play-1a.js:1:1",
      build: "0123456789ab",
    };
    expect(mapStack(report, mapsFolder())).toBe(
      "TypeError: x is undefined\nstrike@src/play.ts:1:1 (strike)",
    );
  });

  it("stack: a report from another build is refused", () => {
    const report = { message: "Error: e", stack: "", build: "ffffffffffff" };
    expect(() => mapStack(report, mapsFolder())).toThrow(
      "These maps are from build 0123456789ab; the report is from build ffffffffffff. Build that commit first.",
    );
  });

  it("stack: the script run from the shell says why it can't map a report, and fails", () => {
    // Reads dist-maps/, which a build may or may not have made: either way, no build is "none".
    const run = spawnSync("node", [`${import.meta.dirname}/../scripts/stack.ts`], {
      input: JSON.stringify({ message: "Error: e", stack: "", build: "none" }),
      encoding: "utf8",
    });
    expect(run.status).toBe(1);
    expect(run.stderr).not.toBe("");
  });
});
