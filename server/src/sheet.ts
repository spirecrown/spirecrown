// A player's results in a tournament and the points each scored: lila's `ArenaSheet`.
import type { Outcome } from "@spirecrown/protocol/notices";
import { LONG_GAME_TURNS, PERFORMANCE_STEP, QUICK_DRAW_TURNS } from "./limits";

export type { Outcome };

/** One game on a player's sheet: how it ended for them, the points it scored, and its turns. */
export interface Scored {
  outcome: Outcome;
  points: number;
  turns: number;
}

/** On a streak: the last two games are wins, so every result counts double. */
export function onFire(sheet: Scored[]): boolean {
  return sheet.length >= 2 && sheet.slice(-2).every(({ outcome }) => outcome === "won");
}

/**
 * The next game on the sheet: a win 2, a draw 1, a loss 0, doubled on a streak. A draw before
 * QUICK_DRAW_TURNS scores nothing, and so does a draw shorter than LONG_GAME_TURNS when the games
 * since the last win already hold one.
 */
export function scoreGame(sheet: Scored[], outcome: Outcome, turns: number): Scored {
  const double = onFire(sheet) ? 2 : 1;
  const sinceWin = sheet.slice(sheet.map((game) => game.outcome).lastIndexOf("won") + 1);
  const drawStreak = sinceWin.some((game) => game.outcome === "drew") && turns < LONG_GAME_TURNS;
  const base =
    outcome === "won" ? 2 : outcome === "drew" && turns >= QUICK_DRAW_TURNS && !drawStreak ? 1 : 0;
  return { outcome, points: base * double, turns };
}

/**
 * A player's performance: the rounded average over their games of the opponent's rating, plus
 * PERFORMANCE_STEP for a win and minus it for a loss; null with no game.
 */
export function performance(games: { opponent: number; outcome: Outcome }[]): number | null {
  if (games.length === 0) return null;
  const step = { won: PERFORMANCE_STEP, drew: 0, lost: -PERFORMANCE_STEP };
  const total = games.reduce((sum, { opponent, outcome }) => sum + opponent + step[outcome], 0);
  return Math.round(total / games.length);
}
