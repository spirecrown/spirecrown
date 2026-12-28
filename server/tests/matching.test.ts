// Maximum-weight matching (server/src/matching.ts): the cases networkx tests its
// `max_weight_matching` with, and every matching tried on small random graphs. Each test names the
// test of the tournaments plan it is.
//
// Where the plan leaves a detail open, the tests fix this much:
// - the answer has one mate for each vertex from 0 to the largest an edge names, as networkx's
//   source, van Rantwijk's `maxWeightMatching`, answers; so no edges give an empty answer, and
//   the cases that number their vertices from 1 leave vertex 0 unmatched;
// - an edge from a vertex to itself is passed over, as networkx does.
import { describe, expect, it } from "vitest";
import { lcg } from "../../protocol/tests/helpers";
import { maxWeightMatching } from "../src/matching";

type Edge = [number, number, number];

interface Case {
  /** The name of networkx's test, in `networkx/algorithms/tests/test_matching.py`. */
  name: string;
  edges: Edge[];
  maxCardinality?: true;
  mates: number[];
}

const NEGATIVE: Edge[] = [
  [1, 2, 2],
  [1, 3, -2],
  [2, 3, 1],
  [2, 4, -1],
  [3, 4, -6],
];

const S_BLOSSOM: Edge[] = [
  [1, 2, 8],
  [1, 3, 9],
  [2, 3, 10],
  [3, 4, 7],
];

/** The S-T-blossom cases share a triangle and the edge that leaves it. */
const S_T_BLOSSOM: Edge[] = [
  [1, 2, 9],
  [1, 3, 8],
  [2, 3, 10],
  [1, 4, 5],
];

/** The nasty blossom cases but for the weights of 4–8 and 5–7. */
function nasty(fourEight: number, fiveSeven: number): Edge[] {
  return [
    [1, 2, 45],
    [1, 5, 45],
    [2, 3, 50],
    [3, 4, 45],
    [4, 5, 50],
    [1, 6, 30],
    [3, 9, 35],
    [4, 8, fourEight],
    [5, 7, fiveSeven],
    [9, 10, 5],
  ];
}

const NASTY_MATES = [-1, 6, 3, 2, 8, 7, 1, 5, 4, 10, 9];

// Each expected matching is the only best one, so no other answer is right.
const CASES: Case[] = [
  { name: "test_trivial1", edges: [], mates: [] },
  { name: "test_selfloop", edges: [[0, 0, 100]], mates: [-1] },
  { name: "test_single_edge", edges: [[0, 1, 1]], mates: [1, 0] },
  {
    name: "test_two_path",
    edges: [
      [1, 2, 10],
      [2, 3, 11],
    ],
    mates: [-1, -1, 3, 2],
  },
  {
    name: "test_path",
    edges: [
      [1, 2, 5],
      [2, 3, 11],
      [3, 4, 5],
    ],
    mates: [-1, -1, 3, 2, -1],
  },
  {
    name: "test_path, maximum cardinality",
    edges: [
      [1, 2, 5],
      [2, 3, 11],
      [3, 4, 5],
    ],
    maxCardinality: true,
    mates: [-1, 2, 1, 4, 3],
  },
  {
    name: "test_square",
    edges: [
      [1, 4, 2],
      [2, 3, 2],
      [1, 2, 1],
      [3, 4, 4],
    ],
    mates: [-1, 2, 1, 4, 3],
  },
  { name: "test_negative_weights", edges: NEGATIVE, mates: [-1, 2, 1, -1, -1] },
  {
    name: "test_negative_weights, maximum cardinality",
    edges: NEGATIVE,
    maxCardinality: true,
    mates: [-1, 3, 4, 1, 2],
  },
  { name: "test_s_blossom", edges: S_BLOSSOM, mates: [-1, 2, 1, 4, 3] },
  {
    name: "test_s_blossom, with 1–6 and 4–5",
    edges: [...S_BLOSSOM, [1, 6, 5], [4, 5, 6]],
    mates: [-1, 6, 3, 2, 5, 4, 1],
  },
  {
    name: "test_s_t_blossom",
    edges: [...S_T_BLOSSOM, [4, 5, 4], [1, 6, 3]],
    mates: [-1, 6, 3, 2, 5, 4, 1],
  },
  {
    name: "test_s_t_blossom, with 4–5 at 3 and 1–6 at 4",
    edges: [...S_T_BLOSSOM, [4, 5, 3], [1, 6, 4]],
    mates: [-1, 6, 3, 2, 5, 4, 1],
  },
  {
    name: "test_s_t_blossom, with 3–6 in place of 1–6",
    edges: [...S_T_BLOSSOM, [4, 5, 3], [3, 6, 4]],
    mates: [-1, 2, 1, 6, 5, 4, 3],
  },
  {
    name: "test_nested_s_blossom",
    edges: [
      [1, 2, 9],
      [1, 3, 9],
      [2, 3, 10],
      [2, 4, 8],
      [3, 5, 8],
      [4, 5, 10],
      [5, 6, 6],
    ],
    mates: [-1, 3, 4, 1, 2, 6, 5],
  },
  {
    name: "test_nested_s_blossom_relabel",
    edges: [
      [1, 2, 10],
      [1, 7, 10],
      [2, 3, 12],
      [3, 4, 20],
      [3, 5, 20],
      [4, 5, 25],
      [5, 6, 10],
      [6, 7, 10],
      [7, 8, 8],
    ],
    mates: [-1, 2, 1, 4, 3, 6, 5, 8, 7],
  },
  {
    name: "test_nested_s_blossom_expand",
    edges: [
      [1, 2, 8],
      [1, 3, 8],
      [2, 3, 10],
      [2, 4, 12],
      [3, 5, 12],
      [4, 5, 14],
      [4, 6, 12],
      [5, 7, 12],
      [6, 7, 14],
      [7, 8, 12],
    ],
    mates: [-1, 2, 1, 5, 6, 3, 4, 8, 7],
  },
  {
    name: "test_s_blossom_relabel_expand",
    edges: [
      [1, 2, 23],
      [1, 5, 22],
      [1, 6, 15],
      [2, 3, 25],
      [3, 4, 22],
      [4, 5, 25],
      [4, 8, 14],
      [5, 7, 13],
    ],
    mates: [-1, 6, 3, 2, 8, 7, 1, 5, 4],
  },
  {
    name: "test_nested_s_blossom_relabel_expand",
    edges: [
      [1, 2, 19],
      [1, 3, 20],
      [1, 8, 8],
      [2, 3, 25],
      [2, 4, 18],
      [3, 5, 18],
      [4, 5, 13],
      [4, 7, 7],
      [5, 6, 7],
    ],
    mates: [-1, 8, 3, 2, 7, 6, 5, 4, 1],
  },
  { name: "test_nasty_blossom1", edges: nasty(35, 26), mates: NASTY_MATES },
  { name: "test_nasty_blossom2", edges: nasty(26, 40), mates: NASTY_MATES },
  { name: "test_nasty_blossom_least_slack", edges: nasty(28, 26), mates: NASTY_MATES },
  {
    name: "test_nasty_blossom_augmenting",
    edges: [
      [1, 2, 45],
      [1, 7, 45],
      [2, 3, 50],
      [3, 4, 45],
      [4, 5, 95],
      [4, 6, 94],
      [5, 6, 94],
      [6, 7, 50],
      [1, 8, 30],
      [3, 11, 35],
      [5, 9, 36],
      [7, 10, 26],
      [11, 12, 5],
    ],
    mates: [-1, 8, 3, 2, 6, 9, 4, 10, 1, 5, 7, 12, 11],
  },
  {
    name: "test_nasty_blossom_expand_recursively",
    edges: [
      [1, 2, 40],
      [1, 3, 40],
      [2, 3, 60],
      [2, 4, 55],
      [3, 5, 55],
      [4, 5, 50],
      [1, 8, 15],
      [5, 7, 30],
      [7, 6, 10],
      [8, 10, 10],
      [4, 9, 30],
    ],
    mates: [-1, 2, 1, 5, 9, 3, 7, 6, 10, 4, 8],
  },
];

