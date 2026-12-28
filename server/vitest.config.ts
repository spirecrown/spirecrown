import { generateKeyPairSync } from "node:crypto";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { DEPLOYED_VARS } from "./wrangler-config";

/** An APNs key made for these tests only, so that a room has a service to notify through. */
const APNS_KEY = generateKeyPairSync("ec", { namedCurve: "P-256" })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();

// A VAPID key pair for the tests' Worker, made as each run begins, so that no key is written
// anywhere: the private JWK the secret VAPID_KEY holds.
const vapid = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
  "sign",
]);
const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", vapid.privateKey);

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
            "tests/web-push.test.ts",
            "tests/sheet.test.ts",
            "tests/matching.test.ts",
            "tests/pairing.test.ts",
            "tests/tournament.test.ts",
          ],
        },
      },
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.jsonc" },
            // The deployed values, whatever a developer's .dev.vars says, a test APNs key and VAPID
            // key, the migrations, which the tests apply to their D1, and an empty database that
            // tests/migrate.ts leaves alone, for the test of a migration that rebuilds a table.
            miniflare: {
              d1Databases: ["MIGRATION_DB"],
              bindings: {
                ...DEPLOYED_VARS,
                APNS_KEY,
                APNS_KEY_ID: "TESTKEY123",
                APPLE_TEAM_ID: "ABCDE12345",
                FCM_SERVICE_ACCOUNT: "",
                TEST_MIGRATIONS: await readD1Migrations("./migrations"),
                VAPID_KEY: JSON.stringify({ kty, crv, x, y, d }),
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
            "tests/subscriptions.test.ts",
            "tests/daily.test.ts",
            "tests/tournaments.test.ts",
          ],
          setupFiles: ["./tests/migrate.ts", "../protocol/tests/patience.ts"],
          testTimeout: 20_000,
        },
      },
    ],
  },
});
