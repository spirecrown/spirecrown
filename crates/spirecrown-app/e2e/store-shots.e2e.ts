// The stores' screenshots, run only by `pnpm app:store-shots`: the board in a game against the
// computer, the new-game dialog, an online game's invite, and the team builder, saved for fastlane.
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { $, browser } from "@wdio/globals";
import { visit } from "./pages";

const platform = process.env.SPIRECROWN_PLATFORM ?? "ios";
const device = (process.env.SPIRECROWN_DEVICE ?? "phone").replaceAll(" ", "-");
// deliver reads screenshots/ios/<language>/; supply reads metadata/android/<language>/images/.
const FOLDER = fileURLToPath(
  new URL(
    platform === "ios"
      ? "../fastlane/screenshots/ios/en-US/"
      : "../fastlane/metadata/android/en-US/images/phoneScreenshots/",
    import.meta.url,
  ),
);

async function shoot(name: string): Promise<void> {
  mkdirSync(FOLDER, { recursive: true });
  // The page settles before the shot; the board's pieces are drawn after the rules load.
  await browser.pause(1_000);
  await browser.saveScreenshot(`${FOLDER}${device}-${name}.png`);
}

describe("the store screenshots", () => {
  it("shoots each screen", async () => {
    await visit("/play.html");
    await shoot("1-new-game");
    await $('input[name="opponent"][value="computer"]').click();
    await $('#setup button[type="submit"]').click();
    await shoot("2-board");
    await visit("/play.html");
    await $('input[name="opponent"][value="online"]').click();
    await $('#setup button[type="submit"]').click();
    await $("#invite").waitForDisplayed();
    await shoot("3-invite");
    await visit("/team.html");
    await shoot("4-teams");
  });
});
