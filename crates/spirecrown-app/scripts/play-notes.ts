// Writes Play's release notes from a release's CHANGELOG section, which release.yml hands over:
//   node crates/spirecrown-app/scripts/play-notes.ts notes.md
// Play takes at most 500 characters; TestFlight takes the whole section.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

/** Play's limit on a release's notes, in characters. */
export const PLAY_LIMIT = 500;

/** The notes as they are if they fit Play's limit, or cut after the last full sentence that does. */
export function playNotes(notes: string): string {
  const text = notes.trim();
  if (text.length <= PLAY_LIMIT) return text;
  const within = text.slice(0, PLAY_LIMIT);
  const end = Math.max(...[...within.matchAll(/[.!?](?=\s|$)/g)].map((found) => found.index));
  return end > 0 ? within.slice(0, end + 1) : within;
}

if (import.meta.main) {
  const [source] = process.argv.slice(2);
  if (!source) throw new Error("Name the file with the release's notes.");
  const out = fileURLToPath(
    new URL("../fastlane/metadata/android/en-US/changelogs/default.txt", import.meta.url),
  );
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${playNotes(readFileSync(source, "utf8"))}\n`);
  console.log(`play-notes: wrote ${out}`);
}
