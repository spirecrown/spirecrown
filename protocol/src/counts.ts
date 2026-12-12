// What the server counts of each game and lesson: its start, and its end or the player leaving it.
// `web/privacy.html` says what a count holds; change the two together.
import type { GameState, Level, Result, Side } from "@spirecrown/engine";

export type GameMode = "computer" | "screen" | "online" | "lesson";

/** The computer's levels, easiest first. */
export const LEVELS = ["beginner", "easy", "normal", "hard"] as const satisfies readonly Level[];

/** The lessons, in order. The page's lessons are typed by these, and the Worker counts no others. */
export const LESSON_IDS = [
  "moving",
  "attacking",
  "blocking",
  "recovery",
  "opening",
  "focus",
  "poison",
  "specials",
  "ending",
  "first-game",
] as const;
export type LessonId = (typeof LESSON_IDS)[number];

/** Far above any lesson's steps. */
const MAX_STEPS = 20;

/** How a game ended, then how a lesson did: `left` for either left unfinished. */
export const ENDINGS = [
  "units",
  "surrender",
  "timeout",
  "draw-units",
  "draw-passes",
  "draw-no-contact",
  "left",
  "finished",
] as const;
export type Ending = (typeof ENDINGS)[number];

export interface GameCount {
  /** When the game or lesson began, or when it ended or was left. */
  event: "game-started" | "game-ended" | "lesson-started" | "lesson-ended";
  /** Against the computer, at one screen, online, or a lesson. */
  mode: GameMode;
  /** The computer's level, a lesson's id, and "" when the computer plays no side. */
  level: Level | LessonId | "";
  /** How the game or lesson ended, `left` when it was left unfinished, and "" at the start. */
  ending: Ending | "";
  /** Who won a game against the computer, and "" for any other game or ending. */
  winner: "player" | "computer" | "";
  /** The game's turn at the end, a lesson's steps done, and 0 at the start. */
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

export function lessonStarted(id: LessonId): GameCount {
  return { event: "lesson-started", mode: "lesson", level: id, ending: "", winner: "", turns: 0 };
}

/** A lesson's end: finished, or left with `met` steps done. */
export function lessonEnded(id: LessonId, met: number, finished: boolean): GameCount {
  const ending = finished ? "finished" : "left";
  return { event: "lesson-ended", mode: "lesson", level: id, ending, winner: "", turns: met };
}

function isLessonId(level: string): level is LessonId {
  return (LESSON_IDS as readonly string[]).includes(level);
}

/**
 * Whether a lesson's count agrees: a lesson's id and no winner, no ending and no steps at the
 * start, and at the end from 0 to MAX_STEPS steps, `finished` with a step done or `left`.
 */
function lessonConsistent(count: GameCount): boolean {
  const { event, mode, level, ending, winner, turns } = count;
  if (mode !== "lesson" || !isLessonId(level) || winner !== "") return false;
  if (event === "lesson-started") return ending === "" && turns === 0;
  const steps = Number.isInteger(turns) && turns >= 0 && turns <= MAX_STEPS;
  if (event !== "lesson-ended" || !steps) return false;
  return ending === "left" || (ending === "finished" && turns >= 1);
}

/**
 * Whether a count's fields agree: a lesson's as `lessonConsistent` says; for a game, a level only
 * against the computer and never a lesson's, an ending and turns only at the end, and a winner
 * exactly when a game against the computer was won.
 */
export function consistent(count: GameCount): boolean {
  const { event, mode, level, ending, winner, turns } = count;
  if (mode === "lesson" || event.startsWith("lesson-")) return lessonConsistent(count);
  if (isLessonId(level) || ending === "finished") return false;
  if ((mode === "computer") !== (level !== "")) return false;
  if (event === "game-started") return ending === "" && winner === "" && turns === 0;
  const won = mode === "computer" && ending !== "" && WINS.includes(ending);
  return ending !== "" && turns >= 1 && (winner !== "") === won;
}
