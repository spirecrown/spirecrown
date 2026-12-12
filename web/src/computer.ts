import type { Command, GameState, Side } from "@spirecrown/engine";
import type { Match } from "./match";

const COULD_NOT_CHOOSE = "The computer could not choose a command, so it passes.";

/** The least time before each of the computer's commands, so that the player can follow them. */
export const PACE_MS = 700;

/**
 * Waits until the board is still and at least PACE_MS has passed, so the player can follow each
 * command even with animation off.
 */
export function pause(idle: () => Promise<void>): Promise<void> {
  const least = new Promise<void>((resolve) => setTimeout(resolve, PACE_MS));
  return Promise.all([idle(), least]).then(() => undefined);
}

/**
 * Plays the computer's turn one command at a time: each is chosen while `wait` runs, so a quick
 * choice still waits and a slow one is not made slower. A choice that fails, or that the rules
 * refuse, becomes a pass. It stops when the turn passes, when the game ends, when the game changes
 * under it, as when the player surrenders, and when `stale` says a new game has begun.
 */
export async function playTurn(
  match: Match,
  side: Side,
  choose: (state: GameState) => Promise<Command>,
  wait: () => Promise<void>,
  stale: () => boolean = () => false,
): Promise<void> {
  while (!match.state.result && match.state.toMove === side) {
    const state = match.state;
    const choice = Promise.resolve().then(() => choose(state));
    const command = await Promise.all([choice, wait()]).then(
      ([chosen]) => chosen,
      () => null,
    );
    if (stale() || match.state !== state) return;
    if (!command || !match.play(command)) match.play({ type: "pass" }, COULD_NOT_CHOOSE);
  }
}
