// Who is paired in a wave, and with whom (server/src/pairing.ts), with no tournament around it:
// lichess's arena pairing. Each test names the test of the tournaments plan it is.
//
// Where the plan leaves a detail open, the tests fix this much:
// - `waveDue` takes the waiting players as the candidates `pairWave` takes, and reads how long
//   each has waited from `since`; `active` is the count of players not paused, `players` the
//   count of all who joined, and `paired` whether the tournament has made a pairing yet;
// - `waveDue` is given no end time, so the plan's last "not due" case, a wave within 2 minutes of
//   the end, is checked through `Tournament.wave()` in tournament.test.ts (test 20);
// - the order of the pairs, and of the two accounts in a pair, is the implementation's.
import { describe, expect, it } from "vitest";
import { lcg } from "../../protocol/tests/helpers";
import { pairWave, waveDue } from "../src/pairing";
import type { Candidate } from "../src/pairing";
import { SECOND, START } from "./helpers";

type Pair = [string, string];

/** Not the opening, and more than two players active. */
const LATER = { opening: false, duel: false };

/** A candidate waiting since START who has played nobody, or as given. */
function candidate(
  account: string,
  rank: number,
  rating: number,
  over: Partial<Candidate> = {},
): Candidate {
  return { account, rank, rating, last: null, since: START, ...over };
}

/** The pairs in one order, so that two sets of them compare. */
function sorted(pairs: Pair[]): Pair[] {
  return pairs
    .map(([a, b]): Pair => (a < b ? [a, b] : [b, a]))
    .sort(([a], [b]) => (a < b ? -1 : 1));
}

/** `count` candidates who began waiting `waited` ago, in a wave checked at START. */
function waitingFor(count: number, waited: number): Candidate[] {
  return Array.from({ length: count }, (_v, index) =>
    candidate(`p${index + 1}`, index + 1, 1500, { since: START - waited }),
  );
}

