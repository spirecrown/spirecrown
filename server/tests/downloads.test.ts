import { describe, expect, it } from "vitest";
import {
  CONTENT_TYPES,
  contentTypeOf,
  downloadsFrom,
  manifestFor,
  releaseDay,
  requestedBytes,
  UPDATER_TARGETS,
} from "../src/downloads";
import { DOWNLOADS, GITHUB_ASSETS, INSTALLERS, LATEST, OTHER_FILES } from "./release";

describe("a release's downloads", () => {
  it("downloadsFrom picks each platform's file", () => {
    expect(downloadsFrom("0.1.0", "2026-12-20", [...OTHER_FILES, ...INSTALLERS])).toEqual(
      DOWNLOADS,
    );
  });

  it("downloadsFrom throws for a missing or doubled platform", () => {
    const noRpm = INSTALLERS.filter(({ name }) => !name.endsWith(".rpm"));
    expect(() => downloadsFrom("0.1.0", "2026-12-20", noRpm)).toThrow(
      "The release has no .rpm file.",
    );
    const twoDmgs = [
      ...INSTALLERS.filter(({ name }) => !name.endsWith(".dmg")),
      { name: "a.dmg", size: 1 },
      { name: "b.dmg", size: 2 },
    ];
    expect(() => downloadsFrom("0.1.0", "2026-12-20", twoDmgs)).toThrow(
      "The release has two .dmg files: a.dmg, b.dmg.",
    );
  });

  // Review: tauri-action v1 gives each file's address on GitHub's API, which ends in the asset's
  // id, not its name, so the manifest named no file of the release and publishing threw.
  it("manifestFor moves every URL to spirecrown.com, naming each file by its asset's id", () => {
    const moved = JSON.parse(
      manifestFor(JSON.stringify(LATEST), "0.1.0", GITHUB_ASSETS),
    ) as typeof LATEST;
    const download = "https://spirecrown.com/download/0.1.0";
    expect(moved.platforms["darwin-aarch64-app"].url).toBe(
      `${download}/Spirecrown_universal.app.tar.gz`,
    );
    expect(moved.platforms["windows-x86_64"].url).toBe(
      `${download}/Spirecrown_0.1.0_x64-setup.exe`,
    );
    expect(moved.platforms["linux-x86_64-deb"].url).toBe(`${download}/Spirecrown_0.1.0_amd64.deb`);
    for (const [platform, entry] of Object.entries(LATEST.platforms)) {
      const now = moved.platforms[platform as keyof typeof LATEST.platforms];
      const file = GITHUB_ASSETS.find(({ apiUrl }) => apiUrl === entry.url)?.name;
      expect(now.url).toBe(`${download}/${file}`);
      expect(now.signature).toBe(entry.signature);
    }
    expect([moved.version, moved.notes, moved.pub_date]).toEqual([
      LATEST.version,
      LATEST.notes,
      LATEST.pub_date,
    ]);
  });

  it("manifestFor moves the URLs to another origin for a local trial", () => {
    const moved = JSON.parse(
      manifestFor(JSON.stringify(LATEST), "0.1.0", GITHUB_ASSETS, "http://127.0.0.1:8787"),
    ) as typeof LATEST;
    expect(moved.platforms["windows-x86_64"].url).toBe(
      "http://127.0.0.1:8787/download/0.1.0/Spirecrown_0.1.0_x64-setup.exe",
    );
  });

  it("manifestFor throws for a file the release lacks", () => {
    for (const url of [
      "https://api.github.com/repos/spirecrown/spirecrown/releases/assets/999",
      "https://github.com/spirecrown/spirecrown/releases/download/v0.1.0/Other.dmg",
    ]) {
      const other = structuredClone(LATEST);
      other.platforms["darwin-aarch64"].url = url;
      expect(() => manifestFor(JSON.stringify(other), "0.1.0", GITHUB_ASSETS)).toThrow(
        `latest.json names ${url}, which isn't one of the release's files.`,
      );
    }
  });

  // Review: each build of the release adds its systems to latest.json in turn, and nothing
  // checked that all of them arrived before the manifest went live.
  it("manifestFor refuses a latest.json that lacks a system the release builds", () => {
    const partial = structuredClone(LATEST) as {
      platforms: Partial<Record<keyof typeof LATEST.platforms, unknown>>;
    };
    delete partial.platforms["windows-x86_64"];
    delete partial.platforms["linux-x86_64-rpm"];
    expect(() => manifestFor(JSON.stringify(partial), "0.1.0", GITHUB_ASSETS)).toThrow(
      "latest.json has no windows-x86_64, linux-x86_64-rpm.",
    );
    expect(Object.keys(LATEST.platforms)).toEqual(expect.arrayContaining(UPDATER_TARGETS));
  });

  // Review: the version's folder was named by the tag alone, and the date was the day the script
  // ran, so a rollback or a second publish showed that day as the release's.
  it("manifestFor throws for another version's manifest", () => {
    expect(() => manifestFor(JSON.stringify(LATEST), "0.1.1", GITHUB_ASSETS)).toThrow(
      "latest.json is for version 0.1.0, not 0.1.1.",
    );
  });

  it("releaseDay is the day the release was built, in UTC", () => {
    expect(releaseDay(JSON.stringify(LATEST))).toBe("2026-12-20");
    expect(releaseDay(JSON.stringify({ pub_date: "2026-12-20T23:30:00-05:00" }))).toBe(
      "2026-12-21",
    );
    for (const other of [{}, { pub_date: "soon" }]) {
      expect(() => releaseDay(JSON.stringify(other))).toThrow("latest.json has no pub_date.");
    }
  });

  it("content types cover every file a release has", () => {
    expect(CONTENT_TYPES).toEqual({
      ".dmg": "application/x-apple-diskimage",
      ".exe": "application/vnd.microsoft.portable-executable",
      ".AppImage": "application/vnd.appimage",
      ".deb": "application/vnd.debian.binary-package",
      ".rpm": "application/x-rpm",
      ".tar.gz": "application/gzip",
      ".sig": "text/plain; charset=utf-8",
      ".txt": "text/plain; charset=utf-8",
      ".json": "application/json",
    });
    expect(contentTypeOf("Spirecrown_0.1.0_x64-setup.exe")).toBe(
      "application/vnd.microsoft.portable-executable",
    );
    expect(contentTypeOf("Spirecrown_universal.app.tar.gz")).toBe("application/gzip");
    expect(contentTypeOf("Spirecrown_universal.app.tar.gz.sig")).toBe("text/plain; charset=utf-8");
    expect(contentTypeOf("x.bin")).toBe("application/octet-stream");
  });
});

