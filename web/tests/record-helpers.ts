// Helpers for the tests of kept games and their records: whole games to record, the example game of
// docs/record-format.md, and a game as the store keeps it.
import { chooseCommand, RULES_VERSION } from "@spirecrown/engine";
import type { Tile } from "@spirecrown/engine";
import type { GameRecord } from "@spirecrown/protocol";
import { lcg } from "../../protocol/tests/helpers";
import type { KeptGame } from "../src/game-store";
import type { Match } from "../src/match";
import { parseTile } from "../src/notation";
import { writeRecord } from "../src/record-file";
import { DEFAULT_TEAM, newMatch, setupOf } from "./helpers";

/** When the tests' games ended: 2026-12-10 at 12:00 UTC. */
export const ENDED = Date.UTC(2026, 11, 10, 12, 0);

/** The example of docs/record-format.md: the file of `exampleGame`, ended at `ENDED`. */
export const EXAMPLE_TEXT = `[Game "Spirecrown"]
[Rules "1"]
[Date "2026-12-10"]
[North "cleric f1, dark-magic-witch c2, pyromancer d2, pyromancer h2, enchantress i2, assassin b3, knight e3, knight f3, knight g3, scout j3"]
[South "cleric f11, dark-magic-witch i10, pyromancer h10, pyromancer d10, enchantress c10, assassin j9, knight g9, knight f9, knight e9, scout b9"]
[First "South"]
[Result "South wins"]

1. f9-f6 pass
2. f3-f5 f5xf6/90 surrender-north
`;

/** The tile with this name on the board, such as "f9". */
export function tileAt(name: string): Tile {
  const tile = parseTile(name);
  if (!tile) throw new Error(`${name} is not a tile`);
  return tile;
}

/**
 * The example's game, played at one screen with the default teams and South to move first:
 * South's Vanguard walks from f9 to f6 and South ends its turn; North's walks from f3 to f5 and
 * attacks f6 with a draw of 90.4, which is no block; then North surrenders. Five commands in two
 * turns.
 */
export function exampleGame(): Match {
  const { match } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM, "south", () => 90.4);
  match.activate(tileAt("f9"));
  match.activate(tileAt("f6"));
  match.endTurn();
  match.activate(tileAt("f3"));
  match.activate(tileAt("f5"));
  match.setMode("attack");
  match.activate(tileAt("f6"));
  match.commit();
  match.surrender();
  return match;
}

const easyGames = new Map<number, Match>();

/**
 * A whole game of the default teams, both sides played by the computer at `easy`, on a match that
 * recorded it. The block draws and the seeds of the choices come from the tests' seeded
 * generator, so a seed always gives the same game: seeds 1, 2, and 3 give games of 267 to 435
 * commands that play to a result, each with several block draws.
 */
export function easyGame(seed: number): Match {
  const played = easyGames.get(seed);
  if (played) return played;
  const draws = lcg(seed);
  const seeds = lcg(seed + 1);
  const first = seed % 2 === 1 ? "north" : "south";
  const { match } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM, first, () => draws() * 100);
  while (!match.state.result) {
    const chosen = chooseCommand(match.state, {
      level: "easy",
      seed: Math.floor(seeds() * 2 ** 32),
    });
    if (!match.play(chosen)) throw new Error("the rules refused the computer's command");
  }
  easyGames.set(seed, match);
  return match;
}

/** The match's game as it can be replayed: its teams, its record, and the state it ended in. */
export function recordOf(match: Match): GameRecord {
  return { rules: RULES_VERSION, setup: setupOf(match), record: match.record, final: match.state };
}

/**
 * The match's game as the store keeps it, with its file, played at one screen and ended at `ENDED`
 * unless `how` says otherwise.
 */
export function keptAs(match: Match, how: Partial<KeptGame> = {}): KeptGame {
  const game = { ...recordOf(match), endedAt: how.endedAt ?? ENDED };
  return {
    ...game,
    id: "game-1",
    text: writeRecord(game),
    mode: "table",
    level: null,
    side: null,
    seed: null,
    commitment: null,
    ...how,
  };
}
