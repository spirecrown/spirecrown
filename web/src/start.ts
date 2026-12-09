// The script play.html and team.html load. The page's own module waits for the rules'
// WebAssembly before any of it runs, so the line saying the game is loading lives here, outside
// that module, and so does the alert that replaces it if the page can't start: when the rules
// can't load, or the page's own module throws as it runs.
import { html } from "./dom";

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

if (line) line.textContent = "Loading the game…";
try {
  await load();
  line?.remove();
} catch (error) {
  const reload = html(document, "button", { type: "button" }, "Reload");
  reload.addEventListener("click", () => location.reload());
  const alert = html(
    document,
    "div",
    { class: "loading", role: "alert" },
    html(document, "p", {}, FAILED),
    reload,
  );
  line?.replaceWith(alert);
  console.error(error);
}
