import * as wasm from "#wasm";
import type {
  Abilities,
  Applied,
  Command,
  ComputerTeam,
  Effects,
  Forecast,
  GameState,
  Level,
  Outcome,
  Placement,
  Side,
  Summary,
  Tile,
  UnitState,
  UnitStats,
  UnitTraits,
  UnitType,
} from "#wasm";
import { RuleError } from "./error";

// The rules live in crates/spirecrown-engine; this is their WebAssembly build, through
// crates/spirecrown-wasm. `#wasm` resolves to the loader for the host, which has compiled and
// started the module by the time this runs, so every function here is synchronous.

export type {
  Abilities,
  Acted,
  Applied,
  Approach,
  AttackKind,
  Command,
  ComputerTeam,
  Direction,
  Effects,
  Focus,
  FocusKind,
  Forecast,
  GameEvent,
  GameState,
  Guard,
  Harm,
  Level,
  NoBlock,
  PerSide,
  Placement,
  Result,
  Side,
  Summary,
  Tile,
  Totals,
  TurnNotes,
  UnitState,
  UnitStats,
  UnitTraits,
  UnitType,
} from "#wasm";
export { RuleError };

/** Draws one number, uniform from 0 up to but not including 100 (rule 5.15). */
export type Roll = () => number;

/** The value, or a RuleError thrown for the rule the engine refused under. */
function settled<T>(outcome: Outcome<T>): T {
  if ("refused" in outcome) throw new RuleError(outcome.refused);
  return outcome.ok;
}

/** Section 9's stats table. */
export const UNITS: Record<UnitType, UnitStats> = wasm.units();
/** Rules 3.12 and 4.4 for each unit type. */
export const TRAITS: Record<UnitType, UnitTraits> = wasm.traits();
/** Rule 2.7, as the north side places it. */
export const DEFAULT_TEAM: Placement[] = wasm.defaultTeam();
/** The computer's prepared teams, as North places them, each with the levels that field it. */
export const COMPUTER_TEAMS: ComputerTeam[] = wasm.computerTeams();
/** Rule 2.1: the places a team has. */
export const TEAM_PLACES: number = wasm.teamPlaces();
/** The rules a recorded game was played under; raised whenever a record could replay differently. */
export const RULES_VERSION: number = wasm.rulesVersion();

/** A new game, with the first turn passed by itself if rule 3.11 says so. */
export function createGame(setup: {
  north: Placement[];
  south: Placement[];
  first: Side;
}): GameState {
  return settled(wasm.createGame(setup));
}

/**
 * Applies one command to a copy of the state. Throws RuleError when the rules refuse it. `roll`
 * is called once per block draw; an error it throws stops the command and is thrown on.
 */
export function apply(state: GameState, command: Command, roll?: Roll): Applied {
  return settled(wasm.apply(state, command, roll));
}

/**
 * The computer opponent's next command for the side to move. Its draws come from `seed`, any
 * number. Hard searches deeper within a fixed count of positions, and, given `thinkMs`, stops
 * deepening once that many milliseconds have passed; without it the same seed always gives the
 * same command.
 */
export function chooseCommand(
  state: GameState,
  options: { level: Level; seed: number; thinkMs?: number },
): Command {
  return settled(wasm.chooseCommand(state, options));
}

/** Which kinds of command the unit can be given now, each as `apply` would judge it. */
export function abilities(state: GameState, unit: string): Abilities {
  return settled(wasm.abilities(state, unit));
}

/** The numbers of the rules a formation breaks, in order; none if it is legal. */
export function validateTeam(formation: Placement[]): string[] {
  return wasm.validateTeam(formation);
}

/** Rule 2.2: the places a unit of this type takes. */
export function placesFor(type: UnitType): number {
  return wasm.placesFor(type);
}

/** Rules 2.1 and 2.2: the places a formation takes. */
export function placesUsed(formation: Placement[]): number {
  return wasm.placesUsed(formation);
}

/** Rule 2.5: the most of this type a team may field, or null when only the places cap it. */
export function unitLimit(type: UnitType): number | null {
  return wasm.unitLimit(type);
}

/** Rule 1.5: the 49 tiles of rows 0 to 4 a formation stands on, row by row. */
export function formationTiles(): Tile[] {
  return wasm.formationTiles();
}

