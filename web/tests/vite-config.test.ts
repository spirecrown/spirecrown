import { afterEach, expect, it, vi } from "vitest";

// The plugin starts nothing as it loads, but loading it takes seconds, and only the server's
// options are tested here.
vi.mock("@cloudflare/vite-plugin", () => ({ cloudflare: () => [] }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function strictPort(): Promise<boolean | undefined> {
  const { default: config } = await import("../vite.config");
  return config({ command: "serve", mode: "development" }).server?.strictPort;
}

it("vite config: under tauri dev the dev server keeps port 5173 or fails; otherwise it moves on", async () => {
  vi.stubEnv("TAURI_ENV_PLATFORM", "darwin");
  expect(await strictPort()).toBe(true);
  vi.resetModules();
  vi.stubEnv("TAURI_ENV_PLATFORM", undefined);
  expect(await strictPort()).toBe(false);
});
