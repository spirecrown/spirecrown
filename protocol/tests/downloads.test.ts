import { describe, expect, it } from "vitest";
import { isPlatform, parseDownloads, PLATFORMS } from "../src/downloads";

const LISTED = {
  version: "0.1.0",
  date: "2026-12-20",
  files: Object.fromEntries(
    Object.keys(PLATFORMS).map((platform) => [platform, { name: `${platform}.bin`, size: 1 }]),
  ),
};

describe("the list of downloads", () => {
  it("parseDownloads accepts a whole list", () => {
    expect(parseDownloads(JSON.stringify(LISTED))).toEqual(LISTED);
  });

  it.each([
    ["text that isn't JSON", "{"],
    ["null", "null"],
    ["no version", JSON.stringify({ ...LISTED, version: 1 })],
    ["a date that isn't a day", JSON.stringify({ ...LISTED, date: "20 December 2026" })],
    ["no files", JSON.stringify({ ...LISTED, files: null })],
    [
      "a file with no size",
      JSON.stringify({ ...LISTED, files: { ...LISTED.files, macos: { name: "x" } } }),
    ],
  ])("parseDownloads refuses %s", (_name, text) => {
    expect(parseDownloads(text)).toBeNull();
  });

  it("isPlatform names the five downloads and nothing else", () => {
    expect(Object.keys(PLATFORMS).every(isPlatform)).toBe(true);
    expect(isPlatform("beos")).toBe(false);
    expect(isPlatform("toString")).toBe(false);
  });
});
