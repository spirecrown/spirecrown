// Counts the games played at this screen and the lessons for the game's own server, at
// `POST /api/counts`: each one's start, and its end or the player leaving it. Online games are
// counted by their room. `web/privacy.html` describes the counts.
import type { Level, Side } from "@spirecrown/engine";
import { endedCount, lessonEnded, lessonStarted, startedCount } from "@spirecrown/protocol";
import type { GameCount } from "@spirecrown/protocol";
import type { Run } from "./lesson";
import type { Match } from "./match";
import { postQuietly } from "./post";

/** A game or a lesson as it is counted: its start, its end or its leaving, and whether it is over. */
export interface Counted {
  started(): GameCount;
  ended(): GameCount;
  over(): boolean;
}

/** A game at this screen: against the computer at `level` when `computer` plays a side. */
export function localGame(match: Match, computer: Side | null, level: Level): Counted {
  const mode = computer ? "computer" : "screen";
  const counted = computer ? level : "";
  return {
    started: () => startedCount(mode, counted),
    ended: () => endedCount(mode, counted, match.state, match.timedOut, computer),
    over: () => match.state.result !== null,
  };
}

/** A lesson: its id, and at its end how many steps were met and whether it was finished. */
export function lessonPlay(run: Run): Counted {
  const { id } = run.lesson;
  return {
    started: () => lessonStarted(id),
    ended: () => lessonEnded(id, run.step, run.phase === "done"),
    over: () => run.phase === "done",
  };
}

/** Counts this page's games and lessons; the end of each is sent once, and leaving the page leaves it. */
export function countGames(
  target: Window,
  send: (count: GameCount) => void = (count) => postQuietly("/api/counts", count),
): { start(counted: Counted | null): void; update(): void } {
  let current: Counted | null = null;

  const end = () => {
    if (!current) return;
    send(current.ended());
    current = null;
  };

  target.addEventListener("pagehide", end);

  return {
    /**
     * A new game at this screen or a lesson, or null when the page leaves both. One it replaces
     * that isn't over yet is counted as left.
     */
    start(counted) {
      end();
      current = counted;
      if (counted) send(counted.started());
    },
    /** Sends the end once it is over. */
    update() {
      if (current?.over()) end();
    },
  };
}
