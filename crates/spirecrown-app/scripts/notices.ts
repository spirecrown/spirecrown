// Writes crates/spirecrown-app/THIRD-PARTY-NOTICES.txt: the licenses of the open-source code the
// app is built from, which release.yml bundles with the app and publish.yml uploads beside the
// downloads. The Rust crates come from cargo about (about.toml), the pages' JavaScript from pnpm,
// and, once Gradle has run `licenseeUniversalRelease`, the Android app's libraries from the
// Licensee plugin.
//   node crates/spirecrown-app/scripts/notices.ts
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { steps } from "../../../scripts/steps.ts";

/** One package as the notices name it, with the address of its source. */
export interface Package {
  name: string;
  version: string;
  license: string;
  source: string;
  text: string;
}

/** What `cargo about generate --format json` gives, as far as the notices read it. */
interface About {
  licenses: {
    id: string;
    text: string;
    used_by: { crate: { name: string; version: string } }[];
  }[];
}

/** What the Licensee Gradle plugin's artifacts.json gives for each library, as far as read here. */
export interface Licensee {
  groupId: string;
  artifactId: string;
  version: string;
  spdxLicenses?: { identifier: string; url: string }[];
  unknownLicenses?: { name?: string; url?: string }[];
}

/** What `pnpm licenses list --json` gives: the packages under each license. */
type PnpmLicenses = Record<string, { name: string; versions: string[]; paths: string[] }[]>;

/** Each Rust crate with the license cargo about chose for it and that license's text. */
export function rustPackages(about: About): Package[] {
  return about.licenses.flatMap(({ id, text, used_by }) =>
    used_by.map(({ crate: { name, version } }) => ({
      name,
      version,
      license: id,
      source: `https://crates.io/crates/${name}/${version}`,
      text,
    })),
  );
}

/**
 * Each Android library with its license. Licensee names the license but carries no text, so the
 * text is the one another package already gives for that license, or else the license's address.
 */
export function androidPackages(artifacts: Licensee[], known: Package[]): Package[] {
  const texts = new Map(known.map(({ license, text }) => [license, text]));
  return artifacts.map(({ groupId, artifactId, version, spdxLicenses, unknownLicenses }) => {
    const [spdx] = spdxLicenses ?? [];
    const [unknown] = unknownLicenses ?? [];
    const license = spdx?.identifier ?? unknown?.name ?? "unknown";
    const url = spdx?.url ?? unknown?.url ?? "";
    return {
      name: `${groupId}:${artifactId}`,
      version,
      license,
      source: `https://mvnrepository.com/artifact/${groupId}/${artifactId}/${version}`,
      text: texts.get(license) ?? `The ${license} license: ${url}`,
    };
  });
}

/** A package folder's license file: LICENSE, LICENCE, or COPYING, with any extension. */
function licenseFile(folder: string): string | undefined {
  return readdirSync(folder)
    .sort()
    .find((name) => /^(licen[cs]e|copying)(\W|$)/i.test(name));
}

/** Each JavaScript package with its license and the text of its license file. */
export function javascriptPackages(licenses: PnpmLicenses): Package[] {
  return Object.entries(licenses).flatMap(([license, packages]) =>
    packages.flatMap(({ name, versions, paths }) =>
      versions.map((version, index) => {
        const folder = paths[index] ?? "";
        const file = licenseFile(folder);
        if (!file) throw new Error(`${name} ${version} has no license file in ${folder}.`);
        const source = `https://www.npmjs.com/package/${name}/v/${version}`;
        return { name, version, license, source, text: readFileSync(join(folder, file), "utf8") };
      }),
    ),
  );
}

const RULE = "-".repeat(72);

/** One section of the notices: the packages sorted by name, each license text once. */
function section(title: string, packages: Package[]): string {
  const byText = new Map<string, Package[]>();
  const sorted = [...packages].sort(
    (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  );
  for (const each of sorted) {
    const text = each.text.trim();
    byText.set(text, [...(byText.get(text) ?? []), each]);
  }
  const groups = [...byText].map(([text, covered]) =>
    [
      ...covered.map(
        ({ name, version, license, source }) => `${name} ${version} (${license}): ${source}`,
      ),
      "",
      text,
    ].join("\n"),
  );
  return `${title}\n${"=".repeat(title.length)}\n\n${groups.join(`\n\n${RULE}\n\n`)}`;
}

/** The notices file: the Rust crates first, then the JavaScript packages, then any Android ones. */
export function noticesText(
  rust: Package[],
  javascript: Package[],
  android: Package[] = [],
): string {
  const opening =
    "Spirecrown is built from the open-source software below. Each package is listed with its\n" +
    "version, its license, and the address of its source code, and each license's text follows the\n" +
    "packages it covers.";
  const sections = [section("Rust crates", rust), section("JavaScript packages", javascript)];
  if (android.length > 0) sections.push(section("Android libraries", android));
  return `Third-party notices\n\n${opening}\n\n${sections.join("\n\n\n")}\n`;
}

if (import.meta.main) {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const out = fileURLToPath(new URL("../THIRD-PARTY-NOTICES.txt", import.meta.url));
  const { say, read } = steps("notices");

  say("reading the Rust crates' licenses with cargo about");
  const about = read(
    "cargo",
    [
      "about",
      "generate",
      "--format",
      "json",
      "--workspace",
      "--config",
      "crates/spirecrown-app/about.toml",
    ],
    { cwd: root },
  );
  say("reading the JavaScript packages' licenses with pnpm");
  const pnpm = read(
    "pnpm",
    ["licenses", "list", "--prod", "--json", "--filter", "@spirecrown/web..."],
    { cwd: root },
  );

  const rust = rustPackages(JSON.parse(about) as About);
  const javascript = javascriptPackages(JSON.parse(pnpm) as PnpmLicenses);
  const licensee = fileURLToPath(
    new URL(
      "../gen/android/app/build/reports/licensee/universalRelease/artifacts.json",
      import.meta.url,
    ),
  );
  const android = existsSync(licensee)
    ? androidPackages(JSON.parse(readFileSync(licensee, "utf8")) as Licensee[], [
        ...rust,
        ...javascript,
      ])
    : [];
  writeFileSync(out, noticesText(rust, javascript, android));
  say(
    `wrote ${out}: ${rust.length} Rust crates, ${javascript.length} JavaScript packages, and ${android.length} Android libraries`,
  );
}
