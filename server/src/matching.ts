// Maximum-weight matching in a general graph: Edmonds's blossom algorithm in van Rantwijk's O(n³)
// form, ported from networkx's `max_weight_matching`
// (networkx/algorithms/matching.py), which is Joris van Rantwijk's `mwmatching.py`
// (jorisvr.nl/article/maximum-matching). The port keeps its structure and names, so that the two
// read side by side; its comments are the original's, shortened.
//
// Copyright (C) 2004-2024, NetworkX Developers
// Aric Hagberg <hagberg@lanl.gov>
// Dan Schult <dschult@colgate.edu>
// Pieter J. Swart <swart@lanl.gov>
// All rights reserved.
//
// Redistribution and use in source and binary forms, with or without modification, are permitted
// provided that the following conditions are met:
//
//   * Redistributions of source code must retain the above copyright notice, this list of
//     conditions and the following disclaimer.
//
//   * Redistributions in binary form must reproduce the above copyright notice, this list of
//     conditions and the following disclaimer in the documentation and/or other materials
//     provided with the distribution.
//
//   * Neither the name of the NetworkX Developers nor the names of its contributors may be used to
//     endorse or promote products derived from this software without specific prior written
//     permission.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR
// IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND
// FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR
// CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
// DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
// DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY,
// WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY
// WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

/** An edge between two vertices, numbered from 0, and its weight. */
export type Edge = [number, number, number];

/** The item at this index, counted from the end when negative, as Python indexes a list. */
function at<T>(list: readonly T[], index: number): T {
  const item = list.at(index);
  if (item === undefined) throw new RangeError(`No item at ${index}.`);
  return item;
}

/**
 * The matching of greatest total weight, or with `maxCardinality` the greatest weight among those
 * with the most edges: each vertex's mate, or -1, for every vertex from 0 to the largest an edge
 * names. An edge from a vertex to itself is passed over. With whole weights, the dual variables are
 * whole too, so the answer is exact.
 */
