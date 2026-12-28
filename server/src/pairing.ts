// Who is paired in a wave, and with whom: lila's `PairingSystem` and `AntmaPairing`.
import { GROUP_SIZE, SMALL_RATIO, SMALL_TOURNAMENT, WAITED_MS } from "./limits";
import { maxWeightMatching } from "./matching";
import type { Edge } from "./matching";

/** A waiting player: their place in the standings, their rating, and their last opponent. */
export interface Candidate {
  account: string;
  rank: number;
  rating: number;
  last: string | null;
  /** When they began waiting. */
  since: number;
}

export interface Wave {
  /** The waiting players. */
  waiting: Candidate[];
  /** The players not paused, waiting or not. */
  active: number;
  /** Whether the tournament has made a pairing yet. */
  paired: boolean;
  now: number;
  /** Every player who joined. */
  players: number;
  /** How long two players must have waited to make a wave due: WAITED_MS, or less when scaled. */
  waited?: number;
}

/**
 * Whether a wave is due: two or more players wait, and either no pairing has been made yet, two
 * have waited `waited`, or the tournament is small and those not paused are at most SMALL_RATIO
 * times those waiting. lila's `TournamentApi.makePairings`.
 */
export function waveDue({
  waiting,
  active,
  paired,
  now,
  players,
  waited = WAITED_MS,
}: Wave): boolean {
  if (waiting.length < 2) return false;
  if (!paired) return true;
  if (waiting.filter(({ since }) => now - since >= waited).length >= 2) return true;
  return players < SMALL_TOURNAMENT && active <= waiting.length * SMALL_RATIO;
}

type Pair = [string, string];

/**
 * The pairs of a wave. With an odd number waiting, the one who began waiting last sits out, the
 * lowest in the standings of those who began together, unless that leaves no pair. In the `opening`, players are paired in order of rating; after it, by an
 * exact matching in groups of GROUP_SIZE, and past two groups, in order of rank. Last opponents are
 * never paired, unless they are the only two not paused (`duel`).
 */
export function pairWave(candidates: Candidate[], options: { opening: boolean; duel: boolean }) {
  if (candidates.length % 2 === 0) return pairAll(candidates, options);
  const latest = candidates.reduce((late, each) =>
    each.since > late.since || (each.since === late.since && each.rank > late.rank) ? each : late,
  );
  const even = pairAll(
    candidates.filter((each) => each !== latest),
    options,
  );
  return even.length > 0 ? even : pairAll(candidates, options);
}

function pairAll(candidates: Candidate[], { opening, duel }: { opening: boolean; duel: boolean }) {
  const allowed = (a: Candidate, b: Candidate) =>
    duel || (a.last !== b.account && b.last !== a.account);
  if (opening) {
    const byRating = [...candidates].sort((a, b) => b.rating - a.rating);
    return inOrder(byRating)
      .filter(([a, b]) => allowed(a, b))
      .map(accountsOf);
  }
  const ranked = [...candidates].sort((a, b) => a.rank - b.rank);
  if (ranked.length <= GROUP_SIZE) return matched(ranked, allowed);
  // An even group, at most GROUP_SIZE: two are matched, and the next six paired in order.
  const size = Math.min(Math.floor(ranked.length / 4) * 2, GROUP_SIZE);
  return [
    ...matched(ranked.slice(0, size), allowed),
    ...matched(ranked.slice(size, 2 * size), allowed),
    ...inOrder(ranked.slice(2 * size, 8 * size)).map(accountsOf),
  ];
}

/** The first with the second, the third with the fourth, and so on. */
function inOrder(candidates: Candidate[]): [Candidate, Candidate][] {
  const pairs: [Candidate, Candidate][] = [];
  for (let index = 0; index + 1 < candidates.length; index += 2) {
    const [a, b] = candidates.slice(index, index + 2);
    if (a && b) pairs.push([a, b]);
  }
  return pairs;
}

function accountsOf([a, b]: [Candidate, Candidate]): Pair {
  return [a.account, b.account];
}

/**
 * The most pairs at the least total cost: a pair costs its gap in rank times the rank factor, plus
 * its gap in rating. The weights are `(the largest cost + 1) − cost`, whole numbers, so the
 * maximum-weight matching of the most pairs is exact.
 */
function matched(group: Candidate[], allowed: (a: Candidate, b: Candidate) => boolean): Pair[] {
  const factor = rankFactor(group);
  const costs: Edge[] = [];
  group.forEach((a, i) => {
    group.slice(i + 1).forEach((b, offset) => {
      if (allowed(a, b)) {
        const cost = Math.abs(a.rank - b.rank) * factor(a, b) + Math.abs(a.rating - b.rating);
        costs.push([i, i + 1 + offset, cost]);
      }
    });
  });
  const most = Math.max(0, ...costs.map(([, , cost]) => cost));
  const mates = maxWeightMatching(
    costs.map(([i, j, cost]) => [i, j, most + 1 - cost]),
    true,
  );
  return mates.flatMap((mate, i) => {
    const a = group[i];
    const b = group[mate];
    return a && b && i < mate ? [accountsOf([a, b])] : [];
  });
}

/**
 * lila's `rankFactorFor`: a gap in rank counts more near the top, from 2000 at rank 0 down to 300
 * at the group's last rank, by the better of the two.
 */
function rankFactor(group: Candidate[]): (a: Candidate, b: Candidate) => number {
  const maxRank = Math.max(...group.map(({ rank }) => rank));
  return (a, b) => 300 + Math.floor((1700 * (maxRank - Math.min(a.rank, b.rank))) / maxRank);
}
