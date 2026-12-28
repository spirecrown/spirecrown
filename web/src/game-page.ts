// A game's page, /g/<id>: the finished game the archive holds, shown by game-view.ts with its
// players linked to their profiles; or Game not found; or the problem that kept it from loading,
// with a way to try again. The rules load only once there is a game to show.
import { isGameId } from "@spirecrown/protocol/ids";
import type { ArchivedGame } from "@spirecrown/protocol";
import { api } from "./api";
import { find } from "./dom";
import { loadedPage } from "./loaded-page";
import { onSettings } from "./settings";
import type { DeviceSettings } from "./settings";

const PATH = /^\/g\/([^/]+)$/;

/**
 * Loads the game the address names and shows it on `win`'s document, Game not found, or why it
 * couldn't load, its board drawn in the look `settings` hold.
 */
export async function showGame(
  win: Window,
  address: Pick<Location, "pathname">,
  settings: DeviceSettings,
): Promise<void> {
  const doc = win.document;
  const article = find<HTMLElement>(doc, ".game");
  const missing = find<HTMLElement>(doc, ".game-missing");
  const { reveal, fail } = loadedPage(doc, {
    shown: article,
    missing,
    failed: find<HTMLElement>(doc, ".game-failed"),
  });
  let redraw = () => {};
  onSettings(win, () => redraw());

  async function present(game: ArchivedGame): Promise<void> {
    const { showArchived } = await import("./game-view");
    const shown = showArchived(doc, article, game, () => settings.get().look);
    redraw = shown.redraw;
    reveal(article, shown.title);
  }

  async function load(id: string): Promise<void> {
    const answer = await api<ArchivedGame>(`/api/games/${id}`, { method: "GET" });
    if (answer.ok) return present(answer.data);
    if (answer.problem === "no-game") return reveal(missing, "Game not found");
    fail(answer.problem, () => load(id));
  }

  const id = PATH.exec(address.pathname)?.[1];
  if (!id || !isGameId(id)) return reveal(missing, "Game not found");
  await load(id);
}
