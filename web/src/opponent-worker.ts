import { chooseCommand, mulberry32 } from "@spirecrown/engine";
import type { GameState, Level } from "@spirecrown/engine";

/** What the page asks for: a choice for the state, at the level, with draws from the seed. */
export interface Request {
  state: GameState;
  level: Level;
  seed: number;
}

// The search runs here so that the page never freezes while the computer thinks.
addEventListener("message", (event: MessageEvent<Request>) => {
  const { state, level, seed } = event.data;
  postMessage(chooseCommand(state, { level, random: mulberry32(seed) }));
});
