import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: { name: "room", environment: "node", include: ["tests/room.test.ts"] },
      },
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.jsonc" },
            // The deployed values, whatever a developer's .dev.vars says.
            miniflare: { bindings: { ORIGINS: "https://spirecrown.com", TIME_SCALE: "1" } },
          }),
        ],
        test: { name: "worker", include: ["tests/worker.test.ts"] },
      },
    ],
  },
});
