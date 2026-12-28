// The archive of finished online games: what the server answers for a game and for an account's
// history, and the words a game's page, its link preview, and the play page's log share.
import { otherSide, UNITS } from "@spirecrown/engine";
import type { GameState, Result, Side } from "@spirecrown/engine";
import type { TurnTime } from "./messages";
import type { RatingChange } from "./ratings";
import type { GameRecord } from "./record";
import { count, gameDay, playerName, SIDE_NAMES } from "./words";
import type { Player } from "./words";

/** The days a game with no signed-in player is kept after it ends: the roadmap's rule. */
export const GUEST_GAME_DAYS = 30;
/** The games an account's history lists at a time. A guess no player has complained of. */
export const HISTORY_PAGE = 20;
/** The picture of a game's final board, in pixels: Meta's recommended size for a link preview. */
export const PICTURE = { width: 1200, height: 630 };

/** A finished game as `GET /api/games/<id>` answers it: its record, and what the archive adds. */
export interface ArchivedGame extends GameRecord {
  id: string;
  endedAt: number;
  /** When a game with no signed-in player is deleted; null while an account in it exists. */
  keptUntil: number | null;
  turnTime: TurnTime;
  turns: number;
  players: Record<Side, Player>;
  seed: string;
  /** The seed's commitment, as the room sent it to both players before the first roll. */
  commitment: string;
  result: Result;
  /**
   * Each side's rating change: null for a game that changed no rating, and null for a side whose
   * account was deleted since.
   */
  ratings: Record<Side, RatingChange | null> | null;
  /** The tournament the game was part of; null for none, or one deleted since. */
  tournament: { id: string; name: string } | null;
}

/** One of an account's games, as its history lists it. */
export interface GameListing {
  id: string;
  endedAt: number;
  side: Side;
  opponent: Player;
  outcome: "won" | "lost" | "drew";
  turns: number;
  turnTime: TurnTime;
  /** The account's own change, for a game that changed it. */
  rating: RatingChange | null;
}

/** A page of an account's history; `next` is the cursor `<endedAt>-<id>` of the page after. */
export interface GameHistory {
  games: GameListing[];
  next: string | null;
}

type Draw = Extract<Result, { kind: "draw" }>["by"];

const DRAWS: Record<Draw, string> = {
  units: "The game is a draw: neither side has a unit left that can move and fight (rule 8.3).",
  passes: "The game is a draw: both players passed three turns in a row (rule 8.4).",
  "no-contact": "The game is a draw: 30 turns passed with no contact (rule 8.5).",
};

/** "North wins: South surrendered.", or the draw and its rule. */
export function describeResult(result: Result): string {
  if (result.kind === "draw") return DRAWS[result.by];
  const winner = SIDE_NAMES[result.winner];
  const loser = SIDE_NAMES[otherSide(result.winner)];
  return result.by === "surrender"
    ? `${winner} wins: ${loser} surrendered.`
    : `${winner} wins: every ${loser} unit that could move is destroyed or paralyzed.`;
}

const TURN_TIMES: Record<TurnTime, string> = {
  standard: "Standard",
  long: "Long",
  day: "One-day",
  "three-days": "Three-day",
};

/**
 * The parts of "keltz against Guest", North first: each player as `name` gives them, such as a
 * link to their profile, and the words between.
 */
export function gameTitleParts<T>(
  { players }: Pick<ArchivedGame, "players">,
  name: (player: Player) => T,
): [T, string, T] {
  return [name(players.north), " against ", name(players.south)];
}

/** "keltz against Guest", North first. */
export function gameTitle(game: Pick<ArchivedGame, "players">): string {
  return gameTitleParts(game, playerName).join("");
}

/**
 * "North wins: South surrendered. Played on 10 December 2026 over 42 turns, with Standard turns.",
 * and " Part of Weekly Arena." for a tournament's game.
 */
export function gameFacts(
  game: Pick<ArchivedGame, "result" | "endedAt" | "turns" | "turnTime"> &
    Partial<Pick<ArchivedGame, "tournament">>,
): string {
  const turns = count(game.turns, "turn", "turns");
  const part = game.tournament ? ` Part of ${game.tournament.name}.` : "";
  return `${describeResult(game.result)} Played on ${gameDay(game.endedAt)} over ${turns}, with ${TURN_TIMES[game.turnTime]} turns.${part}`;
}

/** The picture's description: the units each side has left, counting those with no hit points. */
export function pictureAlt(final: GameState): string {
  const left = (side: Side) => {
    const units = final.units.filter(
      (unit) => unit.side === side && (unit.hp > 0 || UNITS[unit.type].hp === 0),
    );
    return count(units.length, `${SIDE_NAMES[side]} unit`, `${SIDE_NAMES[side]} units`);
  };
  return `The board at the end of the game, with ${left("north")} and ${left("south")} left.`;
}
