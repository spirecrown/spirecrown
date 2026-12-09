import { aimsAtSelf, attackableTiles, attackBarred, damage, forecast, hitChance } from "./attacks";
import { DIRECTIONS, distance, findUnit } from "./board";
import { isReady } from "./effects";
import { RuleError } from "./error";
import { movableTiles } from "./movement";
import { apply, canSpecial } from "./turn";
import type {
  Applied,
  Command,
  Direction,
  GameState,
  Roll,
  Side,
  Tile,
  UnitState,
  UnitType,
} from "./types";
import { ATTACKS, dealsDamage, isMobile, UNITS } from "./units";

export type Level = "easy" | "normal" | "hard";

/**
 * The block draws every attack is tried with, one from the middle of each fifth of rule 5.15's
 * range, so that each candidate meets the same luck.
 */
const DRAWS = [10, 30, 50, 70, 90];

// Worth units: Normal (15) strays among near-equal plans; Easy (60) often lets a 100-worth hit go.
const TEMPERATURE: Record<Exclude<Level, "hard">, number> = { normal: 15, easy: 60 };

// Our threats count a tenth: the enemy moves first and can step away, and more slowed Hard's wins.
const OFFENSE = 0.1;

// Worth per tile short of striking range: it settles idle moves and never outweighs a hit.
const PULL = 2;

// A won game scores above every position still in play, and a lost one below them all.
const WIN = 1_000_000;

interface Search {
  side: Side;
  level: Level;
  /**
   * Where the enemy units stood when the search began. They cannot move during the turn, so the
   * pull aims at these tiles, and a kill never leaves the pull aiming farther away.
   */
  targets: Tile[];
}

/** A first command and the expected score of the best plan that starts with it. */
interface Choice {
  command: Command;
  value: number;
}

/**
 * A unit type's value, from the stats table: Hit Points times Power, Armor, half the Block, and
 * 10, over Recovery plus 1, so a unit that acts more often is worth more. A Shrub is worth 0.
 */
export function worth(type: UnitType): number {
  const { hp, power, armor, blocking, recovery } = UNITS[type];
  return (hp * (power + armor + blocking / 2 + 10)) / (recovery + 1);
}

/** Worth scaled from half, at no Hit Points, to all of it at full health. */
function material(type: UnitType, hp: number): number {
  const full = UNITS[type].hp;
  return full === 0 ? 0 : (worth(type) * (1 + hp / full)) / 2;
}

/** The material a unit loses to a hit of this much damage, all of it if the hit destroys it. */
function loss(unit: UnitState, amount: number): number {
  const left = unit.hp > amount ? material(unit.type, unit.hp - amount) : 0;
  return material(unit.type, unit.hp) - left;
}

/** How far from its own tile a unit's ordinary attack can touch, by section 9's attacks table. */
function reach(type: UnitType): number {
  const attack = ATTACKS[type];
  if (!attack) return 0;
  const { aim, area } = attack;
  const aimed = aim === "self" ? 0 : aim === "line" ? 1 : aim.most;
  if (area.shape === "cross") return aimed + 1;
  if (area.shape === "around" || area.shape === "star") return area.reach;
  if (area.shape === "line") return area.length;
  return aimed;
}

/** How many tiles the target stands beyond what the attacker could strike next turn. */
function gap(attacker: UnitState, target: Tile): number {
  return distance(attacker, target) - UNITS[attacker.type].movement - reach(attacker.type);
}

function inReach(attacker: UnitState, target: UnitState): boolean {
  return gap(attacker, target) <= 0;
}

/** Whether the unit can deal damage on its side's next turn. */
function canStrike(state: GameState, unit: UnitState): boolean {
  return dealsDamage(unit.type) && isReady(state, unit);
}

/** The expected material the attacker's ordinary attack would take from the target, from here. */
function threat(state: GameState, attacker: UnitState, target: UnitState): number {
  const chance = hitChance(state, attacker.id, target.id) / 100;
  return chance * loss(target, damage(state, attacker.id, target.id));
}

/** The expected material the most dangerous enemy that can strike next turn could take. */
function exposure(state: GameState, unit: UnitState, enemies: UnitState[]): number {
  const dangers = enemies.filter((enemy) => canStrike(state, enemy) && inReach(enemy, unit));
  return Math.max(0, ...dangers.map((enemy) => threat(state, enemy, unit)));
}

