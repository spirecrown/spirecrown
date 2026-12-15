// The offer of the lessons on the play page. start.ts makes it as the page loads, before the rules
// arrive, so that it shows at once; the page's own module carries on once it is answered.
import { opensNewGame, readVisit } from "./address";
import { find } from "./dom";
import { loadLearning, markOffered } from "./learn-store";
import type { Store } from "./storage";

/**
 * Offers the lessons once, before a first game, to a device that has never been offered them nor
 * begun one, on a visit that opens the new-game dialog: one whose address's query `search` names
 * no room, game to watch, arenas, or lesson. Any answer, Escape included, records the offer.
 */
export function offerLessons(dialog: HTMLDialogElement, storage: Store, search: string): void {
  if (!opensNewGame(readVisit(search)) || loadLearning(storage).offered) return;
  markOffered(storage);
  find(dialog, ".skip").addEventListener("click", () => dialog.close(), { once: true });
  dialog.showModal();
  find<HTMLElement>(dialog, "a.primary").focus();
}

/**
 * Runs `carryOn`, what the visit would have done, once the offer is answered by Skip or Escape, or
 * at once when it isn't open: never made, or answered before the page's module loaded.
 */
export function afterOffer(dialog: HTMLDialogElement, carryOn: () => void): void {
  if (dialog.open) dialog.addEventListener("close", carryOn, { once: true });
  else carryOn();
}
