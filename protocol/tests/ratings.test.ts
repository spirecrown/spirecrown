import { describe, expect, it } from "vitest";
import { changeText, playerText, ratingText } from "../src/index";
import type { RatingChange, RatingView } from "../src/index";

// The words for a rating and for a rating change, which the server's pages and the web's share.
// Each test names the test of the ratings plan it is.

function view(rating: number, provisional = false): RatingView {
  return { rating, provisional };
}

function change(before: RatingView, after: RatingView): RatingChange {
  return { before, after };
}

describe("a rating in words", () => {
  // Plan, test 1.
  it("ratingText: a whole number, with a question mark while provisional", () => {
    expect(ratingText(view(1612))).toBe("1612");
    expect(ratingText(view(1500, true))).toBe("1500?");
  });

  // The arenas' rows and the game's bar name a rated player the same way.
  it("playerText: the name, then the rating", () => {
    expect(playerText({ name: "keltz", rating: view(1612) })).toBe("keltz, 1612");
    expect(playerText({ name: "mira", rating: view(1500, true) })).toBe("mira, 1500?");
  });

  // Plan, test 2. The difference is of the two whole numbers shown, so that a player who adds
  // them gets the same.
  it("changeText: up, down, or unchanged, by the numbers shown", () => {
    expect(changeText(change(view(1500, true), view(1742, true)))).toBe("1500? to 1742?, up 242");
    expect(changeText(change(view(1612), view(1601)))).toBe("1612 to 1601, down 11");
    expect(changeText(change(view(1500), view(1500)))).toBe("1500 to 1500, unchanged");
    // A rating that settles in the game loses its question mark, and the words still read.
    expect(changeText(change(view(1540, true), view(1300)))).toBe("1540? to 1300, down 240");
  });
});
