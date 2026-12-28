// The rating math (server/src/glicko.ts), with no D1: Glickman's own example, lichess's stated
// decay, and a hand-run of the algorithm. Each test names the test of the ratings plan it is.
import { describe, expect, it } from "vitest";
import type { Result, Side } from "@spirecrown/engine";
import { INDEXED_GAMES } from "@spirecrown/protocol";
import {
  bounded,
  grown,
  MAX_DEVIATION,
  MAX_VOLATILITY,
  MIN_DEVIATION,
  MIN_RATING,
  PERIODS_PER_DAY,
  rateGame,
  ratePeriod,
  ratingView,
  START,
  viewOf,
} from "../src/glicko";
import type { Glicko } from "@spirecrown/protocol";
import type { Rated } from "../src/glicko";

const DAY = 24 * 60 * 60 * 1000;
/** The end of the game being rated. */
const AT = Date.UTC(2026, 11, 10, 12);

const NORTH_WINS: Result = { kind: "win", winner: "north", by: "surrender" };
const SOUTH_WINS: Result = { kind: "win", winner: "south", by: "surrender" };
const DRAW: Result = { kind: "draw", by: "passes" };

/** A rating last rated `days` before AT, or never. */
function rated(rating: number, deviation: number, volatility: number, days: number | null): Rated {
  return { rating, deviation, volatility, ratedAt: days === null ? null : AT - days * DAY };
}

/** Expects a number within `margin` of `wanted`, as the plan's "±" reads. */
function within(got: number, wanted: number, margin: number): void {
  expect(Math.abs(got - wanted), `${got} is not within ${margin} of ${wanted}`).toBeLessThanOrEqual(
    margin,
  );
}

