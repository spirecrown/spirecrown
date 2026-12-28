import { turnTimeLimit } from "@spirecrown/engine";
import type { GameState } from "@spirecrown/engine";
import { isDaily } from "./daily";
import type { DailyTurnTime, TurnTime } from "./messages";

/** Long turns are this many times the rules' limit (a guess). */
const LONG_TURNS = 3;

const DAY_SECONDS = 24 * 60 * 60;

/** A daily turn's seconds, in place of rules 3.14 to 3.16. */
const DAILY_TURNS: Record<DailyTurnTime, number> = {
  day: DAY_SECONDS,
  "three-days": 3 * DAY_SECONDS,
};

/**
 * The seconds a turn may take: a daily game's day or three days, else rules 3.14 to 3.16, times
 * three on Long turns.
 */
export function turnLimit(state: GameState, turnTime: TurnTime): number {
  if (isDaily(turnTime)) return DAILY_TURNS[turnTime];
  return turnTimeLimit(state) * (turnTime === "long" ? LONG_TURNS : 1);
}
