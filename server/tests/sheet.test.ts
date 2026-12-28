// A tournament player's sheet and the points each game scores (server/src/sheet.ts), with no
// tournament around it: lichess's arena scoring, held to lichess's own example. Each test names
// the test of the tournaments plan it is.
import { describe, expect, it } from "vitest";
import { onFire, performance, scoreGame } from "../src/sheet";
import type { Outcome, Scored } from "../src/sheet";

/** Turns of a game whose length decides nothing: a win's or a loss's, or an ordinary draw's. */
const TURNS = 30;

/** Scores these games in order, each on the sheet of those before it; a number is a draw's turns. */
function sheetOf(...games: (Outcome | number)[]): Scored[] {
  const sheet: Scored[] = [];
  for (const game of games) {
    sheet.push(
      typeof game === "number" ? scoreGame(sheet, "drew", game) : scoreGame(sheet, game, TURNS),
    );
  }
  return sheet;
}

function points(sheet: Scored[]): number[] {
  return sheet.map((game) => game.points);
}

describe("sheet", () => {
  // Plan, test 1.
  it("sheet: wins score 2 until two in a row, then 4", () => {
    expect(points(sheetOf("won", "won", "won"))).toEqual([2, 2, 4]);
    expect(points(sheetOf("won", "won", "won", "won"))).toEqual([2, 2, 4, 4]);
    expect(points(sheetOf("won", "won", "won", "won", "lost", "won"))).toEqual([2, 2, 4, 4, 0, 2]);
    // Each game is kept as it was played.
    expect(sheetOf("won", "lost")).toEqual([
      { outcome: "won", points: 2, turns: TURNS },
      { outcome: "lost", points: 0, turns: TURNS },
    ]);
  });

  // Plan, test 2. "Two wins followed by a draw will be worth 6 points: 2 + 2 + (2 x 1)".
  it("sheet: two wins and a draw are 6, lichess's example", () => {
    const sheet = sheetOf("won", "won", 40);
    expect(points(sheet)).toEqual([2, 2, 2]);
    expect(points(sheet).reduce((sum, each) => sum + each, 0)).toBe(6);
  });

  // Plan, test 3. A quick draw scores nothing even on a streak.
  it("sheet: a draw before turn 20 scores nothing and ends the streak", () => {
    expect(onFire(sheetOf("won", "won"))).toBe(true);
    const sheet = sheetOf("won", "won", 19);
    expect(points(sheet)).toEqual([2, 2, 0]);
    expect(onFire(sheet)).toBe(false);
    expect(points(sheetOf(20))).toEqual([1]);
    expect(points(sheetOf(19))).toEqual([0]);
  });

  // Plan, test 4.
  it("sheet: a second draw without a win between scores nothing unless it lasted 60 turns", () => {
    expect(points(sheetOf(30, "lost", 30, 60, "won", 30))).toEqual([1, 0, 0, 1, 2, 1]);
    // One turn short of a long game.
    expect(points(sheetOf(30, 59))).toEqual([1, 0]);
  });

  // Plan, test 5. (2000 + 1200 + 1600) / 3.
  it("sheet: performance is the opponents' ratings plus or minus 500, averaged", () => {
    expect(
      performance([
        { opponent: 1500, outcome: "won" },
        { opponent: 1700, outcome: "lost" },
        { opponent: 1600, outcome: "drew" },
      ]),
    ).toBe(1600);
    // The average is rounded: (2000 + 2001 + 2001) / 3.
    expect(
      performance([
        { opponent: 1500, outcome: "won" },
        { opponent: 1501, outcome: "won" },
        { opponent: 1501, outcome: "won" },
      ]),
    ).toBe(2001);
    expect(performance([])).toBeNull();
  });
});