describe("Glicko-2", () => {
  // Plan, test 4. The paper's worked example (glicko2.pdf, pages 4 to 6), at its τ of 0.5. The
  // paper rounds its steps to four places, so the exact values are 1464.051, 151.517, and 0.059996.
  it("Glickman's example: 1500, 200, 0.06 against 1400, 1550, and 1700 at τ 0.5", () => {
    const after = ratePeriod(
      { rating: 1500, deviation: 200, volatility: 0.06 },
      [
        { opponent: { rating: 1400, deviation: 30 }, score: 1 },
        { opponent: { rating: 1550, deviation: 100 }, score: 0 },
        { opponent: { rating: 1700, deviation: 300 }, score: 0 },
      ],
      0.5,
    );
    within(after.rating, 1464.06, 0.05);
    within(after.deviation, 151.52, 0.05);
    within(after.volatility, 0.05999, 0.00001);
  });

  // Plan, test 5. The paper's step 6: φ* = √(φ² + σ²) for one period, 200.2714 in its example.
  it("Glickman's step 6: a period without games only widens the deviation", () => {
    const after = grown(rated(1500, 200, 0.06, 1 / PERIODS_PER_DAY), AT);
    within(after.deviation, 200.27, 0.01);
    expect(after.rating).toBe(1500);
    expect(after.volatility).toBe(0.06);
  });

  // Plan, test 6. Lila's `periodsPerDay` is "chosen so a typical player's RD goes from 60 -> 110
  // in 1 year". The plan has ten years reach the bound; by step 6 ten years reach 297.66, and 500
  // comes only after some 29 years, so the bound is checked a century on.
  it("a deviation of 60 grows to 110 in a year without play, as lichess chose", () => {
    within(grown(rated(1500, 60, 0.06, 365), AT).deviation, 110, 0.5);
    within(grown(rated(1500, 60, 0.06, 3650), AT).deviation, 297.66, 0.01);
    expect(grown(rated(1500, 60, 0.06, 36500), AT).deviation).toBe(MAX_DEVIATION);
    expect(MAX_DEVIATION).toBe(500);
  });

  // Plan, test 7. A hand-run of steps 2 to 8 for the start's 1500, 500, 0.09 at τ 0.75.
  it("two new players: the winner gains what the loser loses", () => {
    const fresh: Rated = { ...START, ratedAt: null };
    const { north, south } = rateGame({ north: fresh, south: fresh }, NORTH_WINS, AT);
    expect(north.before).toEqual(START);
    expect(south.before).toEqual(START);
    within(north.after.rating, 1741.62, 0.01);
    within(south.after.rating, 1258.38, 0.01);
    within(north.after.rating - 1500, 1500 - south.after.rating, 1e-9);
    for (const { after } of [north, south]) {
      within(after.deviation, 396.81, 0.01);
      within(after.volatility, 0.09, 0.0001);
    }
  });

  // Plan, test 8. Each was rated a second before, so the deviation has barely grown.
  it("a draw between equals keeps both ratings", () => {
    const equal = rated(1500, 60, 0.06, 1 / (24 * 60 * 60));
    const changes = rateGame({ north: equal, south: equal }, DRAW, AT);
    for (const { after } of [changes.north, changes.south]) {
      expect(after.rating).toBe(1500);
      within(after.deviation, 60.02, 0.01);
    }
  });

  // Plan, test 9. Glicko-2 rates a period's games at once: each side's update reads the other's
  // rating before the game, never the one the game gives it (the paper's step 2).
  it("both sides are rated from the ratings before the game", () => {
    const settled = rated(1612, 60, 0.06, 0);
    const unsure = rated(1540, 150, 0.06, 0);
    const { north, south } = rateGame({ north: settled, south: unsure }, SOUTH_WINS, AT);
    // Nothing grows for a rating rated at the game's end.
    within(north.before.deviation, 60, 1e-9);
    within(south.before.deviation, 150, 1e-9);
    expect(north.after).toEqual(ratePeriod(north.before, [{ opponent: south.before, score: 0 }]));
    expect(south.after).toEqual(ratePeriod(south.before, [{ opponent: north.before, score: 1 }]));
    within(north.after.rating, 1600.85, 0.01);
    within(south.after.rating, 1605.41, 0.01);

    const swapped = rateGame({ north: unsure, south: settled }, NORTH_WINS, AT);
    expect(swapped.north).toEqual(south);
    expect(swapped.south).toEqual(north);
  });

  // Plan, test 10. Lichess's bounds (lila `Glicko.scala`): each case is shown to pass the bound
  // without it, by ratePeriod alone, or to sit on it.
  it("the bounds hold", () => {
    /** One game rated at AT between ratings last rated then, and the side's rating after. */
    const afterGame = (north: Glicko, south: Glicko, result: Result, side: Side): Glicko =>
      rateGame({ north: { ...north, ratedAt: AT }, south: { ...south, ratedAt: AT } }, result, AT)[
        side
      ].after;

    // A player at 45 who beats a 400 stays at a deviation of at least 45.
    const sure: Glicko = { rating: 1500, deviation: 45, volatility: 0.06 };
    const floor: Glicko = { rating: 400, deviation: 45, volatility: 0.06 };
    expect(afterGame(sure, floor, NORTH_WINS, "north").deviation).toBeGreaterThanOrEqual(45);
    // Between equals, a steady player's deviation would fall below 45, and is held there.
    const steady: Glicko = { rating: 1500, deviation: 45, volatility: 0.01 };
    expect(
      ratePeriod(steady, [{ opponent: steady, score: 1 }]).deviation,
      "unbounded",
    ).toBeLessThan(45);
    expect(afterGame(steady, steady, NORTH_WINS, "north").deviation).toBe(MIN_DEVIATION);
    expect(MIN_DEVIATION).toBe(45);

    // A player at 400 who loses stays at 400.
    const lowest: Glicko = { rating: 400, deviation: 100, volatility: 0.06 };
    const middling: Glicko = { rating: 1500, deviation: 100, volatility: 0.06 };
    expect(ratePeriod(lowest, [{ opponent: middling, score: 0 }]).rating, "unbounded").toBeLessThan(
      400,
    );
    expect(afterGame(lowest, middling, SOUTH_WINS, "north").rating).toBe(MIN_RATING);
    expect(MIN_RATING).toBe(400);

    // A volatility never passes 0.1 after a run of 20 upsets: each win is over a player 800 above.
    let player: Glicko = { rating: 1500, deviation: 60, volatility: MAX_VOLATILITY };
    const above = (): Glicko => ({ rating: player.rating + 800, deviation: 45, volatility: 0.06 });
    expect(
      ratePeriod(player, [{ opponent: above(), score: 1 }]).volatility,
      "unbounded",
    ).toBeGreaterThan(0.1);
    for (let upset = 0; upset < 20; upset++) {
      player = afterGame(player, above(), NORTH_WINS, "north");
      expect(player.volatility).toBeLessThanOrEqual(0.1);
    }
    expect(player.rating).toBeGreaterThan(2000);
    expect(MAX_VOLATILITY).toBe(0.1);

    // grown never passes 500, and never shrinks for a clock behind the last rated game.
    expect(grown(rated(1500, 499, 0.1, 36500), AT).deviation).toBe(500);
    expect(grown({ ...START, ratedAt: null }, AT)).toEqual(START);
    within(grown(rated(1500, 60, 0.06, -1), AT).deviation, 60, 1e-9);
  });

  // Plan, test 11. Lichess's `provisionalDeviation = 110`; the deviation that counts is the live
  // one, grown to now, so a year or two away makes a settled rating provisional again.
  it("a rating is provisional while its live deviation is above 110", () => {
    expect(ratingView(rated(1612.4, 100, 0.06, 0), AT)).toEqual({
      rating: 1612,
      provisional: false,
    });
    expect(ratingView(rated(1612.4, 100, 0.06, 730), AT)).toEqual({
      rating: 1612,
      provisional: true,
    });
    expect(ratingView({ ...START, ratedAt: null }, AT)).toEqual({
      rating: 1500,
      provisional: true,
    });
  });

  // The leaderboard lists only settled ratings, and search engines may read it, while a profile
  // with fewer than INDEXED_GAMES games is kept from them. A game adds at most 1/4 to 1/φ² on the
  // Glicko-2 scale (g ≤ 1, E(1 − E) ≤ 1/4), and from the start's 500 a deviation of 110 needs
  // about 2.37 more, so no one is listed before their tenth rated game. The fastest way down,
  // equal ratings against the narrowest deviation there is, is still provisional after ten.
  it("a rating settles only after INDEXED_GAMES rated games", () => {
    let player = START;
    for (let game = 1; game <= INDEXED_GAMES; game++) {
      const opponent = { rating: player.rating, deviation: MIN_DEVIATION };
      player = bounded(ratePeriod(player, [{ opponent, score: game % 2 === 1 ? 1 : 0 }]));
      expect(viewOf(player).provisional, `after game ${game}`).toBe(true);
    }
  });
});