/** A matching's size and total weight. */
interface Best {
  pairs: number;
  weight: number;
}

/** Whether `a` is the better matching with maximum cardinality: more pairs, then more weight. */
function better(a: Best, b: Best): boolean {
  return a.pairs > b.pairs || (a.pairs === b.pairs && a.weight > b.weight);
}

/** The best matching of the vertices from `from` up that `used` leaves free, by trying each. */
function bruteForce(weights: Map<string, number>, vertices: number, from = 0, used = 0): Best {
  if (from >= vertices) return { pairs: 0, weight: 0 };
  if (used & (1 << from)) return bruteForce(weights, vertices, from + 1, used);
  // `from` stays unmatched, or is matched to each later free neighbor in turn.
  let best = bruteForce(weights, vertices, from + 1, used);
  for (let mate = from + 1; mate < vertices; mate++) {
    const weight = weights.get(`${from}-${mate}`);
    if (weight !== undefined && !(used & (1 << mate))) {
      const rest = bruteForce(weights, vertices, from + 1, used | (1 << from) | (1 << mate));
      const found = { pairs: rest.pairs + 1, weight: rest.weight + weight };
      if (better(found, best)) best = found;
    }
  }
  return best;
}

describe("matching", () => {
  // Plan, test 6. networkx's cases with whole-number weights; its two others test floating-point
  // weights and a named edge attribute, which this port has neither of.
  it("matching: networkx's cases", () => {
    for (const { name, edges, maxCardinality = false, mates } of CASES) {
      expect(maxWeightMatching(edges, maxCardinality), name).toEqual(mates);
    }
  });

  // Plan, test 7.
  it("matching: equals brute force on random graphs", () => {
    const random = lcg(42);
    const between = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
    for (let graph = 0; graph < 200; graph++) {
      const vertices = between(2, 10);
      const weights = new Map<string, number>();
      const edges: Edge[] = [];
      for (let a = 0; a < vertices; a++) {
        for (let b = a + 1; b < vertices; b++) {
          if (random() < 0.5) {
            const weight = between(1, 50);
            weights.set(`${a}-${b}`, weight);
            edges.push([a, b, weight]);
          }
        }
      }

      const mates = maxWeightMatching(edges, true);
      const found: Best = { pairs: 0, weight: 0 };
      for (let vertex = 0; vertex < vertices; vertex++) {
        const mate = mates[vertex] ?? -1;
        if (mate !== -1) {
          // No vertex is matched twice: each mate's mate is the vertex itself.
          expect(mates[mate], `graph ${graph}, vertex ${vertex}`).toBe(vertex);
          if (vertex < mate) {
            const weight = weights.get(`${vertex}-${mate}`);
            expect(weight, `graph ${graph}: ${vertex} and ${mate} share no edge`).toBeDefined();
            found.pairs += 1;
            found.weight += weight ?? 0;
          }
        }
      }
      expect(found, `graph ${graph}`).toEqual(bruteForce(weights, vertices));
    }
  });
});
