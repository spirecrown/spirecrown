// What a page is told of a rating, and the words for it. It imports no Zod and no engine code, so
// every page can load it (`@spirecrown/protocol/ratings`).
import type { Side } from "@spirecrown/engine";
import type { TurnTime } from "./messages";

/** A rating as the page sees it: the whole number, and whether it is still provisional. */
export interface RatingView {
  rating: number;
  provisional: boolean;
}

/** One account's rating before and after one rated game. */
export interface RatingChange {
  before: RatingView;
  after: RatingView;
}

/**
 * What a rated game did to the ratings: each side's change, null for an account deleted since the
 * game was rated; or why none changed.
 */
export type RatingOutcome =
  | { kind: "rated"; changes: Record<Side, RatingChange | null> }
  | { kind: "unrated"; why: "unmoved" | "deleted" };

/** A Glicko-2 rating: the rating, its deviation, and its volatility, on the rating scale. */
export interface Glicko {
  rating: number;
  deviation: number;
  volatility: number;
}

/** A signed-in player as the arenas show them. */
export interface RatedPlayer {
  name: string;
  rating: RatingView;
}

/** Whether a game with this turn time can be rated: only Standard turns can. */
export function isRatable(turnTime: TurnTime): boolean {
  return turnTime === "standard";
}

/** "1612", or "1500?" while provisional. */
export function ratingText({ rating, provisional }: RatingView): string {
  return `${rating}${provisional ? "?" : ""}`;
}

/** "keltz, 1612", a player with their rating. */
export function playerText({ name, rating }: RatedPlayer): string {
  return `${name}, ${ratingText(rating)}`;
}

/** "1500? to 1742?, up 242", by the difference of the two numbers shown. */
export function changeText({ before, after }: RatingChange): string {
  const difference = after.rating - before.rating;
  const way =
    difference === 0 ? "unchanged" : `${difference > 0 ? "up" : "down"} ${Math.abs(difference)}`;
  return `${ratingText(before)} to ${ratingText(after)}, ${way}`;
}

/**
 * "keltz: 1500? to 1742?, up 242.", for each of `sides` in order, named by `who`; a side with no
 * change, as for an account deleted since, is left out.
 */
export function changeSentences(
  changes: Record<Side, RatingChange | null>,
  sides: readonly Side[],
  who: (side: Side) => string,
): string[] {
  return sides.flatMap((side) => {
    const change = changes[side];
    return change ? [`${who(side)}: ${changeText(change)}.`] : [];
  });
}
