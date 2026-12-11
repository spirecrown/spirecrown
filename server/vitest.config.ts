import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { DEPLOYED_VARS } from "./deployed-vars";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "room",
          environment: "node",
          include: ["tests/room.test.ts", "tests/downloads.test.ts"],
        },
      },
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.jsonc" },
            // The deployed values, whatever a developer's .dev.vars says.
            miniflare: { bindings: DEPLOYED_VARS },
          }),
        ],
        test: { name: "worker", include: ["tests/worker.test.ts"] },
      },
    ],
  },
});
