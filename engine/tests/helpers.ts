import { expect } from "vitest";
import { apply, createGame, RuleError } from "../src/index";
import type {
  Command,
  Direction,
  GameState,
  Placement,
  Side,
  Tile,
  UnitState,
  UnitType,
} from "../src/index";

export type Patch = Record<string, Partial<UnitState>>;

/** A position: a game as createGame makes it, then edited. The fixtures use the same shape. */
export interface Setup {
  north: Placement[];
  south: Placement[];
  first: Side;
  patch?: Patch;
  clearWaits?: boolean;
}

/** One unit of an arena: its type, the tile it stands on, and any other fields to set. */
export type Piece = [type: UnitType, x: number, y: number, fields?: Partial<UnitState>];

/** A knight far from the middle, so that its side keeps a mobile unit it can command. */
export const NORTH_SPARE: Piece = ["knight", 8, 0];
export const SOUTH_SPARE: Piece = ["knight", 2, 10];

/** The nineteen unit types of section 9, in the stats table's order. */
export const TYPES: UnitType[] = [
  "knight",
  "scout",
  "assassin",
  "cleric",
  "pyromancer",
  "enchantress",
  "dragonspeaker-mage",
  "dark-magic-witch",
  "lightning-ward",
  "barrier-ward",
  "mud-golem",
  "golem-ambusher",
  "frost-golem",
  "stone-golem",
  "dragon-tyrant",
  "berserker",
  "beast-rider",
  "poison-wisp",
  "furgon",
];

/** Rule 2.7, as the north side places it. */
export const DEFAULT_TEAM: Placement[] = [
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

export function unit(state: GameState, id: string): UnitState {
  const found = state.units.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no unit ${id}`);
  return found;
}

export function has(state: GameState, id: string): boolean {
  return state.units.some((candidate) => candidate.id === id);
}

export function shrubTiles(state: GameState): Tile[] {
  return state.units.filter((each) => each.type === "shrub").map(({ x, y }) => ({ x, y }));
}

/** The ids a unit's focus holds, sorted, or none when it is not focusing. */
export function holds(state: GameState, id: string): string[] {
  return [...(unit(state, id).focus?.targets ?? [])].sort();
}

export function patched(state: GameState, patch: Patch): GameState {
  const next = structuredClone(state);
  for (const [id, fields] of Object.entries(patch)) Object.assign(unit(next, id), fields);
  return next;
}

/** Clears the waits first, so that a patch can still set one. */
export function position(setup: Setup): GameState {
  const { north, south, first } = setup;
  const state = structuredClone(createGame({ north, south, first }));
  if (setup.clearWaits) for (const each of state.units) each.wait = 0;
  return patched(state, setup.patch ?? {});
}

/** A legal formation of these types, on rows 0 and 1. */
export function formation(types: UnitType[]): Placement[] {
  return types.map((type, index) => ({ type, x: 2 + (index % 7), y: Math.floor(index / 7) }));
}

function placed(pieces: Piece[], prefix: string): Patch {
  const patch: Patch = {};
  pieces.forEach(([, x, y, fields], index) => {
    patch[`${prefix}${index + 1}`] = { x, y, ...fields };
  });
  return patch;
}

/** A position with every unit on the tile given, in real board coordinates, and no waits. */
export function arena(north: Piece[], south: Piece[], first: Side = "north"): GameState {
  return position({
    north: formation(north.map(([type]) => type)),
    south: formation(south.map(([type]) => type)),
    first,
    clearWaits: true,
    patch: { ...placed(north, "n"), ...placed(south, "s") },
  });
}

export const pass: Command = { type: "pass" };

export const timeout: Command = { type: "timeout" };

export function move(unit: string, x: number, y: number): Command {
  return { type: "move", unit, to: { x, y } };
}

/** An attack with no choice of target is aimed at the attacker's own tile. */
export function attack(unit: string, x: number, y: number): Command {
  return { type: "attack", unit, target: { x, y } };
}

export function special(unit: string): Command {
  return { type: "special", unit };
}

export function face(unit: string, direction: Direction): Command {
  return { type: "face", unit, direction };
}

/** Applies commands that need no block draw. */
export function play(state: GameState, ...commands: Command[]): GameState {
  return commands.reduce((current, command) => apply(current, command).state, state);
}

/** Applies one command, which must draw exactly these numbers, in this order. */
export function playRolls(state: GameState, command: Command, ...draws: number[]): GameState {
  const left = [...draws];
  const applied = apply(state, command, () => {
    const next = left.shift();
    if (next === undefined) throw new Error("the engine drew more numbers than the test gave");
    return next;
  });
  expect(left).toEqual([]);
  return applied.state;
}

/** Expects a RuleError, and that it names this rule when one is given. */
export function expectRefused(act: () => unknown, rule?: string): void {
  expect(act).toThrowError(RuleError);
  if (rule !== undefined) expect(act).toThrowError(expect.objectContaining({ rule }));
}

export function tiles(...pairs: [number, number][]): Tile[] {
  return pairs.map(([x, y]) => ({ x, y }));
}

/** Every grid point whose distance from the center is between least and most. */
export function ring(cx: number, cy: number, least: number, most: number): Tile[] {
  const found: Tile[] = [];
  for (let x = cx - most; x <= cx + most; x++) {
    for (let y = cy - most; y <= cy + most; y++) {
      const far = Math.abs(x - cx) + Math.abs(y - cy);
      if (far >= least && far <= most) found.push({ x, y });
    }
  }
  return found;
}

function inOrder(list: Tile[]): Tile[] {
  return [...list].sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Expects the same tiles, in any order. */
export function expectTiles(actual: Tile[], expected: Tile[]): void {
  expect(inOrder(actual)).toEqual(inOrder(expected));
}
