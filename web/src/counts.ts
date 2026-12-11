// Counts the games played at this screen for the game's own server, at `POST /api/counts`: each
// one's start, and its end or the player leaving it. Online games are counted by their room.
// `web/privacy.html` describes the counts.
import type { Level, Side } from "@spirecrown/engine";
import { endedCount, startedCount } from "@spirecrown/protocol";
import type { GameCount } from "@spirecrown/protocol";
import type { Match } from "./match";
import { postQuietly } from "./post";

/** A game at this screen: the computer's side and level when it plays one. */
export interface LocalGame {
  match: Match;
  computer: Side | null;
  level: Level;
}

/** Counts this page's games at the screen; the end of each is sent once, and leaving the page leaves the game. */
export function countGames(
  target: Window,
  send: (count: GameCount) => void = (count) => postQuietly("/api/counts", count),
): { start(game: LocalGame | null): void; update(): void } {
  let counted: LocalGame | null = null;
  const mode = ({ computer }: LocalGame) => (computer ? "computer" : "screen");
  const level = ({ computer, level }: LocalGame) => (computer ? level : "");

  const end = () => {
    if (!counted) return;
    const { match, computer } = counted;
    send(endedCount(mode(counted), level(counted), match.state, match.timedOut, computer));
    counted = null;
  };

  target.addEventListener("pagehide", end);

  return {
    /**
     * A new game at this screen, or null when the page leaves local play. A game it replaces
     * that has no result yet is counted as left.
     */
    start(game) {
      end();
      counted = game;
      if (game) send(startedCount(mode(game), level(game)));
    },
    /** Sends the game's end once it has a result. */
    update() {
      if (counted?.match.state.result) end();
    },
  };
}
