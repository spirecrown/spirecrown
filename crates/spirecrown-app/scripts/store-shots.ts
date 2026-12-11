// Takes the stores' screenshots on each size the stores ask for, from the end-to-end build, which
// `pnpm app:ios:e2e` or `pnpm app:android:e2e` makes: `pnpm app:store-shots ios` or `android`.
// fastlane's listing lanes upload them (README, The phone apps).
import { fileURLToPath } from "node:url";
import { steps } from "../../../scripts/steps.ts";

/** The simulators or emulators for each store: Apple asks for the largest iPhone and iPad. */
export const DEVICES = {
  ios: ["iPhone 18 Pro Max", "iPad Pro 13-inch (M5)"],
  android: ["phone"],
} as const;

if (import.meta.main) {
  const platform = process.argv[2];
  if (platform !== "ios" && platform !== "android") {
    console.error("store-shots: name the store's system, ios or android.");
    process.exit(1);
  }
  const app = fileURLToPath(new URL("../", import.meta.url));
  const { say, run } = steps("store-shots");
  for (const device of DEVICES[platform]) {
    say(`shooting the screens on ${device}`);
    run(
      "pnpm",
      ["exec", "wdio", "run", "e2e/wdio.mobile.conf.ts", "--spec", "e2e/store-shots.e2e.ts"],
      {
        cwd: app,
        env: { ...process.env, SPIRECROWN_PLATFORM: platform, SPIRECROWN_DEVICE: device },
      },
    );
  }
  say(
    "the screenshots are in crates/spirecrown-app/fastlane/; check their sizes before the listing lane",
  );
}
