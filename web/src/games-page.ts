// My games, the page at /games: the games kept in this browser, newest first, and the replay
// of one, with its file and its link. The fragment names the view: none for the list, `#g=<id>`
// for a kept game, and `#r=…` for the game a link carries, which is kept only when asked.
import type { GameRecord } from "@spirecrown/protocol";
import { count } from "@spirecrown/protocol/words";
import { announce, copyField, finder, html, setText } from "./dom";
import { describeGame, importedGame } from "./game-store";
import type { KeptGame, Shelf } from "./game-store";
import { resultHeading } from "./names";
import type { createReplay } from "./replay-view";
import { onSettings } from "./settings";
import type { DeviceSettings } from "./settings";
import { siteOrigin } from "./site";

const LIST_TITLE = "My Spirecrown games";
const REPLAY_TITLE = "Replay of a Spirecrown game";
const KEPT_HERE =
  "Games are kept in this browser, on this device. Clearing this site's data deletes them, so download a game's file to keep it for good.";
const NO_STORAGE =
  "This browser isn't keeping data for this site, so no games are saved here. A game file or a replay link still opens.";
const NOT_KEPT = "That game isn't in My games on this device.";
const BROKEN_LINK = "This replay link is broken or incomplete. Ask for it again.";
const TOO_LARGE = "That file is too large to be a Spirecrown game record.";
const UNREADABLE = "That file couldn't be read.";
const DID_NOT_WORK = "That didn't work. Reload the page and try again.";

// The rules' code, which the list doesn't need, loads when a game, a link, or a file is opened.
const records = () => import("./record-file");
const replays = () => import("./replay-view");

/** "North wins", or "A draw". */
function headingOf(game: GameRecord): string {
  return game.final.result ? resultHeading(game.final.result) : "";
}

/** "84 turns.", or "1 turn." */
function turnsText(game: GameRecord): string {
  return `${count(game.final.turn, "turn")}.`;
}

/** "10 December 2026 at 14:05", in the browser's language. */
function when(endedAt: number): string {
  const format = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "short" });
  return format.format(endedAt);
}

/** The game shown: whether it is kept, its replay, and the address its file is downloaded from. */
interface Shown {
  game: KeptGame;
  kept: boolean;
  replay: ReturnType<typeof createReplay>;
  file: string | null;
}

/**
 * Runs My games on `win`'s document, with the games on `shelf`, which rejects when the browser
 * keeps no data for the site, and the board drawn in the look `settings` hold.
 */
