// The end-to-end tests on the phones: the debug app on the iOS simulator or the Android emulator,
// driven through Appium, which switches into the app's webview. SPIRECROWN_PLATFORM says which;
// `pnpm app:ios:e2e` and `pnpm app:android:e2e` build the app first. The run settings and the
// local game server are the desktop configuration's.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { APP_ID } from "@spirecrown/protocol/downloads";
import { startServer } from "./server";
import { config as desktop } from "./wdio.conf";

const platform = process.env.SPIRECROWN_PLATFORM;
if (platform !== "ios" && platform !== "android") {
  throw new Error("Set SPIRECROWN_PLATFORM to ios or android.");
}

const GEN = new URL("../gen/", import.meta.url);

/** The phone the iOS tests run on; SPIRECROWN_DEVICE names another simulator. */
const IPHONE = process.env.SPIRECROWN_DEVICE ?? "iPhone 18 Pro";

const CAPABILITIES: Record<typeof platform, WebdriverIO.Capabilities> = {
  ios: {
    platformName: "iOS",
    "appium:automationName": "XCUITest",
    "appium:deviceName": IPHONE,
    "appium:app": fileURLToPath(new URL("apple/build/arm64-sim/Spirecrown.app", GEN)),
    "appium:bundleId": APP_ID,
    "appium:autoWebview": true,
  },
  android: {
    platformName: "Android",
    "appium:automationName": "UiAutomator2",
    "appium:app": fileURLToPath(
      new URL("android/app/build/outputs/apk/universal/debug/app-universal-debug.apk", GEN),
    ),
    "appium:appPackage": APP_ID,
    "appium:appActivity": ".MainActivity",
    "appium:autoWebview": true,
    "appium:autoGrantPermissions": false,
  },
};

export const config: WebdriverIO.Config = {
  ...desktop,
  specs: ["./shared.e2e.ts", "./mobile.e2e.ts"],
  services: [["appium", { command: "appium" }]],
  capabilities: [CAPABILITIES[platform]],
  async onPrepare() {
    await startServer();
    // The emulator's 127.0.0.1 is its own; this sends its port 8787 to the computer's.
    if (platform === "android") execFileSync("adb", ["reverse", "tcp:8787", "tcp:8787"]);
  },
};
