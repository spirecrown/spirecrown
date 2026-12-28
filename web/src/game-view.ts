// A finished game on its page: its players linked to their profiles, its facts, what a rated game
// did to the ratings, its dice check, how long it is kept, and its replay.
// game-page.ts loads it once the archive has answered, so that Game not found needs none of the
// rules.
import { SIDES } from "@spirecrown/engine";
import {
  checkDice,
  gameDay,
  gameFacts,
  gameTitle,
  gameTitleParts,
  playerName,
} from "@spirecrown/protocol";
import type { ArchivedGame, Player } from "@spirecrown/protocol";
import { profilePath } from "@spirecrown/protocol/profiles";
import { changeSentences } from "@spirecrown/protocol/ratings";
import { find, html } from "./dom";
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

/** An account's name as a link to its profile; a guest or a deleted player as words. */
function playerLink(doc: Document, player: Player): Node | string {
  if (player.kind !== "account") return playerName(player);
  return html(doc, "a", { href: profilePath(player.name) }, player.name);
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
  // The title, each account's name a link to its profile.
  find(article, "h1").replaceChildren(...gameTitleParts(game, (player) => playerLink(doc, player)));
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
  return { title: gameTitle(game), redraw: replay.redraw };
}