export function createGamesPage(win: Window, shelf: Promise<Shelf>, settings: DeviceSettings) {
  const doc = win.document;
  const mount = finder(doc);
  const title = mount<HTMLElement>("main h1");
  const list = mount<HTMLElement>("#games-list");
  const keptHere = mount("#kept-here");
  const fileField = mount<HTMLInputElement>("#game-file");
  const listAlert = mount("#list-alert");
  const listStatus = mount("#list-status");
  const games = mount<HTMLOListElement>("#games");
  const noGames = mount<HTMLElement>("#no-games");
  const replaySection = mount<HTMLElement>("#replay");
  const heading = mount<HTMLElement>("#replay-heading");
  const about = mount("#replay-about");
  const viewer = mount("#replay-view");
  const shareFile = mount<HTMLElement>("#share-file");
  const download = mount<HTMLAnchorElement>("#download");
  const shareLink = mount<HTMLElement>("#share-link");
  const linkField = mount<HTMLInputElement>("#replay-link");
  const keepButton = mount<HTMLButtonElement>("#keep");
  const deleteButton = mount<HTMLButtonElement>("#delete");
  const shareStatus = mount("#share-status");
  const dialog = mount<HTMLDialogElement>("#delete-dialog");

  /** Whether this browser keeps games: whether the shelf opened. */
  const storing = shelf.then(
    () => true,
    () => false,
  );
  /** Counts the views asked for, so that one still loading gives way to a later one. */
  let views = 0;
  let shown: Shown | null = null;

  /** Puts words in a live region, or empties it. */
  function say(region: Element, words: string): void {
    if (words) announce(region, words);
    else setText(region, "");
  }

  function leave(): void {
    shown?.replay.stop();
    if (shown?.file) URL.revokeObjectURL(shown.file);
    shown = null;
    viewer.replaceChildren();
  }

  function item(game: KeptGame): HTMLLIElement {
    return html(
      doc,
      "li",
      {},
      html(doc, "a", { href: `#g=${game.id}` }, `${headingOf(game)}, ${when(game.endedAt)}`),
      html(doc, "p", {}, `${describeGame(game)} ${turnsText(game)}`),
    );
  }

  /** The list, with an alert or a status line if given, and the focus on the page's heading. */
  async function showList(alert = "", status = ""): Promise<void> {
    const view = ++views;
    leave();
    doc.title = LIST_TITLE;
    replaySection.hidden = true;
    list.hidden = false;
    say(listAlert, alert);
    say(listStatus, status);
    title.focus();
    const all = await shelf.then((kept) => kept.all()).catch(() => null);
    if (view !== views) return;
    keptHere.textContent = all ? KEPT_HERE : NO_STORAGE;
    games.replaceChildren(...(all ?? []).map(item));
    noGames.hidden = all?.length !== 0;
  }

  /** The file and the link of the game, if it has a file. */
  async function share(view: number, current: Shown): Promise<void> {
    const { text } = current.game;
    shareFile.hidden = text === null;
    shareLink.hidden = text === null;
    linkField.value = "";
    if (text === null) return;
    const { recordFileName, recordLink } = await records();
    if (view !== views) return;
    current.file = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    download.href = current.file;
    download.download = recordFileName(current.game.endedAt);
    // A link from the apps goes through the site, which a friend without the app can open.
    const link = await recordLink(text, siteOrigin(win.location));
    if (view === views) linkField.value = link;
  }

  /** The replay of a game, kept or from a link, with the focus on its heading. */
  async function showGame(game: KeptGame, kept: boolean): Promise<void> {
    const view = ++views;
    const { createReplay } = await replays();
    if (view !== views) return;
    leave();
    doc.title = REPLAY_TITLE;
    list.hidden = true;
    replaySection.hidden = false;
    heading.textContent = headingOf(game);
    about.textContent = kept
      ? `${describeGame(game)} ${when(game.endedAt)}.`
      : `Opened from a link. ${turnsText(game)}`;
    const look = () => settings.get().look;
    const replay = createReplay(doc, game, { seat: game.side ?? "north", look });
    viewer.replaceChildren(replay.element);
    shown = { game, kept, replay, file: null };
    say(shareStatus, "");
    deleteButton.hidden = !kept;
    keepButton.hidden = true;
    void storing.then((can) => {
      if (view === views) keepButton.hidden = kept || !can;
    });
    void share(view, shown);
    heading.focus();
  }

  /** Shows the view the fragment names. */
  async function render(): Promise<void> {
    const view = ++views;
    const { hash } = win.location;
    if (hash.startsWith("#g=")) {
      const game = await shelf.then((kept) => kept.get(hash.slice(3))).catch(() => null);
      if (view !== views) return;
      if (game) void showGame(game, true);
      else void showList(NOT_KEPT);
    } else if (hash.startsWith("#r=")) {
      const { linkedRecord, readRecord } = await records();
      const text = await linkedRecord(hash);
      if (view !== views) return;
      if (text === null) {
        void showList(BROKEN_LINK);
        return;
      }
      const read = readRecord(text);
      if ("problem" in read) void showList(read.problem);
      else void showGame(importedGame(read, text, Date.now()), false);
    } else {
      void showList();
    }
  }

  /**
   * Opens a file: kept as imported, or where the browser keeps nothing, shown as a link's game.
   * Gives the problem in the player's words, or null once the game's view is on its way.
   */
  async function open(file: File): Promise<string | null> {
    const { MAX_RECORD_BYTES, readRecord, recordHash } = await records();
    // Checked before reading, so that a large file is never read.
    if (file.size > MAX_RECORD_BYTES) return TOO_LARGE;
    let text: string;
    try {
      text = await file.text();
    } catch {
      return UNREADABLE;
    }
    const read = readRecord(text);
    if ("problem" in read) return read.problem;
    if (!(await storing)) {
      win.location.assign(await recordHash(text));
      return null;
    }
    const game = importedGame(read, text, Date.now());
    try {
      await (await shelf).put(game);
    } catch {
      return DID_NOT_WORK;
    }
    win.location.assign(`#g=${game.id}`);
    return null;
  }

  fileField.addEventListener("change", async () => {
    const file = fileField.files?.[0];
    if (!file) return;
    const problem = await open(file);
    // Emptied, so that choosing the same file again opens it again.
    fileField.value = "";
    if (problem) say(listAlert, problem);
  });

  mount("#copy-link").addEventListener("click", async () =>
    say(shareStatus, await copyField(linkField, "Link")),
  );

  keepButton.addEventListener("click", async () => {
    const current = shown;
    if (!current || current.kept) return;
    try {
      await (await shelf).put(current.game);
    } catch {
      return say(shareStatus, DID_NOT_WORK);
    }
    if (shown !== current) return;
    current.kept = true;
    win.history.replaceState(null, "", `#g=${current.game.id}`);
    about.textContent = `${describeGame(current.game)} ${turnsText(current.game)}`;
    deleteButton.hidden = false;
    // Delete takes the place of Keep, and the focus with it.
    keepButton.hidden = true;
    deleteButton.focus();
    say(shareStatus, "Kept in My games.");
  });

  deleteButton.addEventListener("click", () => {
    dialog.returnValue = "";
    dialog.showModal();
  });

  dialog.addEventListener("close", async () => {
    const current = shown;
    if (dialog.returnValue !== "delete" || !current) return;
    try {
      await (await shelf).remove(current.game.id);
    } catch {
      return say(shareStatus, DID_NOT_WORK);
    }
    // The game's address goes with it, so that Back doesn't lead to a game that is gone.
    win.history.replaceState(null, "", win.location.pathname);
    void showList("", "Game deleted.");
  });

  // A change in Settings shows at once.
  onSettings(win, () => shown?.replay.redraw());
  win.addEventListener("hashchange", () => void render());
  void render();
}
