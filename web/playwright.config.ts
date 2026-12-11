import { defineConfig } from "@playwright/test";

// The browser tests, on the built site as `vite preview` serves it, in the installed Google Chrome,
// so no browser is downloaded. Run `pnpm build` first.
export default defineConfig({
  testDir: "e2e",
  retries: process.env["CI"] ? 1 : 0,
  use: { baseURL: "http://localhost:4173", channel: "chrome" },
  webServer: {
    command: "pnpm preview --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: false,
  },
});
