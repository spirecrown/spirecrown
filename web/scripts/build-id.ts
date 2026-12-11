import { execFileSync } from "node:child_process";

/** The commit the site is built from, with `-dirty` for a tree with changes. */
export function buildId(cwd = import.meta.dirname): string {
  try {
    // `--exclude=*` leaves out every tag, so the answer is always the commit's hash.
    const args = ["describe", "--always", "--dirty", "--abbrev=12", "--exclude=*"];
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  } catch {
    return "unknown";
  }
}
