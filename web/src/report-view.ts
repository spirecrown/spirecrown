// Reporting an opponent after an online game: the result dialog's Report button and the report
// dialog it opens (report-dialog.ts). The report proves the player sat in the game with the seat
// token this page drew. The apps can't sign in yet (see account-link.ts), so they have no Report
// button.
import { otherSide } from "@spirecrown/engine";
import { REPORT_REASONS } from "@spirecrown/protocol/moderation-views";
import { find, html, setText } from "./dom";
import type { OnlineGame } from "./online";
import { openReport, refusalText, reportDialog } from "./report-dialog";
import { inApp } from "./site";
import type { SiteStore } from "./storage";

/**
 * Fills the result dialog's `.result-report` with a Report button for a player, not a spectator,
 * after a game whose opponent's seat has a name, outside the apps. `update` draws it for the game
 * as it is now, and closes the report dialog once a rematch has replaced the game it was opened
 * on; `leave` takes it away.
 */
export function createReport(
  doc: Document,
  game: OnlineGame,
  storage: SiteStore,
  dialog: HTMLDialogElement,
  app = inApp(),
): { update(): void; leave(): void } {
  const slot = find<HTMLElement>(dialog, ".result-report");
  const said = find(dialog, ".result-said");
  const button = html(doc, "button", { type: "button" });
  slot.replaceChildren(button);
  const view = reportDialog(doc, REPORT_REASONS);
  doc.body.append(view.dialog);
  /** The opponent's name when the button was last drawn. */
  let name = "";
  const sent = openReport(storage, view, button, said, () => ({
    heading: `Report ${name}`,
    intro: `Moderators read every report. ${name} won't learn who sent it.`,
    comeBackTo: "this game",
    body: (reason, note) => ({ room: game.room, token: game.seatToken, reason, note }),
    refusal: (problem) => refusalText(problem, name),
  }));

  function update(): void {
    const { side } = game;
    const opponent = side && game.names[otherSide(side)];
    const ended = (game.match?.state.result ?? null) !== null;
    if (!ended) view.dialog.close();
    slot.hidden = !(!app && dialog.open && ended && game.role !== "watcher" && opponent);
    if (opponent) name = opponent;
    if (!sent()) setText(button, `Report ${name}`);
  }

  function leave(): void {
    slot.hidden = true;
    slot.replaceChildren();
    view.dialog.remove();
  }

  return { update, leave };
}
