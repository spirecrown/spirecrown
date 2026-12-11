// Copies a release's files into the DOWNLOADS bucket under its version, then switches the two
// manifests to it, so that a manifest never names a file that isn't there yet:
//   node server/scripts/publish-downloads.ts <folder> <tag> [--local <origin>]
// publish.yml runs it on the files of a published release, which `gh release download <tag>` put
// in <folder>; it asks GitHub, through gh, for the names behind latest.json's addresses. With
// --local it fills wrangler's local bucket instead, and the updater's manifest points at the local
// Worker at <origin>, for a trial of the updater against `wrangler dev`.
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { steps } from "../../scripts/steps.ts";
import { PLATFORMS, SITE } from "@spirecrown/protocol/downloads";
import type { Asset } from "@spirecrown/protocol/downloads";
import { contentTypeOf, downloadsFrom, manifestFor, releaseDay } from "../src/downloads.ts";
import type { GitHubAsset } from "../src/downloads.ts";

const BUCKET = "spirecrown-downloads";
const FOREVER = "public, max-age=31536000, immutable";
const server = fileURLToPath(new URL("../", import.meta.url));
const { say, run, read } = steps("publish-downloads");

const [folderArgument, tag, flag, localOrigin] = process.argv.slice(2);
const local = flag === "--local";
if (!folderArgument || !tag?.startsWith("v") || (local && !localOrigin) || (flag && !local)) {
  console.error(
    "Usage: node server/scripts/publish-downloads.ts <folder> <tag> [--local <origin>]",
  );
  process.exit(1);
}
const folder = resolve(folderArgument);
const version = tag.slice(1);
const origin = local && localOrigin ? localOrigin : SITE;

/** Puts one file into the bucket at this key. */
function put(key: string, path: string, cacheControl: string, attachment = false): void {
  const name = key.split("/").at(-1) ?? key;
  run(
    "pnpm",
    [
      "exec",
      "wrangler",
      "r2",
      "object",
      "put",
      `${BUCKET}/${key}`,
      "--file",
      path,
      local ? "--local" : "--remote",
      "--content-type",
      contentTypeOf(name),
      "--cache-control",
      cacheControl,
      ...(attachment ? ["--content-disposition", "attachment"] : []),
    ],
    { cwd: server },
  );
}

say(`reading the release's files in ${folder}`);
const assets: Asset[] = readdirSync(folder)
  .filter((name) => statSync(join(folder, name)).isFile())
  .map((name) => ({ name, size: statSync(join(folder, name)).size }));
const names = assets.map(({ name }) => name);
say(`listing the release's files on GitHub, whose addresses latest.json gives`);
const listed = JSON.parse(read("gh", ["release", "view", tag, "--json", "assets"])) as {
  assets: GitHubAsset[];
};
const onGitHub = listed.assets.filter(({ name }) => names.includes(name));
const built = readFileSync(join(folder, "latest.json"), "utf8");
const latest = manifestFor(built, version, onGitHub, origin);
// The release's own day, so that rolling back to it, or publishing it again, keeps its date.
const downloads = downloadsFrom(version, releaseDay(built), assets);
const installers = Object.values(PLATFORMS);

for (const name of names.filter((each) => each !== "latest.json")) {
  say(`uploading ${version}/${name}`);
  const installer = installers.some((suffix) => name.endsWith(suffix));
  put(`${version}/${name}`, join(folder, name), FOREVER, installer);
}

const manifests = mkdtempSync(join(tmpdir(), "spirecrown-manifests-"));
writeFileSync(join(manifests, "latest.json"), latest);
writeFileSync(join(manifests, "downloads.json"), `${JSON.stringify(downloads, null, 2)}\n`);
for (const name of ["latest.json", "downloads.json"]) {
  say(`switching ${name} to ${version}`);
  put(name, join(manifests, name), "no-cache");
}
say(`done: ${origin}/download/ serves ${version}`);
