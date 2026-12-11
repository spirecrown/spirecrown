import { turnTimeLimit } from "@spirecrown/engine";
import type { GameState } from "@spirecrown/engine";
import type { TurnTime } from "./messages";

/** Long turns are this many times the rules' limit (a guess). */
const LONG_TURNS = 3;

/** The seconds a turn may take: rules 3.14 to 3.16, times three on Long turns. */
export function turnLimit(state: GameState, turnTime: TurnTime): number {
  return turnTimeLimit(state) * (turnTime === "long" ? LONG_TURNS : 1);
}
