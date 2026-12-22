// Keeps the play page's finished games in My games. The page loads it when a game ends, so that
// playing loads none of the store's code.
import { RULES_VERSION } from "@spirecrown/engine";
import { keepOnce, keptRecord, openShelf } from "./game-store";
import type { How, KeptGame, Shelf } from "./game-store";
import type { Match } from "./match";
import { writeRecord } from "./record-file";

// Opened once, when the first game ends. A browser that keeps nothing for the site rejects it,
// which each finished game hears when it is kept, so the rejection is handled here too.
const opened = openShelf();
opened.catch(() => undefined);

/**
 * The match's game as it is kept, under these rules, played as `how` says. It throws for a game
 * that started from a given state, which has no teams to record.
 */
export function keptGame(match: Match, how: How, endedAt: number): KeptGame {
  const { setup, record, state: final } = match;
  if (!setup) throw new Error("A game that started from a given state can't be kept.");
  const game = { rules: RULES_VERSION, setup, record, final };
  let text: string | null;
  try {
    text = writeRecord({ ...game, endedAt });
  } catch {
    // An online game whose record this page couldn't follow has no file to give.
    text = null;
  }
  return keptRecord(game, text, how, endedAt);
}

/**
 * Keeps the match's game on `shelf`, this browser's unless given, played as `how` says, and gives
 * its id, or null if it couldn't be kept.
 */
export async function keepGame(
  match: Match,
  how: How,
  shelf: Promise<Shelf> = opened,
): Promise<string | null> {
  try {
    const game = keptGame(match, how, Date.now());
    await keepOnce(await shelf, game);
    return game.id;
  } catch {
    return null;
  }
}
