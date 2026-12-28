import { signedInName } from "./account-link";
import { openShelf } from "./game-store";
import { createGamesPage } from "./games-page";
import { deviceSettings } from "./settings";
import { siteStorage } from "./storage";

createGamesPage(window, openShelf(), deviceSettings());
const storage = siteStorage();
// Daily games are an account's, so a guest's page loads none of their code. The page's module
// waits for it, so a script that can't load is start.ts's to report, as the page's own is.
if (signedInName(storage) !== null) {
  const { createDailyList } = await import("./daily-list");
  createDailyList(document, { storage });
}
