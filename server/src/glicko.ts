// Glicko-2, as Glickman's "Example of the Glicko-2 system" (2022) gives it, with lichess's start,
// bounds, and decay. Each rated game is one rating period, rated the moment it ends. Pure: no D1.
import { otherSide } from "@spirecrown/engine";
import type { Result, Side } from "@spirecrown/engine";
import type { Glicko, RatingView } from "@spirecrown/protocol";
import { DAY_MS } from "./limits";

/** The paper's step 2: Glicko-2's scale is the rating scale divided by this. */
export const SCALE = 173.7178;
/** The paper's convergence tolerance for the volatility, in step 5. */
export const EPSILON = 0.000001;
/** Lichess's system constant: scalachess `glicko/model.scala`, `Tau.default`. */
export const TAU = 0.75;
/** Lichess's start for every account: lila `Glicko.scala`, `Glicko.default`. */
export const START: Glicko = { rating: 1500, deviation: 500, volatility: 0.09 };
/** Lila `Glicko.scala`, `minDeviation`. */
export const MIN_DEVIATION = 45;
/** Lila `Glicko.scala`, `maxDeviation`. */
export const MAX_DEVIATION = 500;
/** Lila `Glicko.scala`, `maxVolatility`: "past this, it might not stabilize ever again". */
export const MAX_VOLATILITY = 0.1;
/** Lila `Glicko.scala`, `minRating`. */
export const MIN_RATING = 400;
/** Lila `Glicko.scala`: "chosen so a typical player's RD goes from 60 -> 110 in 1 year". */
export const PERIODS_PER_DAY = 0.21436;
/** Scalachess `glicko/model.scala`, `provisionalDeviation`: lichess's question mark. */
export const PROVISIONAL_DEVIATION = 110;

/** A stored rating, with the end of its last rated game; null while it has never been rated. */
export interface Rated extends Glicko {
  ratedAt: number | null;
}

/** One game of a rating period: the opponent, and the player's score, 1 for a win. */
export interface Outcome {
  opponent: Pick<Glicko, "rating" | "deviation">;
  score: 0 | 0.5 | 1;
}

function g(phi: number): number {
  return 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
}

/**
 * The player's rating after a period with these games: Glickman's steps 2 to 8 as the paper writes
 * them, with the Illinois iteration for the volatility, and no bounds.
 */
export function ratePeriod(player: Glicko, outcomes: Outcome[], tau = TAU): Glicko {
  // Step 2.
  const mu = (player.rating - 1500) / SCALE;
  const phi = player.deviation / SCALE;
  const sigma = player.volatility;
  const games = outcomes.map(({ opponent, score }) => {
    const gj = g(opponent.deviation / SCALE);
    const expected = 1 / (1 + Math.exp(-gj * (mu - (opponent.rating - 1500) / SCALE)));
    return { gj, expected, score };
  });
  // Steps 3 and 4.
  const v =
    1 / games.reduce((sum, { gj, expected }) => sum + gj * gj * expected * (1 - expected), 0);
  const improvement = games.reduce(
    (sum, { gj, expected, score }) => sum + gj * (score - expected),
    0,
  );
  const delta = v * improvement;

  // Step 5.
  const a = Math.log(sigma * sigma);
  const f = (x: number) =>
    (Math.exp(x) * (delta * delta - phi * phi - v - Math.exp(x))) /
      (2 * (phi * phi + v + Math.exp(x)) ** 2) -
    (x - a) / (tau * tau);
  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) {
    B = Math.log(delta * delta - phi * phi - v);
  } else {
    let k = 1;
    while (f(a - k * tau) < 0) k += 1;
    B = a - k * tau;
  }
  let fA = f(A);
  let fB = f(B);
  while (Math.abs(B - A) > EPSILON) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA /= 2;
    }
    B = C;
    fB = fC;
  }
  const volatility = Math.exp(A / 2);

  // Steps 6 to 8.
  const phiStar = Math.sqrt(phi * phi + volatility * volatility);
  const phiAfter = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muAfter = mu + phiAfter * phiAfter * improvement;
  return { rating: SCALE * muAfter + 1500, deviation: SCALE * phiAfter, volatility };
}

/**
 * The rating with its deviation grown for the time since its last rated game, by step 6 with a
 * fractional number of periods, PERIODS_PER_DAY a day, to at most MAX_DEVIATION.
 */
export function grown({ rating, deviation, volatility, ratedAt }: Rated, at: number): Glicko {
  if (ratedAt === null) return { rating, deviation, volatility };
  const periods = (Math.max(0, at - ratedAt) / DAY_MS) * PERIODS_PER_DAY;
  const phi = deviation / SCALE;
  const widened = SCALE * Math.sqrt(phi * phi + periods * volatility * volatility);
  return { rating, deviation: Math.min(MAX_DEVIATION, widened), volatility };
}

/** The rating within lichess's bounds. */
export function bounded({ rating, deviation, volatility }: Glicko): Glicko {
  return {
    rating: Math.max(MIN_RATING, rating),
    deviation: Math.min(MAX_DEVIATION, Math.max(MIN_DEVIATION, deviation)),
    volatility: Math.min(MAX_VOLATILITY, volatility),
  };
}

function scoreOf(side: Side, result: Result): Outcome["score"] {
  if (result.kind === "draw") return 0.5;
  return result.winner === side ? 1 : 0;
}

/**
 * One game, ended at `at`, as one rating period: each side's rating before, grown to the end, and
 * after, rated against the other side's before.
 */
export function rateGame(
  players: Record<Side, Rated>,
  result: Result,
  at: number,
): Record<Side, { before: Glicko; after: Glicko }> {
  const before = { north: grown(players.north, at), south: grown(players.south, at) };
  const rate = (side: Side) => ({
    before: before[side],
    after: bounded(
      ratePeriod(before[side], [
        { opponent: before[otherSide(side)], score: scoreOf(side, result) },
      ]),
    ),
  });
  return { north: rate("north"), south: rate("south") };
}

/** A rating as the page sees it, for values already grown, as a change's are. */
export function viewOf({ rating, deviation }: Glicko): RatingView {
  return { rating: Math.round(rating), provisional: deviation > PROVISIONAL_DEVIATION };
}

/** A stored rating as the page sees it now: provisional while its live deviation is above 110. */
export function ratingView(player: Rated, now: number): RatingView {
  return viewOf(grown(player, now));
}