describe("pairing", () => {
  // Plan, test 8.
  it("pairing: the first wave pairs by rating", () => {
    const opening = { opening: true, duel: false };
    // Nobody has a point yet, so the standings are in order of rating.
    const unplayed = [
      candidate("a", 1, 1900),
      candidate("b", 3, 1500),
      candidate("c", 2, 1700),
      candidate("d", 4, 1300),
    ];
    const wanted = sorted([
      ["a", "c"],
      ["b", "d"],
    ]);
    expect(sorted(pairWave(unplayed, opening))).toEqual(wanted);

    // A game can end inside the opening: the order is still the ratings', not the ranks'.
    const played = [
      candidate("a", 2, 1900),
      candidate("b", 1, 1500),
      candidate("c", 4, 1700),
      candidate("d", 3, 1300),
    ];
    expect(sorted(pairWave(played, opening))).toEqual(wanted);
  });

  // Plan, test 9. At equal ratings and with four ranks, a pair costs its gap in rank times 1575
  // from rank 1, 1150 from rank 2, and 725 from rank 3: 1 with 3 and 2 with 4 cost 5450, 1 with 4
  // and 2 with 3 cost 5875, and 1 with 2 is not allowed.
  it("pairing: later waves pair near in rank and never last opponents", () => {
    const first = candidate("a", 1, 1500, { last: "b" });
    const second = candidate("b", 2, 1500, { last: "a" });
    const wave = [first, second, candidate("c", 3, 1500), candidate("d", 4, 1500)];
    expect(sorted(pairWave(wave, LATER))).toEqual([
      ["a", "c"],
      ["b", "d"],
    ]);

    // The only two players not paused play each other again; two of several never do.
    expect(sorted(pairWave([first, second], { opening: false, duel: true }))).toEqual([["a", "b"]]);
    expect(pairWave([first, second], LATER)).toEqual([]);
  });

  // Plan, test 10.
  it("pairing: the leaders' pairing counts more than the tail's", () => {
    // By rating alone, 1 would play 9 and 2 would play 10, at no cost.
    const spread = [
      candidate("first", 1, 1500),
      candidate("second", 2, 2000),
      candidate("ninth", 9, 1500),
      candidate("tenth", 10, 2000),
    ];
    expect(sorted(pairWave(spread, LATER))).toEqual([
      ["first", "second"],
      ["ninth", "tenth"],
    ]);

    // The same four ratings at the top and at the bottom of one wave. A place counts 1830 at
    // rank 1 and 470 at rank 9, so the leaders are paired by rank across 1000 points of rating
    // (5320 against 6980), and the tail by rating across two places (2900 against 3280).
    const ratings = [1000, 2000, 1000, 2000];
    const wave = [1, 2, 3, 4, 7, 8, 9, 10].map((rank, index) =>
      candidate(`r${rank}`, rank, ratings[index % ratings.length] ?? 0),
    );
    expect(sorted(pairWave(wave, LATER))).toEqual(
      sorted([
        ["r1", "r2"],
        ["r3", "r4"],
        ["r7", "r9"],
        ["r8", "r10"],
      ]),
    );
  });

  // Plan, test 11. The leader is the one left out, so the choice is by time and not by rank.
  it("pairing: an odd wave leaves out the last to wait", () => {
    const wave = [
      candidate("late", 1, 1500, { since: START + SECOND }),
      candidate("b", 2, 1500),
      candidate("c", 3, 1500),
      candidate("d", 4, 1500),
      candidate("e", 5, 1500),
    ];
    const pairs = pairWave(wave, LATER);
    expect(pairs).toHaveLength(2);
    expect(pairs.flat().sort()).toEqual(["b", "c", "d", "e"]);

    // Plan, pairing.ts: the latest is kept when the others alone make no pair.
    const again = [
      candidate("a", 1, 1500, { last: "b" }),
      candidate("b", 2, 1500, { last: "a" }),
      candidate("late", 3, 1500, { since: START + SECOND }),
    ];
    const kept = pairWave(again, LATER);
    expect(kept).toHaveLength(1);
    expect(kept.flat()).toContain("late");

    // At the start every player began waiting together: the lowest in the standings sits out, not
    // the leader.
    const together = ["a", "b", "c"].map((name, index) => candidate(name, index + 1, 1500));
    expect(pairWave(together, { opening: true, duel: false }).flat().sort()).toEqual(["a", "b"]);
  });

  // Plan, test 12, but for its last case: see the top of this file.
  it("pairing: a wave is due by lichess's rules", () => {
    const now = START;
    const large = { active: 40, players: 40, now };

    // Two waiting and no pairing made yet.
    expect(waveDue({ ...large, waiting: waitingFor(2, 0), paired: false })).toBe(true);
    // Two who waited 50 seconds, beside one who just came.
    const waited = [...waitingFor(2, 50 * SECOND), candidate("new", 3, 1500)];
    expect(waveDue({ ...large, waiting: waited, paired: true })).toBe(true);
    // A small tournament where most are waiting: 8 active is at most 1.5 times 6.
    const small = { players: 10, now, waiting: waitingFor(6, 0), paired: true };
    expect(waveDue({ ...small, active: 8 })).toBe(true);
    expect(waveDue({ ...small, active: 9 })).toBe(true);

    // One waiting.
    expect(waveDue({ ...large, waiting: waitingFor(1, 0), paired: false })).toBe(false);
    expect(waveDue({ ...large, waiting: waitingFor(1, 50 * SECOND), paired: true })).toBe(false);
    // 40 players, 3 waiting, none for 50 seconds; and only one for 50 seconds.
    expect(waveDue({ ...large, waiting: waitingFor(3, 50 * SECOND - 1), paired: true })).toBe(
      false,
    );
    const one = [...waitingFor(1, 50 * SECOND), candidate("x", 2, 1500), candidate("y", 3, 1500)];
    expect(waveDue({ ...large, waiting: one, paired: true })).toBe(false);
    // A small tournament where too many are in their games: 10 active is over 1.5 times 6.
    expect(waveDue({ ...small, active: 10 })).toBe(false);
    // 30 players is not small, however few of them are active.
    const few = { active: 3, now, waiting: waitingFor(2, 0), paired: true };
    expect(waveDue({ ...few, players: 29 })).toBe(true);
    expect(waveDue({ ...few, players: 30 })).toBe(false);
  });

  // Plan, test 13.
  it("pairing: past 100 waiting, two groups are matched and the rest paired in order", () => {
    const random = lcg(7);
    const wave = Array.from({ length: 300 }, (_v, index) =>
      candidate(`p${index + 1}`, index + 1, 1000 + Math.floor(random() * 1000)),
    );
    const ranks = new Map(wave.map(({ account, rank }) => [account, rank]));
    // The order the candidates come in decides nothing.
    const drawn = new Map(wave.map(({ account }) => [account, random()]));
    wave.sort((a, b) => (drawn.get(a.account) ?? 0) - (drawn.get(b.account) ?? 0));

    const pairs = pairWave(wave, LATER);
    expect(pairs).toHaveLength(150);
    expect(new Set(pairs.flat()).size).toBe(300);
    for (const pair of pairs) {
      const [low = 0, high = 0] = pair
        .map((account) => ranks.get(account) ?? 0)
        .sort((a, b) => a - b);
      const group = (rank: number) => Math.ceil(rank / 100);
      expect(group(low), `${low} and ${high}`).toBe(group(high));
      // After the two matched groups, 201 plays 202, 203 plays 204, and so on.
      if (low > 200) expect([low % 2, high], `${low} and ${high}`).toEqual([1, low + 1]);
    }
  });
});
