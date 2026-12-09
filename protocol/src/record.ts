import { apply, createGame } from "@spirecrown/engine";
import type { Applied, GameState, Roll } from "@spirecrown/engine";
import type { Played, Setup } from "./messages";

/**
 * A roll that returns these draws in order, and throws if the command asks for more; `left`
 * says how many it has not returned.
 */
export function recordedRoll(rolls: number[]): Roll & { left(): number } {
  let next = 0;
  const roll = () => {
    const drawn = rolls[next++];
    if (drawn === undefined) throw new Error("The record has no more draws for this command.");
    return drawn;
  };
  return Object.assign(roll, { left: () => rolls.length - next });
}

/**
 * Applies one entry of a record with its draws. It throws if the entry has draws its command did
 * not use, since a server could otherwise slip in unused draws to skip a roll it did not like,
 * and the dice check would still pass.
 */
export function applyPlayed(state: GameState, entry: Played): Applied {
  const roll = recordedRoll(entry.rolls);
  const applied = apply(state, entry.command, roll);
  if (roll.left() > 0) throw new Error("A command in the record has draws it did not use.");
  return applied;
}

/** Plays the record from the setup; `step` sees each command's before-state and result. */
export function replay(
  setup: Setup,
  record: Played[],
  step?: (before: GameState, entry: Played, applied: Applied) => void,
): GameState {
  let state = createGame(setup);
  for (const entry of record) {
    const applied = applyPlayed(state, entry);
    step?.(state, entry, applied);
    state = applied.state;
  }
  return state;
}