/**
 * What the unit threatens: the most it could take from an enemy in reach once it is ready, or, for
 * a unit that deals damage with no enemy in reach, a small pull toward striking range of one.
 */
function pressure(
  state: GameState,
  unit: UnitState,
  enemies: UnitState[],
  targets: Tile[],
): number {
  if (!dealsDamage(unit.type)) return 0;
  const near = enemies.filter((enemy) => inReach(unit, enemy));
  if (near.length === 0) {
    return -PULL * Math.max(0, Math.min(...targets.map((target) => gap(unit, target))));
  }
  if (!isReady(state, unit)) return 0;
  return OFFENSE * Math.max(...near.map((enemy) => threat(state, unit, enemy)));
}

/**
 * The position at a turn's end from the searching side's view: material on each side, what its
 * units threaten, and less the exposure of its units, which the other side moves next to exploit.
 * Easy ignores exposure.
 */
function score({ side, level, targets }: Search, state: GameState): number {
  const { result } = state;
  if (result?.kind === "win") return result.winner === side ? WIN : -WIN;
  const enemies = state.units.filter((unit) => unit.side !== side && unit.type !== "shrub");
  let balance = 0;
  let standing = 0;
  for (const unit of state.units) {
    const value = material(unit.type, unit.hp);
    if (unit.side === side) {
      const guard = level === "easy" ? 0 : exposure(state, unit, enemies);
      balance += value;
      standing += pressure(state, unit, enemies, targets) - guard;
    } else {
      balance -= value;
    }
  }
  // A draw gives up the material lead or deficit and nothing else, so only material decides
  // between drawing and playing on.
  return result ? standing : balance + standing;
}

/** What the command does, or null when the rules refuse it. */
function attempt(state: GameState, command: Command, roll?: Roll): Applied | null {
  try {
    return apply(state, command, roll);
  } catch (error) {
    if (error instanceof RuleError) return null;
    throw error;
  }
}

/**
 * The best the unit that has acted can still do this turn. It can always face, which ends the
 * turn as passing would, so passing is not tried again.
 */
function best(search: Search, state: GameState, id: string): number {
  const found = unitChoices(search, state, findUnit(state, id));
  return Math.max(...found.map(({ value }) => value));
}

/** A finished turn is scored; otherwise the unit that acted goes on with its best plan. */
function onward(search: Search, before: GameState, after: GameState, id: string): number {
  const over = after.result !== null || after.turn !== before.turn;
  return over ? score(search, after) : best(search, after, id);
}

/**
 * Facing ends the turn and changes nothing but the unit's own exposure, so the other three ways
 * are tried on copies, each scored by how much that exposure changes.
 */
function facing(search: Search, state: GameState, unit: UnitState): Choice | null {
  const face = (direction: Direction): Command => ({ type: "face", unit: unit.id, direction });
  const current = unit.facing ?? "N";
  const ended = attempt(state, face(current))?.state;
  if (!ended) return null;
  let chosen: Choice = { command: face(current), value: score(search, ended) };
  if (search.level === "easy" || ended.result) return chosen;
  const held = findUnit(ended, unit.id);
  const enemies = ended.units.filter((each) => each.side !== unit.side && each.type !== "shrub");
  const base = chosen.value + exposure(ended, held, enemies);
  for (const direction of DIRECTIONS.filter((way) => way !== current)) {
    const turned = { ...held, facing: direction };
    const units = ended.units.map((each) => (each === held ? turned : each));
    const value = base - exposure({ ...ended, units }, turned, enemies);
    if (value > chosen.value) chosen = { command: face(direction), value };
  }
  return chosen;
}

/**
 * An attack's value, averaged over the fixed draws. Draws that leave the same units blocking
 * leave the same position, so each distinct outcome is searched once.
 */