describe("serving a range", () => {
  it("requestedBytes reads a single range in each of its forms", () => {
    expect(requestedBytes("bytes=0-99", 1000)).toEqual({ start: 0, end: 99 });
    expect(requestedBytes("bytes=900-", 1000)).toEqual({ start: 900, end: 999 });
    expect(requestedBytes("bytes=-100", 1000)).toEqual({ start: 900, end: 999 });
    expect(requestedBytes("bytes=990-2000", 1000)).toEqual({ start: 990, end: 999 });
    expect(requestedBytes("bytes=-5000", 1000)).toEqual({ start: 0, end: 999 });
  });

  // Review: the client's Range went to the bucket as it was, so a range past the end of the file
  // got a 206 for bytes the file doesn't have, where it should get 416.
  it("requestedBytes finds none past the end of the file", () => {
    for (const header of ["bytes=5000-", "bytes=1000-1099", "bytes=-0"]) {
      expect(requestedBytes(header, 1000), header).toBe("none");
    }
  });

  it("requestedBytes gives the whole file for a header it doesn't read", () => {
    for (const header of [null, "", "bytes=-", "bytes=0-99,200-299", "items=0-9", "bytes=99-0"]) {
      expect(requestedBytes(header, 1000), String(header)).toBeNull();
    }
  });
});
