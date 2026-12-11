// The script play.html and team.html load. The page's own module waits for the rules'
// WebAssembly before any of it runs, so the line saying the game is loading lives here, outside
// that module, and so does the alert that replaces it if the page can't start: when the rules
// can't load, or the page's own module throws as it runs. The footer's year is written first, so
// it is right even when the game can't start.
import { failureAlert } from "./dom";
import { deviceSettings } from "./settings";
import { wireSettings } from "./settings-dialog";
import { writeYears } from "./year";

writeYears(document);

const PAGES: Record<string, () => Promise<unknown>> = {
  play: () => import("./play"),
  team: () => import("./team"),
};

/** True whether the WebAssembly didn't arrive or the page has a bug. */
const FAILED =
  "The game couldn't start. Reload to try again; if it keeps happening, check your connection.";

const line = document.querySelector('[role="status"]');
const page = document.querySelector<HTMLElement>("[data-page]")?.dataset["page"] ?? "";
const load = PAGES[page] ?? (() => Promise.reject(new Error(`No page is named "${page}".`)));

// Settings is built here, not by the page's module, so that it works while the rules load and
// even when they can't.
wireSettings(document, deviceSettings());

if (line) line.textContent = "Loading the game…";
try {
  await load();
  line?.remove();
} catch (error) {
  line?.replaceWith(failureAlert(document, FAILED, "Reload", () => location.reload()));
  console.error(error);
}
