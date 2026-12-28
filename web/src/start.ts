// The script play.html, team.html, units.html, games.html, game.html, profile.html,
// leaderboard.html, tournaments.html, and tournament.html load. The page's own module waits for
// the rules' WebAssembly before any of it runs, or on a game's page, a profile, or the leaderboard
// for the server's answer, so the line saying the page is loading lives here, outside that module,
// and so does the alert that replaces it if the page can't start: when the rules can't load, or the
// page's own module throws as it runs. The footer's year and the header's account link are written
// first, so they are right even when the page can't start.
// Errors are reported to the server from here on, and a page that can't start is reported too.
// The service worker that keeps the game offline is registered here, and the alert's Reload
// brings a new version if one waits. The play page's Larger board is wired here as well, so that
// the room kept for the board before it is drawn is already the size it is drawn at, and its
// offer of the lessons is made here, so that it shows at once.
import { showAccountLink, startSync } from "./account-link";
import { afterPainted, failureAlert, find } from "./dom";
import { offerLessons } from "./lesson-offer";
import { reloadLatest, startOffline } from "./offline";
import { reportErrors } from "./reports";
import { deviceSettings } from "./settings";
import { wireSettings } from "./settings-dialog";
import { siteStorage } from "./storage";
import { followViewport } from "./viewport";
import { writeYears } from "./year";
import { wireZoom } from "./zoom";

reportErrors(window);
startOffline(window);
writeYears(document);
showAccountLink(document);
startSync();
// The dialogs keep clear of the on-screen keyboard.
followViewport(window);

const settings = deviceSettings();
const zoom = document.querySelector<HTMLButtonElement>("#zoom-board");
const board = document.querySelector<HTMLElement>("#board");
if (zoom && board) wireZoom(zoom, board, settings);
const welcome = document.querySelector<HTMLDialogElement>("#welcome");
if (welcome) offerLessons(welcome, siteStorage(), location.search);

interface Page {
  load: () => Promise<unknown>;
  loading: string;
  /** True whether the WebAssembly didn't arrive or the page has a bug. */
  failed: string;
}

const GAME = {
  loading: "Loading the game…",
  failed:
    "The game couldn't start. Reload to try again; if it keeps happening, check your connection.",
};

const PAGES: Record<string, Page> = {
  play: { load: () => import("./play"), ...GAME },
  team: { load: () => import("./team"), ...GAME },
  game: {
    load: () => import("./game"),
    loading: "Loading the game…",
    failed:
      "The game couldn't load. Reload to try again; if it keeps happening, check your connection.",
  },
  games: {
    load: () => import("./games"),
    loading: "Loading your games…",
    failed:
      "Your games couldn't load. Reload to try again; if it keeps happening, check your connection.",
  },
  leaderboard: {
    load: () => import("./leaderboard"),
    loading: "Loading the leaderboard…",
    failed:
      "The leaderboard couldn't load. Reload to try again; if it keeps happening, check your connection.",
  },
  profile: {
    load: () => import("./profile"),
    loading: "Loading the profile…",
    failed:
      "The profile couldn't load. Reload to try again; if it keeps happening, check your connection.",
  },
  tournaments: {
    load: () => import("./tournaments"),
    loading: "Loading the tournaments…",
    failed:
      "The tournaments couldn't load. Reload to try again; if it keeps happening, check your connection.",
  },
  tournament: {
    load: () => import("./tournament"),
    loading: "Loading the tournament…",
    failed:
      "The tournament couldn't load. Reload to try again; if it keeps happening, check your connection.",
  },
  units: {
    load: () => import("./units"),
    loading: "Loading the units…",
    failed:
      "The units couldn't load. Reload to try again; if it keeps happening, check your connection.",
  },
};

const line = document.querySelector('[role="status"]');
const name = document.querySelector<HTMLElement>("[data-page]")?.dataset["page"] ?? "";
const page = PAGES[name] ?? {
  load: () => Promise.reject(new Error(`No page is named "${name}".`)),
  ...GAME,
};

// Settings is built here, not by the page's module, so that it works while the rules load and
// even when they can't.
wireSettings(document, settings);

if (line) line.textContent = page.loading;
// When the lessons are offered, the page's module is asked for once the browser says the offer is
// on screen, so that the rules' download begins after it. Every other page asks at once, since its
// buttons wait on the module.
try {
  if (welcome?.open) await afterPainted(find(welcome, "#welcome-note"));
  await page.load();
  line?.remove();
} catch (error) {
  line?.replaceWith(failureAlert(document, page.failed, "Reload", () => void reloadLatest()));
  reportError(error);
}
