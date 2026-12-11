import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LEVELS } from "@spirecrown/protocol/counts";
import { APP_ID } from "@spirecrown/protocol/downloads";
import { PLAY_LIMIT, playNotes } from "../play-notes.ts";

const APP = new URL("../../", import.meta.url);
const METADATA = new URL("fastlane/metadata/", APP);

/** A listing text, without the file's closing line break. */
function text(path: string): string {
  return readFileSync(new URL(path, METADATA), "utf8").replace(/\n$/, "");
}

/** Whether git ignores this path in the fastlane folder, whether or not the file exists. */
function ignored(path: string): boolean {
  const file = fileURLToPath(new URL(`fastlane/${path}`, APP));
  try {
    execFileSync("git", ["check-ignore", "--quiet", "--no-index", file]);
    return true;
  } catch {
    return false;
  }
}

describe("the store listings", () => {
  it("the store texts fit each store's limits", () => {
    expect(text("ios/en-US/name.txt").length).toBeLessThanOrEqual(30);
    expect(text("android/en-US/title.txt").length).toBeLessThanOrEqual(30);
    expect(text("ios/en-US/subtitle.txt").length).toBeLessThanOrEqual(30);
    const keywords = text("ios/en-US/keywords.txt");
    expect(Buffer.byteLength(keywords)).toBeLessThanOrEqual(100);
    expect(keywords).not.toMatch(/\s,|,\s/);
    expect(text("ios/en-US/promotional_text.txt").length).toBeLessThanOrEqual(170);
    expect(text("android/en-US/short_description.txt").length).toBeLessThanOrEqual(80);
    expect(text("ios/en-US/description.txt").length).toBeLessThanOrEqual(4000);
    expect(text("android/en-US/full_description.txt").length).toBeLessThanOrEqual(4000);
  });

  it("both stores show the same description", () => {
    const resolved = (path: string) => realpathSync(fileURLToPath(new URL(path, METADATA)));
    expect(resolved("android/en-US/full_description.txt")).toBe(
      resolved("ios/en-US/description.txt"),
    );
  });

  // Review: the description still offered three levels after Beginner was added.
  it("the description names every level the computer plays at", () => {
    const line = text("ios/en-US/description.txt")
      .split("\n")
      .find((paragraph) => paragraph.includes("Play the computer"));
    for (const level of LEVELS) expect(line).toMatch(new RegExp(`\\b${level}\\b`, "i"));
  });

  it("the listing's addresses are the site's", () => {
    for (const file of ["privacy_url", "support_url", "marketing_url"]) {
      expect(text(`ios/en-US/${file}.txt`)).toMatch(/^https:\/\/spirecrown\.com\//);
    }
  });

  it("Play's release notes end on a sentence within 500 characters", () => {
    const sentence = "Spirecrown now runs on phones, with every way to play the game. ";
    const long = `### Added\n\n- ${sentence.repeat(19)}`;
    expect(long.length).toBeGreaterThan(1200);
    const cut = playNotes(long);
    expect(cut.length).toBeLessThanOrEqual(PLAY_LIMIT);
    expect(cut.endsWith(".")).toBe(true);
    const short = "### Fixed\n\n- The board keeps clear of the notch.";
    expect(playNotes(short)).toBe(short);
  });

  it("the stores, the Android project, and the server name the app by its identifier", () => {
    const read = (path: string) => readFileSync(new URL(path, APP), "utf8");
    const config = JSON.parse(read("tauri.conf.json")) as { identifier: string };
    expect(APP_ID).toBe(config.identifier);
    expect(read("fastlane/Appfile")).toBe(
      `app_identifier("${APP_ID}")\npackage_name("${APP_ID}")\n`,
    );
    expect(read("gen/android/app/build.gradle.kts")).toContain(`applicationId = "${APP_ID}"`);
  });

  // Review: Play's screenshots and release notes are written into the listing's folder, which git
  // kept, so megabytes of screenshots could be committed by accident.
  it("git ignores what the scripts write into the listings, and only that", () => {
    expect(ignored("screenshots/ios/en-US/iPhone-1.png")).toBe(true);
    expect(ignored("metadata/android/en-US/images/phoneScreenshots/1.png")).toBe(true);
    expect(ignored("metadata/android/en-US/changelogs/default.txt")).toBe(true);
    expect(ignored("metadata/android/en-US/title.txt")).toBe(false);
  });
});
