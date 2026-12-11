import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { androidPackages, javascriptPackages, noticesText, rustPackages } from "../notices.ts";

const MIT = "MIT License\n\nPermission is hereby granted...";
const MPL = "Mozilla Public License Version 2.0\n...";
const CRATES = "https://crates.io/crates";
const NPM = "https://www.npmjs.com/package";

const SELECTORS = {
  name: "selectors",
  version: "0.24.0",
  license: "MPL-2.0",
  source: `${CRATES}/selectors/0.24.0`,
};
const CSSPARSER = {
  name: "cssparser",
  version: "0.29.6",
  license: "MPL-2.0",
  source: `${CRATES}/cssparser/0.29.6`,
};
const ZOD = { name: "zod", version: "4.6.7", license: "MIT", source: `${NPM}/zod/v/4.6.7` };

/** A package folder with this license file in it. */
function folder(file: string, text: string): string {
  const made = mkdtempSync(join(tmpdir(), "notices-"));
  writeFileSync(join(made, "package.json"), "{}");
  writeFileSync(join(made, file), text);
  return made;
}

describe("the third-party notices", () => {
  // Review: MPL-2.0 asks that a binary say where its source is, and the notices said only each
  // package's version and license.
  it("reads each crate cargo about lists under its license, with its source on crates.io", () => {
    const about = {
      licenses: [
        {
          id: "MPL-2.0",
          text: MPL,
          used_by: [
            { crate: { name: "selectors", version: "0.24.0" } },
            { crate: { name: "cssparser", version: "0.29.6" } },
          ],
        },
      ],
    };
    expect(rustPackages(about)).toEqual([
      { ...SELECTORS, text: MPL },
      { ...CSSPARSER, text: MPL },
    ]);
  });

  it("reads each JavaScript package's license file, with its source on npm", () => {
    const zod = folder("LICENSE", MIT);
    const noble = folder("LICENSE.md", MIT);
    const listed = {
      MIT: [
        { name: "zod", versions: ["4.6.7"], paths: [zod] },
        { name: "@noble/hashes", versions: ["2.5.0"], paths: [noble] },
      ],
    };
    expect(javascriptPackages(listed)).toEqual([
      { ...ZOD, text: MIT },
      {
        name: "@noble/hashes",
        version: "2.5.0",
        license: "MIT",
        source: `${NPM}/@noble/hashes/v/2.5.0`,
        text: MIT,
      },
    ]);
    const bare = folder("README.md", "no license here");
    expect(() =>
      javascriptPackages({ MIT: [{ name: "x", versions: ["1.0.0"], paths: [bare] }] }),
    ).toThrow(`x 1.0.0 has no license file in ${bare}.`);
  });

  it("gives Rust first, then JavaScript, sorted by name, each license text once", () => {
    const serde = {
      name: "serde",
      version: "1.0.0",
      license: "MIT",
      source: `${CRATES}/serde/1.0.0`,
    };
    const text = noticesText(
      [
        { ...SELECTORS, text: MPL },
        { ...CSSPARSER, text: `${MPL}\n` },
        { ...serde, text: MIT },
      ],
      [{ ...ZOD, text: MIT }],
    );
    expect(text.indexOf("Rust crates")).toBeLessThan(text.indexOf("JavaScript packages"));
    expect(text).toContain(
      `cssparser 0.29.6 (MPL-2.0): ${CRATES}/cssparser/0.29.6\n` +
        `selectors 0.24.0 (MPL-2.0): ${CRATES}/selectors/0.24.0\n\n${MPL}`,
    );
    expect(text.split(MPL)).toHaveLength(2);
    expect(text.indexOf("serde 1.0.0 (MIT)")).toBeLessThan(text.indexOf("zod 4.6.7 (MIT)"));
    expect(text.endsWith(`zod 4.6.7 (MIT): ${NPM}/zod/v/4.6.7\n\n${MIT}\n`)).toBe(true);
    expect(text).not.toContain("Android libraries");
  });

  it("reads each Android library Licensee lists, with a license text the others give", () => {
    const APACHE = "Apache License\nVersion 2.0, January 2004...";
    const known = [{ ...SELECTORS, license: "Apache-2.0", text: APACHE }];
    const artifacts = [
      {
        groupId: "com.google.firebase",
        artifactId: "firebase-messaging",
        version: "25.0.1",
        spdxLicenses: [
          { identifier: "Apache-2.0", url: "https://www.apache.org/licenses/LICENSE-2.0" },
        ],
      },
      {
        groupId: "com.example",
        artifactId: "odd",
        version: "1.0",
        unknownLicenses: [{ name: "Odd License", url: "https://example.com/license" }],
      },
    ];
    const android = androidPackages(artifacts, known);
    expect(android).toEqual([
      {
        name: "com.google.firebase:firebase-messaging",
        version: "25.0.1",
        license: "Apache-2.0",
        source: "https://mvnrepository.com/artifact/com.google.firebase/firebase-messaging/25.0.1",
        text: APACHE,
      },
      {
        name: "com.example:odd",
        version: "1.0",
        license: "Odd License",
        source: "https://mvnrepository.com/artifact/com.example/odd/1.0",
        text: "The Odd License license: https://example.com/license",
      },
    ]);
    const text = noticesText(known, [{ ...ZOD, text: MIT }], android);
    expect(text.indexOf("JavaScript packages")).toBeLessThan(text.indexOf("Android libraries"));
    expect(text).toContain(
      "com.google.firebase:firebase-messaging 25.0.1 (Apache-2.0): https://mvnrepository.com/artifact/com.google.firebase/firebase-messaging/25.0.1",
    );
  });
});

/** Each job of release.yml, by name. */
function releaseJobs(): Map<string, string> {
  const workflow = readFileSync(
    new URL("../../../../.github/workflows/release.yml", import.meta.url),
    "utf8",
  );
  const jobs = workflow.slice(workflow.indexOf("\njobs:\n")).split(/\n(?= {2}[\w-]+:\n)/);
  return new Map(jobs.slice(1).map((job) => [job.trim().split(":")[0] ?? "", job]));
}

describe("the release workflow's notices", () => {
  // Review: the phone jobs wrote the notices without cargo about, so they failed on every tag; and
  // the Android job wrote them before Licensee's report existed, so they left out its libraries.
  it("installs cargo about in every job that writes the notices", () => {
    const writers = [...releaseJobs()].filter(([, job]) => job.includes("scripts/notices.ts"));
    expect(writers.map(([name]) => name)).toEqual(["build", "android", "ios"]);
    for (const [name, job] of writers) expect(job, name).toContain("cargo-about@");
  });

  it("writes the Android notices after Licensee's report and before the release build", () => {
    const job = releaseJobs().get("android") ?? "";
    const steps = ["licenseeUniversalRelease", "scripts/notices.ts", "android build --aab"].map(
      (step) => job.indexOf(step),
    );
    expect(steps.every((at) => at >= 0)).toBe(true);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });
});