export function maxWeightMatching(all: Edge[], maxCardinality: boolean): number[] {
  const nvertex = all.reduce((most, [i, j]) => Math.max(most, i + 1, j + 1), 0);
  const edges = all.filter(([i, j]) => i !== j);
  const nedge = edges.length;
  if (nedge === 0) return Array<number>(nvertex).fill(-1);
  const maxweight = Math.max(0, ...edges.map(([, , weight]) => weight));

  // endpoint[p] is the vertex at end p of edge p >> 1; neighbend[v] lists the remote ends of v's
  // edges.
  const endpoint = Array.from({ length: 2 * nedge }, (_v, p) => at(at(edges, p >> 1), p % 2));
  const neighbend: number[][] = Array.from({ length: nvertex }, () => []);
  edges.forEach(([i, j], k) => {
    at(neighbend, i).push(2 * k + 1);
    at(neighbend, j).push(2 * k);
  });

  // mate[v] is the remote end of v's matched edge, or -1.
  const mate = Array<number>(nvertex).fill(-1);
  // For a top-level blossom or vertex: 0 free, 1 S, 2 T; 5 marks a blossom while scanBlossom runs.
  const label = Array<number>(2 * nvertex).fill(0);
  // The remote end of the edge through which a labelled blossom got its label.
  const labelend = Array<number>(2 * nvertex).fill(-1);
  // The top-level blossom each vertex belongs to.
  const inblossom = Array.from({ length: nvertex }, (_v, i) => i);
  const blossomparent = Array<number>(2 * nvertex).fill(-1);
  const blossomchilds: (number[] | null)[] = Array<null>(2 * nvertex).fill(null);
  const blossombase = Array.from({ length: 2 * nvertex }, (_v, i) => (i < nvertex ? i : -1));
  // blossomendps[b][i] is the end of the edge from blossomchilds[b][i] to the next child.
  const blossomendps: (number[] | null)[] = Array<null>(2 * nvertex).fill(null);
  // The least-slack edge to a different S-blossom, or -1.
  const bestedge = Array<number>(2 * nvertex).fill(-1);
  const blossombestedges: (number[] | null)[] = Array<null>(2 * nvertex).fill(null);
  const unusedblossoms = Array.from({ length: nvertex }, (_v, i) => nvertex + i);
  // Twice the dual variables, so that they stay whole.
  const dualvar = Array.from({ length: 2 * nvertex }, (_v, i) => (i < nvertex ? maxweight : 0));
  const allowedge = Array<boolean>(nedge).fill(false);
  let queue: number[] = [];

  const childsOf = (b: number) => {
    const childs = at(blossomchilds, b);
    if (!childs) throw new Error(`Blossom ${b} has no children.`);
    return childs;
  };
  const endpsOf = (b: number) => {
    const endps = at(blossomendps, b);
    if (!endps) throw new Error(`Blossom ${b} has no endpoints.`);
    return endps;
  };

  /** Twice the slack of edge k: it does not involve blossom duals. */
  function slack(k: number): number {
    const [i, j, weight] = at(edges, k);
    return at(dualvar, i) + at(dualvar, j) - 2 * weight;
  }

  /** The vertices of blossom b. */
  function blossomLeaves(b: number): number[] {
    if (b < nvertex) return [b];
    return childsOf(b).flatMap((t) => (t < nvertex ? [t] : blossomLeaves(t)));
  }

  /** Labels w and its top-level blossom t, reached through end p; a T-blossom's mate becomes S. */
  function assignLabel(w: number, t: number, p: number): void {
    const b = at(inblossom, w);
    label[w] = label[b] = t;
    labelend[w] = labelend[b] = p;
    bestedge[w] = bestedge[b] = -1;
    if (t === 1) {
      queue.push(...blossomLeaves(b));
    } else if (t === 2) {
      const base = at(blossombase, b);
      assignLabel(at(endpoint, at(mate, base)), 1, at(mate, base) ^ 1);
    }
  }

  /**
   * Traces back from v and w to find a new blossom or an augmenting path: the new blossom's base,
   * or -1 for an augmenting path.
   */
  function scanBlossom(v: number, w: number): number {
    const path: number[] = [];
    let base = -1;
    while (v !== -1 || w !== -1) {
      let b = at(inblossom, v);
      if (at(label, b) & 4) {
        base = at(blossombase, b);
        break;
      }
      path.push(b);
      label[b] = 5;
      if (at(labelend, b) === -1) {
        // The base of a blossom that is single and free.
        v = -1;
      } else {
        v = at(endpoint, at(labelend, b));
        b = at(inblossom, v);
        v = at(endpoint, at(labelend, b));
      }
      // Swap v and w so that the two paths alternate.
      if (w !== -1) [v, w] = [w, v];
    }
    for (const b of path) label[b] = 1;
    return base;
  }

  /** Makes a new blossom with this base, through edge k, which connects two S-vertices. */
  function addBlossom(base: number, k: number): void {
    let [v, w] = at(edges, k);
    const bb = at(inblossom, base);
    let bv = at(inblossom, v);
    let bw = at(inblossom, w);
    const b = unusedblossoms.pop();
    if (b === undefined) throw new Error("No blossom is unused.");
    blossombase[b] = base;
    blossomparent[b] = -1;
    blossomparent[bb] = b;
    const path: number[] = [];
    const endps: number[] = [];
    blossomchilds[b] = path;
    blossomendps[b] = endps;
    // From the edge's end v, back to the base.
    while (bv !== bb) {
      blossomparent[bv] = b;
      path.push(bv);
      endps.push(at(labelend, bv));
      v = at(endpoint, at(labelend, bv));
      bv = at(inblossom, v);
    }
    path.push(bb);
    path.reverse();
    endps.reverse();
    endps.push(2 * k);
    // From the edge's end w, back to the base.
    while (bw !== bb) {
      blossomparent[bw] = b;
      path.push(bw);
      endps.push(at(labelend, bw) ^ 1);
      w = at(endpoint, at(labelend, bw));
      bw = at(inblossom, w);
    }
    label[b] = 1;
    labelend[b] = at(labelend, bb);
    dualvar[b] = 0;
    // Relabel the vertices; a former T-vertex is now an S-vertex, to be scanned.
    for (const leaf of blossomLeaves(b)) {
      if (at(label, at(inblossom, leaf)) === 2) queue.push(leaf);
      inblossom[leaf] = b;
    }
    // The least-slack edge from the new blossom to each other S-blossom.
    const bestedgeto = Array<number>(2 * nvertex).fill(-1);
    for (const child of path) {
      const lists = at(blossombestedges, child)
        ? [at(blossombestedges, child) ?? []]
        : blossomLeaves(child).map((leaf) => at(neighbend, leaf).map((p) => p >> 1));
      for (const list of lists) {
        for (const edge of list) {
          const [i, j] = at(edges, edge);
          const bj: number = at(inblossom, at(inblossom, j) === b ? i : j);
          if (
            bj !== b &&
            at(label, bj) === 1 &&
            (at(bestedgeto, bj) === -1 || slack(edge) < slack(at(bestedgeto, bj)))
          ) {
            bestedgeto[bj] = edge;
          }
        }
      }
      blossombestedges[child] = null;
      bestedge[child] = -1;
    }
    const best = bestedgeto.filter((edge) => edge !== -1);
    blossombestedges[b] = best;
    bestedge[b] = -1;
    for (const edge of best) {
      if (at(bestedge, b) === -1 || slack(edge) < slack(at(bestedge, b))) bestedge[b] = edge;
    }
  }

  /** Expands blossom b; at the end of a stage, its sub-blossoms with zero dual too. */
  function expandBlossom(b: number, endstage: boolean): void {
    const childs = childsOf(b);
    for (const s of childs) {
      blossomparent[s] = -1;
      if (s < nvertex) inblossom[s] = s;
      else if (endstage && at(dualvar, s) === 0) expandBlossom(s, endstage);
      else for (const leaf of blossomLeaves(s)) inblossom[leaf] = s;
    }
    // A T-blossom expanded mid-stage: relabel its children along the path through it.
    if (!endstage && at(label, b) === 2) {
      const endps = endpsOf(b);
      const entrychild = at(inblossom, at(endpoint, at(labelend, b) ^ 1));
      let j = childs.indexOf(entrychild);
      let jstep: number;
      let endptrick: number;
      if (j & 1) {
        // Odd: go forward and wrap.
        j -= childs.length;
        jstep = 1;
        endptrick = 0;
      } else {
        // Even: go backward.
        jstep = -1;
        endptrick = 1;
      }
      let p = at(labelend, b);
      while (j !== 0) {
        label[at(endpoint, p ^ 1)] = 0;
        label[at(endpoint, at(endps, j - endptrick) ^ endptrick ^ 1)] = 0;
        assignLabel(at(endpoint, p ^ 1), 2, p);
        allowedge[at(endps, j - endptrick) >> 1] = true;
        j += jstep;
        p = at(endps, j - endptrick) ^ endptrick;
        allowedge[p >> 1] = true;
        j += jstep;
      }
      // The child at the base becomes a T-blossom, without its mate becoming an S-blossom.
      let bv = at(childs, j);
      label[at(endpoint, p ^ 1)] = label[bv] = 2;
      labelend[at(endpoint, p ^ 1)] = labelend[bv] = p;
      bestedge[bv] = -1;
      j += jstep;
      // The children off the path: a reachable one keeps a T-label on its reached vertex.
      while (at(childs, j) !== entrychild) {
        bv = at(childs, j);
        if (at(label, bv) !== 1) {
          const leaves = blossomLeaves(bv);
          const v = leaves.find((leaf) => at(label, leaf) !== 0) ?? at(leaves, -1);
          if (at(label, v) !== 0) {
            label[v] = 0;
            label[at(endpoint, at(mate, at(blossombase, bv)))] = 0;
            assignLabel(v, 2, at(labelend, v));
          }
        }
        j += jstep;
      }
    }
    label[b] = labelend[b] = -1;
    blossomchilds[b] = blossomendps[b] = null;
    blossombase[b] = -1;
    blossombestedges[b] = null;
    bestedge[b] = -1;
    unusedblossoms.push(b);
  }

  /** Swaps matched and unmatched edges along the path through blossom b from vertex v to its base. */
  function augmentBlossom(b: number, v: number): void {
    // The child of b that holds v.
    let t = v;
    while (at(blossomparent, t) !== b) t = at(blossomparent, t);
    if (t >= nvertex) augmentBlossom(t, v);
    const childs = childsOf(b);
    const endps = endpsOf(b);
    const i = childs.indexOf(t);
    let j = i;
    let jstep: number;
    let endptrick: number;
    if (i & 1) {
      j -= childs.length;
      jstep = 1;
      endptrick = 0;
    } else {
      jstep = -1;
      endptrick = 1;
    }
    while (j !== 0) {
      j += jstep;
      t = at(childs, j);
      const p = at(endps, j - endptrick) ^ endptrick;
      if (t >= nvertex) augmentBlossom(t, at(endpoint, p));
      j += jstep;
      t = at(childs, j);
      if (t >= nvertex) augmentBlossom(t, at(endpoint, p ^ 1));
      mate[at(endpoint, p)] = p ^ 1;
      mate[at(endpoint, p ^ 1)] = p;
    }
    // Rotate the children so that the new base is first.
    blossomchilds[b] = [...childs.slice(i), ...childs.slice(0, i)];
    blossomendps[b] = [...endps.slice(i), ...endps.slice(0, i)];
    blossombase[b] = at(blossombase, at(childsOf(b), 0));
  }

  /** Swaps matched and unmatched edges along the augmenting path through edge k. */
  function augmentMatching(k: number): void {
    const [v, w] = at(edges, k);
    for (let [s, p] of [
      [v, 2 * k + 1],
      [w, 2 * k],
    ] as const as [number, number][]) {
      for (;;) {
        const bs = at(inblossom, s);
        if (bs >= nvertex) augmentBlossom(bs, s);
        mate[s] = p;
        // The base of a free blossom: the path ends here.
        if (at(labelend, bs) === -1) break;
        const t = at(endpoint, at(labelend, bs));
        const bt = at(inblossom, t);
        s = at(endpoint, at(labelend, bt));
        const j = at(endpoint, at(labelend, bt) ^ 1);
        if (bt >= nvertex) augmentBlossom(bt, j);
        mate[j] = at(labelend, bt);
        p = at(labelend, bt) ^ 1;
      }
    }
  }

  // Each stage augments the matching by one edge, or ends the search.
  for (let stage = 0; stage < nvertex; stage++) {
    label.fill(0);
    bestedge.fill(-1);
    blossombestedges.fill(null, nvertex);
    allowedge.fill(false);
    queue = [];
    for (let v = 0; v < nvertex; v++) {
      if (at(mate, v) === -1 && at(label, at(inblossom, v)) === 0) assignLabel(v, 1, -1);
    }

    let augmented = false;
    for (;;) {
      // Grow the forest from S-vertices until it augments or no edge is tight.
      while (queue.length > 0 && !augmented) {
        const v = queue.pop() ?? -1;
        for (const p of at(neighbend, v)) {
          const k = p >> 1;
          const w = at(endpoint, p);
          if (at(inblossom, v) === at(inblossom, w)) continue;
          let kslack = 0;
          if (!at(allowedge, k)) {
            kslack = slack(k);
            if (kslack <= 0) allowedge[k] = true;
          }
          if (at(allowedge, k)) {
            if (at(label, at(inblossom, w)) === 0) {
              // w is free: label it T and its mate S.
              assignLabel(w, 2, p ^ 1);
            } else if (at(label, at(inblossom, w)) === 1) {
              // Two S-vertices: a blossom or an augmenting path.
              const base = scanBlossom(v, w);
              if (base >= 0) {
                addBlossom(base, k);
              } else {
                augmentMatching(k);
                augmented = true;
                break;
              }
            } else if (at(label, w) === 0) {
              // w is inside a T-blossom and not yet reached: keep how it was.
              label[w] = 2;
              labelend[w] = p ^ 1;
            }
          } else if (at(label, at(inblossom, w)) === 1) {
            const b = at(inblossom, v);
            if (at(bestedge, b) === -1 || kslack < slack(at(bestedge, b))) bestedge[b] = k;
          } else if (at(label, w) === 0) {
            if (at(bestedge, w) === -1 || kslack < slack(at(bestedge, w))) bestedge[w] = k;
          }
        }
      }
      if (augmented) break;

      // No tight edge is left: change the duals by the least delta that makes one.
      let deltatype = -1;
      let delta = 0;
      let deltaedge = -1;
      let deltablossom = -1;
      if (!maxCardinality) {
        // Type 1: the least dual of a single vertex.
        deltatype = 1;
        delta = Math.min(...dualvar.slice(0, nvertex));
      }
      for (let v = 0; v < nvertex; v++) {
        // Type 2: the least slack of an edge from a free vertex to an S-vertex.
        if (at(label, at(inblossom, v)) === 0 && at(bestedge, v) !== -1) {
          const d = slack(at(bestedge, v));
          if (deltatype === -1 || d < delta) {
            delta = d;
            deltatype = 2;
            deltaedge = at(bestedge, v);
          }
        }
      }
      for (let b = 0; b < 2 * nvertex; b++) {
        // Type 3: half the least slack of an edge between two S-blossoms.
        if (at(blossomparent, b) === -1 && at(label, b) === 1 && at(bestedge, b) !== -1) {
          const d = slack(at(bestedge, b)) / 2;
          if (deltatype === -1 || d < delta) {
            delta = d;
            deltatype = 3;
            deltaedge = at(bestedge, b);
          }
        }
      }
      for (let b = nvertex; b < 2 * nvertex; b++) {
        // Type 4: the least dual of a T-blossom.
        if (
          at(blossombase, b) >= 0 &&
          at(blossomparent, b) === -1 &&
          at(label, b) === 2 &&
          (deltatype === -1 || at(dualvar, b) < delta)
        ) {
          delta = at(dualvar, b);
          deltatype = 4;
          deltablossom = b;
        }
      }
      if (deltatype === -1) {
        // With maximum cardinality and no further improvement: one last change, then stop.
        deltatype = 1;
        delta = Math.max(0, Math.min(...dualvar.slice(0, nvertex)));
      }

      for (let v = 0; v < nvertex; v++) {
        const vertexLabel = at(label, at(inblossom, v));
        if (vertexLabel === 1) dualvar[v] = at(dualvar, v) - delta;
        else if (vertexLabel === 2) dualvar[v] = at(dualvar, v) + delta;
      }
      for (let b = nvertex; b < 2 * nvertex; b++) {
        if (at(blossombase, b) >= 0 && at(blossomparent, b) === -1) {
          if (at(label, b) === 1) dualvar[b] = at(dualvar, b) + delta;
          else if (at(label, b) === 2) dualvar[b] = at(dualvar, b) - delta;
        }
      }

      if (deltatype === 1) break;
      if (deltatype === 2) {
        allowedge[deltaedge] = true;
        const [i, j] = at(edges, deltaedge);
        queue.push(at(label, at(inblossom, i)) === 0 ? j : i);
      } else if (deltatype === 3) {
        allowedge[deltaedge] = true;
        queue.push(at(edges, deltaedge)[0]);
      } else {
        expandBlossom(deltablossom, false);
      }
    }

    // The matching is as large as it gets.
    if (!augmented) break;

    // End of a stage: expand the S-blossoms whose dual is zero.
    for (let b = nvertex; b < 2 * nvertex; b++) {
      if (
        at(blossomparent, b) === -1 &&
        at(blossombase, b) >= 0 &&
        at(label, b) === 1 &&
        at(dualvar, b) === 0
      ) {
        expandBlossom(b, true);
      }
    }
  }

  // From the remote ends of matched edges to the vertices themselves.
  return mate.map((p) => (p >= 0 ? at(endpoint, p) : -1));
}
