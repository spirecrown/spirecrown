import { inApp } from "./site";
import { copyrightYear } from "./year";

/**
 * In the desktop app, goes from the home page to the board: the home page has no way into the
 * game, so in the app it would be a dead end.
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
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", writeYear);
} else {
  writeYear();
}
