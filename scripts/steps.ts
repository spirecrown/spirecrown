// What the repository's scripts share: each says what it is doing as it runs, and stops at the
// first command that fails.
import { execFileSync } from "node:child_process";
import type { ExecFileSyncOptions } from "node:child_process";

/**
 * `say` prints a line under the script's name; `run` runs a command, its output shown; `read` runs
 * one and gives its output. On Windows a command goes through a shell, the only way Node starts
 * pnpm and the other tools that are `.cmd` files there.
 */
export function steps(name: string, platform: NodeJS.Platform = process.platform) {
  const shell = platform === "win32";
  return {
    say(line: string): void {
      console.log(`${name}: ${line}`);
    },
    run(command: string, args: string[], options: ExecFileSyncOptions = {}): void {
      execFileSync(command, args, { stdio: "inherit", shell, ...options });
    },
    read(command: string, args: string[], options: ExecFileSyncOptions = {}): string {
      const output = { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 } as const;
      return execFileSync(command, args, { shell, ...options, ...output });
    },
  };
}
