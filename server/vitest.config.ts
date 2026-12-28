import { generateKeyPairSync } from "node:crypto";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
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
            "tests/names.test.ts",
            "tests/privacy.test.ts",
            "tests/glicko.test.ts",
            "tests/schedule.test.ts",
          ],
        },
      },
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.jsonc" },
            // The deployed values, whatever a developer's .dev.vars says, a test APNs key, and the
            // migrations, which the tests apply to their D1.
            miniflare: {
              bindings: {
                ...DEPLOYED_VARS,
                APNS_KEY,
                APNS_KEY_ID: "TESTKEY123",
                APPLE_TEAM_ID: "ABCDE12345",
                FCM_SERVICE_ACCOUNT: "",
                TEST_MIGRATIONS: await readD1Migrations("./migrations"),
              },
            },
          }),
        ],
        test: {
          name: "worker",
          include: [
            "tests/worker.test.ts",
            "tests/lobby-object.test.ts",
            "tests/accounts.test.ts",
            "tests/moderation.test.ts",
            "tests/reports.test.ts",
            "tests/sync.test.ts",
            "tests/archive.test.ts",
            "tests/ratings.test.ts",
            "tests/profiles.test.ts",
            "tests/leaderboard.test.ts",
          ],
          setupFiles: ["./tests/migrate.ts", "../protocol/tests/patience.ts"],
          testTimeout: 20_000,
        },
      },
    ],
  },
});
