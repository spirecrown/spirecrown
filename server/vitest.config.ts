import { generateKeyPairSync } from "node:crypto";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { DEPLOYED_VARS } from "./wrangler-config";

/** An APNs key made for these tests only, so that a room has a service to notify through. */
const APNS_KEY = generateKeyPairSync("ec", { namedCurve: "P-256" })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "logic",
          environment: "node",
          include: [
            "tests/room.test.ts",
            "tests/lobby.test.ts",
            "tests/downloads.test.ts",
            "tests/push.test.ts",
            "tests/app-links.test.ts",
            "tests/browser.test.ts",
            "tests/counts.test.ts",
            "tests/summary.test.ts",
            "tests/headers.test.ts",
            "tests/deploy.test.ts",
            "tests/smoke.test.ts",
            "tests/players.test.ts",
          ],
        },
      },
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.jsonc" },
            // The deployed values, whatever a developer's .dev.vars says, and a test APNs key.
            miniflare: {
              bindings: {
                ...DEPLOYED_VARS,
                APNS_KEY,
                APNS_KEY_ID: "TESTKEY123",
                APPLE_TEAM_ID: "ABCDE12345",
                FCM_SERVICE_ACCOUNT: "",
              },
            },
          }),
        ],
        test: { name: "worker", include: ["tests/worker.test.ts", "tests/lobby-object.test.ts"] },
      },
    ],
  },
});
