import { defineConfig, devices } from "@playwright/test";
import { OFFERED } from "./e2e/setup.ts";

/**
 * The phones the touch tests run on, upright and on their side. Each keeps its size, scale, touch,
 * and mobile viewport but runs in Chrome like the rest, so the iPhones' Safari is checked in the
 * iOS Simulator and on a phone.
 */
const PHONES = ["iPhone 15", "iPhone 15 landscape", "Pixel 7", "Pixel 7 landscape"] as const;

// The browser tests, on the built site as `vite preview` serves it, in the installed Google Chrome,
// so no browser is downloaded. Run `pnpm build` first.
export default defineConfig({
  testDir: "e2e",
  // The CPU slowdown that makes this machine a phone, measured before any test loads the machine.
  globalSetup: "./e2e/global-setup.ts",
  retries: process.env["CI"] ? 1 : 0,
  use: {
    baseURL: "http://localhost:4173",
    // The server limits what one address may send in a minute. The pages have an address of their own,
    // so that what they send leaves the smoke test, which has none, its whole share.
    extraHTTPHeaders: { "cf-connecting-ip": "198.51.100.1" },
    channel: "chrome",
    // A device already offered the lessons, as most visits are, so that the play page opens on what
    // each test is about; lessons.spec.ts starts from a device never offered them.
    storageState: {
      cookies: [],
      origins: [{ origin: "http://localhost:4173", localStorage: [OFFERED] }],
    },
    // Service workers answer requests Playwright can't see; only offline.spec.ts lets them run.
    serviceWorkers: "block",
  },
  projects: [
    { name: "desktop", testIgnore: "touch.spec.ts" },
    ...PHONES.map((name) => ({
      name,
      testMatch: "touch.spec.ts",
      use: { ...devices[name], browserName: "chromium" as const, channel: "chrome" },
    })),
  ],
  webServer: {
    command: "pnpm preview --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: false,
  },
});