/** The rule that adding one more `type` would break ("2.1" or "2.5"), or null if it fits. */
export function addBlocker(formation: Placement[], type: UnitType): string | null {
  return wasm.addBlocker(formation, type);
}

/** Rule 1.1: every tile of the board, row by row. */
export function boardTiles(): Tile[] {
  return wasm.boardTiles();
}

/** Rule 1.1: an 11 by 11 grid with three tiles cut from each corner. Only whole numbers name tiles. */
export function isTile(x: number, y: number): boolean {
  return wasm.isTile(x, y);
}

/** The number of steps between two tiles, along rows and columns. */
export function distance(a: Tile, b: Tile): number {
  return wasm.distance(a, b);
}

/** Rules 4.1 to 4.6: the empty tiles the unit can end a move on. */
export function movableTiles(state: GameState, unit: string): Tile[] {
  return settled(wasm.movableTiles(state, unit));
}

/** Rule 5.1: the tiles the unit's ordinary attack can be aimed at. */
export function attackableTiles(state: GameState, unit: string): Tile[] {
  return settled(wasm.attackableTiles(state, unit));
}

/** The tiles an attack by the unit aimed at `aimed` covers, nearest first. */
export function attackArea(state: GameState, unit: string, aimed: Tile): Tile[] {
  return settled(wasm.attackArea(state, unit, aimed));
}

/** Whether the unit's attack has no choice of target: it is aimed at the unit's own tile. */
export function aimsAtSelf(state: GameState, unit: string): boolean {
  return settled(wasm.aimsAtSelf(state, unit));
}

/** Rule 5.21 for every unit an attack by the unit aimed at `aimed` would touch, nearest first. */
export function forecast(state: GameState, unit: string, aimed: Tile): Forecast[] {
  return settled(wasm.forecast(state, unit, aimed));
}

/** Rule 5.21: the chance in 100 that the attacker's ordinary attack takes effect on the target. */
export function hitChance(state: GameState, attacker: string, target: string): number {
  return settled(wasm.hitChance(state, attacker, target));
}

/** Rule 5.21: the damage the attacker's ordinary attack does to the target if it hits. */
export function damage(state: GameState, attacker: string, target: string): number {
  return settled(wasm.damage(state, attacker, target));
}

/** Whether the unit can make its special attack now. */
export function canSpecial(state: GameState, unit: string): boolean {
  return settled(wasm.canSpecial(state, unit));
}

/** Every unit's effects in each state asked about, by unit id. */
const effectsIn = new WeakMap<GameState, Map<string, Effects>>();

/**
 * A unit's status effects, worked out from every focus on the board. A board drawn asks for each
 * unit's, and the rules read the whole state on every call, so the first call for a state works
 * out every unit's at once and the rest are looked up. A state is never changed once made, so
 * what was worked out for it stays right.
 */
export function effects(state: GameState, unit: string): Effects {
  let all = effectsIn.get(state);
  if (!all) {
    all = new Map(settled(wasm.allEffects(state)));
    effectsIn.set(state, all);
  }
  // A unit not on the board is refused by the rules, as before.
  return all.get(unit) ?? settled(wasm.effects(state, unit));
}

/**
 * Adds one command, applied to `before` with the block draws `rolls`, to a game's summary; null
 * starts a new one. The engine applies the command again with those draws, so it throws as
 * `apply` would for a command that `before` refuses or that needs a draw `rolls` lacks.
 */
export function tally(
  summary: Summary | null,
  before: GameState,
  command: Command,
  rolls: number[],
): Summary {
  return settled(wasm.tally(summary, before, command, rolls));
}

/** Rules 3.14 to 3.16: the turn's limit in seconds. */
export function turnTimeLimit(state: GameState): number {
  return wasm.turnTimeLimit(state);
}

/** Both sides, North first. */
export const SIDES: readonly Side[] = ["north", "south"];

/** The side across the board from `side`. */
export function otherSide(side: Side): Side {
  return side === "north" ? "south" : "north";
}

/** The unit with the id `id` in the state, or undefined for none or no id. */
export function unitIn(state: GameState, id: string | null): UnitState | undefined {
  return state.units.find((unit) => unit.id === id);
}