function attackValue(search: Search, state: GameState, command: Command, id: string): number {
  const outcomes = new Map<string, { after: GameState; count: number }>();
  for (const draw of DRAWS) {
    const applied = attempt(state, command, () => draw);
    if (!applied) return -Infinity;
    const blocked = applied.events.flatMap((event) => (event.type === "block" ? event.unit : []));
    const key = blocked.join();
    const seen = outcomes.get(key);
    if (seen) seen.count += 1;
    else outcomes.set(key, { after: applied.state, count: 1 });
  }
  const total = [...outcomes.values()].reduce(
    (sum, { after, count }) => sum + count * onward(search, state, after, id),
    0,
  );
  return total / DRAWS.length;
}

/**
 * Whether an attack aimed here could change the score: it reaches an enemy, heals a friend, or
 * shields one with a Barrier or Armor. The rest only waste the unit's attack.
 */
function useful(state: GameState, unit: UnitState, target: Tile): boolean {
  const shields = ["barrier", "armor"].includes(ATTACKS[unit.type]?.focus ?? "");
  return forecast(state, unit.id, target).some(({ unit: id, heal }) => {
    const reached = findUnit(state, id);
    if (reached.side !== unit.side) return reached.type !== "shrub";
    return heal > 0 || shields;
  });
}

/** Every first command for the unit (rule 3.3), each with the value of its best plan. */
function unitChoices(search: Search, state: GameState, unit: UnitState): Choice[] {
  const found: Choice[] = [];
  const add = (command: Command, value: number) => {
    if (value > -Infinity) found.push({ command, value });
  };
  if (isMobile(unit.type)) {
    const face = facing(search, state, unit);
    if (face) found.push(face);
  }
  if (!state.acted?.moved) {
    for (const to of movableTiles(state, unit.id)) {
      const command: Command = { type: "move", unit: unit.id, to };
      const after = attempt(state, command)?.state;
      if (after) add(command, onward(search, state, after, unit.id));
    }
  }
  if (!attackBarred(state, unit)) {
    const aims = aimsAtSelf(state, unit.id) ? [unit] : attackableTiles(state, unit.id);
    for (const { x, y } of aims.filter((aim) => useful(state, unit, aim))) {
      const command: Command = { type: "attack", unit: unit.id, target: { x, y } };
      add(command, attackValue(search, state, command, unit.id));
    }
    if (canSpecial(state, unit.id)) {
      const command: Command = { type: "special", unit: unit.id };
      add(command, attackValue(search, state, command, unit.id));
    }
  }
  return found;
}

/**
 * Hard plays the best plan. At equal value it attacks before it moves, since an attack made
 * first shows its draw before the move is chosen; other ties are drawn by `random`.
 */
function pick(found: Choice[], level: Level, random: () => number): Command {
  const top = Math.max(...found.map(({ value }) => value));
  if (level === "hard") {
    const tied = found.filter(({ value }) => value === top);
    const attacks = tied.filter(
      ({ command }) => command.type === "attack" || command.type === "special",
    );
    const pool = attacks.length > 0 ? attacks : tied;
    return pool[Math.floor(random() * pool.length)]?.command ?? { type: "pass" };
  }
  const weights = found.map(({ value }) => Math.exp((value - top) / TEMPERATURE[level]));
  let left = random() * weights.reduce((sum, weight) => sum + weight, 0);
  const index = weights.findIndex((weight) => (left -= weight) < 0);
  return found.at(index)?.command ?? { type: "pass" };
}

/**
 * The next command for the side to move: the first command of the plan for the rest of its turn
 * that scores best one turn ahead. The caller asks again after each command, once the draws of
 * an attack are known.
 */
export function chooseCommand(
  state: GameState,
  options: { level: Level; random: () => number },
): Command {
  if (state.result) throw new RuleError("8.1");
  const { level, random } = options;
  const targets = state.units
    .filter((unit) => unit.side !== state.toMove && unit.type !== "shrub")
    .map(({ x, y }) => ({ x, y }));
  const search = { side: state.toMove, level, targets };
  const units = state.acted
    ? [findUnit(state, state.acted.unit)]
    : state.units.filter((unit) => unit.side === state.toMove && isReady(state, unit));
  const pass: Command = { type: "pass" };
  const found = [
    { command: pass, value: score(search, apply(state, pass).state) },
    ...units.flatMap((unit) => unitChoices(search, state, unit)),
  ];
  return pick(found, level, random);
}
