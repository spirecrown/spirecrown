import { apply, createGame, distance, RuleError } from "@spirecrown/engine";
import type { GameState, Placement, Side } from "@spirecrown/engine";
import { rollAt } from "../src/index";
import type { Played, PlayerCommand, Setup } from "../src/index";

/** Rule 2.7, as the north side places it: its seventh unit, the knight n7, can move at once. */
export const TEAM: Placement[] = [
  { type: "cleric", x: 5, y: 0 },
  { type: "dark-magic-witch", x: 2, y: 1 },
  { type: "pyromancer", x: 3, y: 1 },
  { type: "pyromancer", x: 7, y: 1 },
  { type: "enchantress", x: 8, y: 1 },
  { type: "assassin", x: 1, y: 2 },
  { type: "knight", x: 4, y: 2 },
  { type: "knight", x: 5, y: 2 },
  { type: "knight", x: 6, y: 2 },
  { type: "scout", x: 9, y: 2 },
];

/** One knight a side, two tiles apart, so that a game of them soon has attacks and draws. */
/** A seat token as newSeatToken draws one. */
export const TOKEN = "q3Zc8xN1Rw7pLk2mTz9bAA";

export const DUEL: Placement[] = [{ type: "knight", x: 5, y: 4 }];

/** A command a player may send that needs no side: every player command but a surrender. */
export type Play = Exclude<PlayerCommand, { type: "surrender" }>;

export function other(side: Side): Side {
  return side === "north" ? "south" : "north";
}

export function setupOf(north: Placement[], south: Placement[], first: Side = "north"): Setup {
  return { north, south, first };
}

/** A legal first command of TEAM: the knight n7 (or s7) steps one tile forward. */
export function opening(side: Side): Play {
  return side === "north"
    ? { type: "move", unit: "n7", to: { x: 4, y: 3 } }
    : { type: "move", unit: "s7", to: { x: 6, y: 7 } };
}

/** A turn of the DUEL: the knight steps next to the other and attacks it, which draws a roll. */
export function duelRound(side: Side): Play[] {
  const north = side === "north";
  const unit = north ? "n1" : "s1";
  return [
    { type: "move", unit, to: { x: 5, y: 5 } },
    { type: "attack", unit, target: north ? { x: 5, y: 6 } : { x: 5, y: 4 } },
  ];
}

/** A seeded generator of numbers in [0, 1). */
export function lcg(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function pick<T>(items: T[], random: () => number): T {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error("nothing to pick from");
  return item;
}

/** A plausible command for the side to move, leaning toward the nearest enemy; the rules may still refuse it. */
export function candidate(state: GameState, random: () => number): Play {
  const mine = state.units.filter((unit) => unit.side === state.toMove && unit.type !== "shrub");
  const unit = pick(mine, random);
  const foes = state.units.filter((each) => each.side !== unit.side && each.type !== "shrub");
  const near = foes.sort((a, b) => distance(unit, a) - distance(unit, b))[0];
  const toward: [number, number][] = [];
  if (near && near.x !== unit.x) toward.push([Math.sign(near.x - unit.x), 0]);
  if (near && near.y !== unit.y) toward.push([0, Math.sign(near.y - unit.y)]);
  const around: [number, number][] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  const [dx, dy] = pick(random() < 0.8 && toward.length > 0 ? toward : around, random);
  const tile = { x: unit.x + dx, y: unit.y + dy };
  const kind = random();
  if (kind < 0.4) return { type: "move", unit: unit.id, to: tile };
  if (kind < 0.8) return { type: "attack", unit: unit.id, target: tile };
  if (kind < 0.9) {
    return { type: "face", unit: unit.id, direction: pick(["N", "E", "S", "W"] as const, random) };
  }
  return { type: "pass" };
}

/** Plays random legal commands locally, drawing from rollAt(seed, i), and records them. */
export function playLocal(setup: Setup, seed: string, count: number) {
  const random = lcg(1);
  const record: Played[] = [];
  let state = createGame(setup);
  let drawn = 0;
  while (record.length < count && !state.result) {
    const command = candidate(state, random);
    const rolls: number[] = [];
    try {
      const applied = apply(state, command, () => {
        const roll = rollAt(seed, drawn + rolls.length);
        rolls.push(roll);
        return roll;
      });
      record.push({ by: state.toMove, command, rolls });
      drawn += rolls.length;
      state = applied.state;
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
    }
  }
  return { record, state };
}
