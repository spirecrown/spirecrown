import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { makeKey, withPubkey } from "../updater-key.ts";

vi.mock("node:child_process");

describe("the updater key", () => {
  it("writes the public key into the configuration, keeping the rest as it was", () => {
    const before =
      '{\n  "plugins": {\n    "updater": {\n      "pubkey": "",\n      "endpoints": []\n    }\n  }\n}\n';
    expect(withPubkey(before, "dW50cnVzdGVk")).toBe(before.replace('""', '"dW50cnVzdGVk"'));
    expect(() => withPubkey("{}", "key")).toThrow("tauri.conf.json has no plugins.updater.pubkey.");
  });

  // Review: the password went to the CLI on its command line, which other users can read in the
  // process list while it runs.
  it("makes the key without starting a command", async () => {
    const key = join(mkdtempSync(join(tmpdir(), "updater-key-")), "test.key");
    await makeKey(key, "a password for this test only");
    expect(existsSync(key)).toBe(true);
    const pubkey = Buffer.from(readFileSync(`${key}.pub`, "utf8"), "base64").toString();
    expect(pubkey).toMatch(/^untrusted comment: minisign public key/);
    expect(execFileSync).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });
});
