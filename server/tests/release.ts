import type { Asset, Downloads } from "@spirecrown/protocol/downloads";

/** The installers of a release as tauri-action names them, with their sizes. */
export const INSTALLERS: Asset[] = [
  { name: "Spirecrown_0.1.0_universal.dmg", size: 7_600_000 },
  { name: "Spirecrown_0.1.0_x64-setup.exe", size: 4_200_000 },
  { name: "Spirecrown_0.1.0_amd64.AppImage", size: 81_000_000 },
  { name: "Spirecrown_0.1.0_amd64.deb", size: 5_100_000 },
  { name: "Spirecrown-0.1.0-1.x86_64.rpm", size: 5_200_000 },
];

/** The rest of the release's files, which no system downloads. */
export const OTHER_FILES: Asset[] = [
  { name: "Spirecrown_universal.app.tar.gz", size: 7_000_000 },
  { name: "Spirecrown_universal.app.tar.gz.sig", size: 400 },
  { name: "Spirecrown_0.1.0_x64-setup.exe.sig", size: 400 },
  { name: "Spirecrown_0.1.0_amd64.AppImage.sig", size: 400 },
  { name: "Spirecrown_0.1.0_amd64.deb.sig", size: 400 },
  { name: "Spirecrown-0.1.0-1.x86_64.rpm.sig", size: 400 },
  { name: "latest.json", size: 2_000 },
  { name: "THIRD-PARTY-NOTICES.txt", size: 300_000 },
];

/** downloads.json for the release. */
export const DOWNLOADS: Downloads = {
  version: "0.1.0",
  date: "2026-12-20",
  files: {
    macos: { name: "Spirecrown_0.1.0_universal.dmg", size: 7_600_000 },
    windows: { name: "Spirecrown_0.1.0_x64-setup.exe", size: 4_200_000 },
    "linux-appimage": { name: "Spirecrown_0.1.0_amd64.AppImage", size: 81_000_000 },
    "linux-deb": { name: "Spirecrown_0.1.0_amd64.deb", size: 5_100_000 },
    "linux-rpm": { name: "Spirecrown-0.1.0-1.x86_64.rpm", size: 5_200_000 },
  },
};

const API = "https://api.github.com/repos/spirecrown/spirecrown/releases/assets";

/** The release's files as `gh release view --json assets` lists them, each with its asset's id. */
export const GITHUB_ASSETS = [
  { name: "Spirecrown_0.1.0_universal.dmg", apiUrl: `${API}/312000101` },
  { name: "Spirecrown_0.1.0_x64-setup.exe", apiUrl: `${API}/312000102` },
  { name: "Spirecrown_0.1.0_amd64.AppImage", apiUrl: `${API}/312000103` },
  { name: "Spirecrown_0.1.0_amd64.deb", apiUrl: `${API}/312000104` },
  { name: "Spirecrown-0.1.0-1.x86_64.rpm", apiUrl: `${API}/312000105` },
  { name: "Spirecrown_universal.app.tar.gz", apiUrl: `${API}/312000106` },
  { name: "Spirecrown_universal.app.tar.gz.sig", apiUrl: `${API}/312000107` },
  { name: "Spirecrown_0.1.0_x64-setup.exe.sig", apiUrl: `${API}/312000108` },
  { name: "Spirecrown_0.1.0_amd64.AppImage.sig", apiUrl: `${API}/312000109` },
  { name: "Spirecrown_0.1.0_amd64.deb.sig", apiUrl: `${API}/312000110` },
  { name: "Spirecrown-0.1.0-1.x86_64.rpm.sig", apiUrl: `${API}/312000111` },
  { name: "latest.json", apiUrl: `${API}/312000112` },
  { name: "THIRD-PARTY-NOTICES.txt", apiUrl: `${API}/312000113` },
];

const MAC = { signature: "c2lnbmF0dXJlIG9uZQ==", url: `${API}/312000106` };
const WINDOWS = { signature: "c2lnbmF0dXJlIHR3bw==", url: `${API}/312000102` };
const APPIMAGE = { signature: "c2lnbmF0dXJlIHRocmVl", url: `${API}/312000103` };

/**
 * The updater's latest.json as tauri-action v1 writes it for the release: each file's address is
 * its asset's on GitHub's API, ending in the asset's id, and each system has an entry for its
 * installer as well as the plain one.
 */
export const LATEST = {
  version: "0.1.0",
  notes: "The first release.",
  pub_date: "2026-12-20T12:00:00.000Z",
  platforms: {
    "darwin-universal": { ...MAC },
    "darwin-universal-app": { ...MAC },
    "darwin-aarch64": { ...MAC },
    "darwin-aarch64-app": { ...MAC },
    "darwin-x86_64": { ...MAC },
    "darwin-x86_64-app": { ...MAC },
    "windows-x86_64": { ...WINDOWS },
    "windows-x86_64-nsis": { ...WINDOWS },
    "linux-x86_64": { ...APPIMAGE },
    "linux-x86_64-appimage": { ...APPIMAGE },
    "linux-x86_64-deb": { signature: "c2lnbmF0dXJlIGZvdXI=", url: `${API}/312000104` },
    "linux-x86_64-rpm": { signature: "c2lnbmF0dXJlIGZpdmU=", url: `${API}/312000105` },
  },
};
