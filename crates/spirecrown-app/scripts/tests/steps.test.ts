import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { steps } from "../../../../scripts/steps.ts";

vi.mock("node:child_process", () => ({ execFileSync: vi.fn(() => "output") }));

describe("the scripts' steps", () => {
  // Review: notices.ts started pnpm without a shell, which Windows needs to start pnpm's `.cmd`
  // file, so the Windows release build would have stopped there.
  it("start commands through a shell on Windows only", () => {
    expect(steps("test", "win32").read("pnpm", ["--version"])).toBe("output");
    expect(execFileSync).toHaveBeenLastCalledWith(
      "pnpm",
      ["--version"],
      expect.objectContaining({ shell: true, encoding: "utf8" }),
    );
    steps("test", "darwin").run("pnpm", ["--version"], { cwd: "/" });
    expect(execFileSync).toHaveBeenLastCalledWith(
      "pnpm",
      ["--version"],
      expect.objectContaining({ shell: false, stdio: "inherit", cwd: "/" }),
    );
  });
});
