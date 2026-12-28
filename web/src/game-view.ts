// A finished game on its page: its facts, what a rated game did to the ratings, its dice check, how
// long it is kept, and its replay.
// game-page.ts loads it once the archive has answered, so that Game not found needs none of the
// rules.
import { SIDES } from "@spirecrown/engine";
import { checkDice, gameDay, gameFacts, gameTitle, playerName } from "@spirecrown/protocol";
import type { ArchivedGame } from "@spirecrown/protocol";
import { changeSentences } from "@spirecrown/protocol/ratings";
import { find } from "./dom";
import { diceText } from "./panel";
import { createReplay } from "./replay-view";
import type { Look } from "./settings";

/** The words for how long the game stays. */
function keptText({ keptUntil }: ArchivedGame): string {
  return keptUntil === null
    ? "Kept while a player's account exists."
    : `Kept until ${gameDay(keptUntil)}.`;
}

/**
 * "Rated. keltz: 1500? to 1742?, up 242. mira: 1540? to 1300?, down 240.", leaving out a side with
 * no change, as for a player deleted since; empty for a game that changed no rating.
 */
function ratingsText({ ratings, players }: ArchivedGame): string {
  if (!ratings) return "";
  const changes = changeSentences(ratings, SIDES, (side) => playerName(players[side]));
  return ["Rated.", ...changes].join(" ");
}

/**
 * Fills `article` with the game, its board drawn in the look `look` gives, and gives the game's
 * title and the replay's `redraw`.
 */
export function showArchived(
  doc: Document,
  article: HTMLElement,
  game: ArchivedGame,
  look: () => Look,
): { title: string; redraw(): void } {
  const title = gameTitle(game);
  find(article, "h1").textContent = title;
  find(article, ".game-facts").textContent = gameFacts(game);
  const ratings = find<HTMLElement>(article, ".game-ratings");
  ratings.textContent = ratingsText(game);
  ratings.hidden = game.ratings === null;
  // The archive keeps the seed and the commitment the players were sent before the game, so the
  // page checks them as the result dialog did.
  const checked = checkDice(game.seed, game.commitment, game.record);
  find(article, ".game-dice").textContent = diceText(checked);
  find(article, ".game-kept").textContent = keptText(game);
  const replay = createReplay(doc, game, { look });
  find(article, ".game-replay").replaceChildren(replay.element);
  return { title, redraw: replay.redraw };
}
