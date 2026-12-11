import { loadDownloads, platformOf, showDownload } from "./download";
import { inApp } from "./site";
import { copyrightYear } from "./year";

/**
 * In the desktop app, goes from the home page to the board: the home page is where the site
 * introduces the game, so in the app it would stand between the player and the board.
 */
export function enterApp(
  where: Pick<Location, "protocol" | "hostname">,
  replace: (url: string) => void,
): void {
  if (inApp(where)) replace("/play.html");
}

function writeYear(): void {
  for (const element of document.querySelectorAll("[data-year]")) {
    element.textContent = copyrightYear(new Date());
  }
}

enterApp(location, (url) => location.replace(url));
// In the app the home page is never shown, so it asks for no downloads.
if (!inApp(location)) {
  void loadDownloads().then(
    (downloads) => downloads && showDownload(document, platformOf(navigator), downloads),
  );
}
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", writeYear);
} else {
  writeYear();
}
