import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";

const run = promisify(execFile);

test("smoke: the smoke test passes against the built site", async () => {
  // The same script CI runs after each deploy, here against the `vite preview` Playwright starts.
  // A failing check exits 1, which rejects with the output.
  const { stdout } = await run("node", ["../server/scripts/smoke.ts", "http://localhost:4173"], {
    timeout: 60_000,
  });
  const lines = stdout.trimEnd().split("\n");
  expect(lines.filter((line) => line.startsWith("✗"))).toEqual([]);
  expect(lines.at(-1)).toBe("Smoke test passed: 10 of 10 checks.");
});
