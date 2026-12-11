// What the server counts of each game: its start, and its end or the player leaving it.
// `web/privacy.html` says what a count holds; change the two together.
import type { GameState, Level, Result, Side } from "@spirecrown/engine";

export type GameMode = "computer" | "screen" | "online";

/** The computer's levels, easiest first. */
export const LEVELS = ["beginner", "easy", "normal", "hard"] as const satisfies readonly Level[];

export const ENDINGS = [
  "units",
  "surrender",
  "timeout",
  "draw-units",
  "draw-passes",
  "draw-no-contact",
  "left",
] as const;
export type Ending = (typeof ENDINGS)[number];

export interface GameCount {
  /** When the game began, or when it ended or was left. */
  event: "game-started" | "game-ended";
  /** Against the computer, at one screen, or online. */
  mode: GameMode;
  /** The computer's level, and "" when it plays no side. */
  level: Level | "";
  /** How the game ended, `left` when it was left unfinished, and "" at the start. */
  ending: Ending | "";
  /** Who won a game against the computer, and "" for any other game or ending. */
  winner: "player" | "computer" | "";
  /** The game's turn at the end, and 0 at the start. */
  turns: number;
}

/** Far above any game: rule 8.5 ends a game after 30 quiet turns. */
export const MAX_TURNS = 10_000;

const WINS: Ending[] = ["units", "surrender", "timeout"];

export function startedCount(mode: GameMode, level: Level | ""): GameCount {
  return { event: "game-started", mode, level, ending: "", winner: "", turns: 0 };
}

function endingOf(result: Result | null, byClock: boolean): Ending {
  if (!result) return "left";
  if (result.kind === "draw") return `draw-${result.by}`;
  if (result.by === "surrender" && byClock) return "timeout";
  return result.by;
}

/**
 * The count of a game's end: its result, or `left` while it has none. `byClock` is whether the
 * clock's timeout command ended it, and `computer` the computer's side, if it plays one.
 */
export function endedCount(
  mode: GameMode,
  level: Level | "",
  state: GameState,
  byClock: boolean,
  computer: Side | null,
): GameCount {
  const { result } = state;
  const won = computer !== null && result?.kind === "win";
  const winner = won ? (result.winner === computer ? "computer" : "player") : "";
  const ending = endingOf(result, byClock);
  return { event: "game-ended", mode, level, ending, winner, turns: state.turn };
}

/**
 * Whether a count's fields agree: a level only against the computer, an ending and turns only at
 * the end, and a winner exactly when a game against the computer was won.
 */
export function consistent(count: GameCount): boolean {
  const { event, mode, level, ending, winner, turns } = count;
  if ((mode === "computer") !== (level !== "")) return false;
  if (event === "game-started") return ending === "" && winner === "" && turns === 0;
  const won = mode === "computer" && ending !== "" && WINS.includes(ending);
  return ending !== "" && turns >= 1 && (winner !== "") === won;
}
