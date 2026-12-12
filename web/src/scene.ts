import { attackArea, distance, forecast, isTile, unitIn } from "@spirecrown/engine";
import type {
  Direction,
  GameEvent,
  GameState,
  Tile,
  UnitState,
  UnitType,
} from "@spirecrown/engine";
import { STEP } from "./grid";
import { SIDE_NAMES } from "./names";
import { sameTile } from "./notation";
import { resultHeading } from "./panel";

export type Missile = "arrow" | "boulder" | "fireball" | "fire";
export type Beam = "dark" | "lightning";
export type Burst = "fire" | "slash" | "blast" | "heal";

/**
 * One thing the board shows: a unit's motion, an attack's effect between tiles, a result on a
 * unit, or a notice over the board. `rank` counts the labels already floated over that unit in the
 * command, so that they stack.
 */
export type Cue =
  | { kind: "step"; unit: string; from: Tile; to: Tile; facing: Direction }
  | { kind: "sidestep"; unit: string; away: Direction }
  | { kind: "vanish"; unit: string }
  | { kind: "appear"; unit: string; at: Tile }
  | { kind: "turn"; unit: string }
  | { kind: "lunge"; unit: string; toward: Tile }
  | { kind: "missile"; missile: Missile; from: Tile; to: Tile }
  | { kind: "beam"; beam: Beam; from: Tile; to: Tile }
  | { kind: "burst"; burst: Burst; tiles: Tile[] }
  | { kind: "ring"; at: Tile; reach: number }
  | { kind: "tether"; caster: string; target: string }
  | { kind: "untether"; caster: string; target: string }
  | { kind: "struck"; unit: string; damage: number; hp: [number, number]; rank: number }
  | { kind: "blocked"; unit: string; rank: number }
  | { kind: "healed"; unit: string; amount: number; hp: [number, number]; rank: number }
  | { kind: "marked"; unit: string }
  | { kind: "destroyed"; unit: string }
  | { kind: "grows"; unit: string }
  | { kind: "notice"; words: string };

/** A cue and when it plays, both in milliseconds at Normal speed from the command's start. */
export interface Timed {
  at: number;
  duration: number;
  cue: Cue;
}

/** Every time the board's animation takes, in milliseconds at Normal speed; Fast halves them all. */
export const DURATIONS = {
  /** A walk's step onto one tile, a friend's step aside, and each half of a teleport. */
  step: 150,
  /** A unit turning, and the hop it makes as it does. */
  turn: 120,
  lunge: 240,
  missile: { arrow: 250, boulder: 350, fireball: 250, fire: 250 },
  /** A missile fading where it lands. */
  impact: 150,
  beam: { dark: 300, lightning: 260 },
  /** How soon lightning lands; it fades for the rest of its beam's time. */
  strike: 60,
  burst: { fire: 300, slash: 200, blast: 300, heal: 400 },
  /** How far into their bursts a heal and the Desperation Attack land. */
  healLands: 150,
  blastLands: 150,
  /** The quake's ring reaching one more tile out. */
  ring: 120,
  /** A tether drawn in or faded out. */
  tether: 300,
  /** A number or word floating up over a unit. */
  float: 800,
  shake: 360,
  /** A hit-point fill shrinking or growing. */
  fill: 300,
  shield: 450,
  /** A badge popping in, and one fading out before it. */
  pop: 250,
  unpop: 150,
  /** A destroyed unit fading, this long after its last hit. */
  fade: 400,
  settle: 300,
  /** A Thornbush growing, and the time between one and the next. */
  grow: 300,
  sprout: 60,
  /** The Enraged Attack's Thornbushes: the time between them, and the latest the last may start. */
  enragedSprout: 40,
  enragedLast: 400,
  notice: 900,
};

export type Effect =
  | "lunge"
  | "slash"
  | "arrow"
  | "boulder"
  | "fireball"
  | "fire"
  | "dark"
  | "lightning"
  | "heal"
  | "focus"
  | "summon"
  | "none";

/** Each unit type's ordinary attack, as the board shows it. */
export const EFFECTS: Record<UnitType, Effect> = {
  knight: "lunge",
  scout: "arrow",
  assassin: "slash",
  cleric: "heal",
  pyromancer: "fire",
  enchantress: "focus",
  "dragonspeaker-mage": "fire",
  "dark-magic-witch": "dark",
  "lightning-ward": "lightning",
  "barrier-ward": "focus",
  "mud-golem": "lunge",
  "golem-ambusher": "boulder",
  "frost-golem": "focus",
  "stone-golem": "focus",
  "dragon-tyrant": "fireball",
  berserker: "lunge",
  "beast-rider": "lunge",
  "poison-wisp": "focus",
  furgon: "summon",
  shrub: "none",
};

type Special = "blast" | "quake" | "encage";

/** The special attacks: the Desperation Attack, the quake, and the Enraged Attack. */
export const SPECIALS: Partial<Record<UnitType, Special>> = {
  assassin: "blast",
  "mud-golem": "quake",
  furgon: "encage",
};

/** The attacks whose effect neither moves the attacker nor starts at it, so it hops as it strikes. */
const HOPS = new Set<Effect | Special>(["slash", "heal", "summon", "encage"]);

const CLOCKWISE: Record<Direction, Direction> = { N: "E", E: "S", S: "W", W: "N" };
const ANTICLOCKWISE: Record<Direction, Direction> = { N: "W", E: "N", S: "E", W: "S" };

/** The cues that turn a unit to its new facing, so that it needs no turn of its own. */
const TURNING = new Set<Cue["kind"]>(["step", "appear", "blocked", "turn"]);

/** The cues that take a unit from one tile to another. */
const MOVING = new Set<Cue["kind"]>(["step", "vanish", "appear"]);

/** The way one step goes. */
function heading(from: Tile, to: Tile): Direction {
  if (to.x !== from.x) return to.x > from.x ? "E" : "W";
  return to.y > from.y ? "S" : "N";
}

/** The way a friend on `tile` steps aside from a step going `way`: clockwise of it, if the board goes on. */
function aside(tile: Tile, way: Direction): Direction {
  const right = CLOCKWISE[way];
  const { x, y } = STEP[right];
  return isTile(tile.x + x, tile.y + y) ? right : ANTICLOCKWISE[way];
}

function tileOf({ x, y }: Tile): Tile {
  return { x, y };
}

/** The name of a focus's tether, "caster>target", which the board and the stage both use. */
export function tetherKey(caster: string, target: string): string {
  return `${caster}>${target}`;
}

/** Each focus on the board: its caster, each unit it holds, and the tether between them. */
export function tethers(state: GameState): { caster: UnitState; target: UnitState; key: string }[] {
  return state.units.flatMap((caster) =>
    (caster.focus?.targets ?? []).flatMap((id) => {
      const target = unitIn(state, id);
      return target ? [{ caster, target, key: tetherKey(caster.id, id) }] : [];
    }),
  );
}

function lengthOf(cue: Cue): number {
  switch (cue.kind) {
    case "step":
    case "sidestep":
    case "vanish":
    case "appear":
      return DURATIONS.step;
    case "turn":
      return DURATIONS.turn;
    case "lunge":
      return DURATIONS.lunge;
    case "missile":
      return DURATIONS.missile[cue.missile];
    case "beam":
      return DURATIONS.beam[cue.beam];
    case "burst":
      return DURATIONS.burst[cue.burst];
    case "ring":
      return DURATIONS.ring;
    case "tether":
    case "untether":
      return DURATIONS.tether;
    case "struck":
    case "blocked":
    case "healed":
      return DURATIONS.float;
    case "marked":
      return DURATIONS.unpop + DURATIONS.pop;
    case "destroyed":
      return DURATIONS.fade;
    case "grows":
      return DURATIONS.grow;
    case "notice":
      return DURATIONS.notice;
  }
}

/** The largest `at + duration`, 0 for none. */
export function sceneLength(timed: Timed[]): number {
  return Math.max(0, ...timed.map(({ at, duration }) => at + duration));
}

/** The attack under way: who makes it, its effect, when that starts, and when its results land. */
interface Strike {
  attacker: UnitState;
  kind: Effect | Special;
  start: number;
  land: number;
}

/**
 * What the board shows for one command: a cue for each event, timed from the command's start at
 * Normal speed, so that the results of an attack begin when it lands.
 */
export function scene(before: GameState, events: GameEvent[], after: GameState): Timed[] {
  const timed: Timed[] = [];
  const add = (at: number, cue: Cue) => timed.push({ at, duration: lengthOf(cue), cue });
  const names = (cue: Cue, id: string) => "unit" in cue && cue.unit === id;
  /** When the unit's cues so far end. */
  const free = (id: string) => sceneLength(timed.filter(({ cue }) => names(cue, id)));

  const hp = new Map(before.units.map((unit) => [unit.id, unit.hp]));
  const labels = new Map<string, number>();
  const rank = (id: string) => {
    const count = labels.get(id) ?? 0;
    labels.set(id, count + 1);
    return count;
  };
  /** When each unit's last result landed. */
  const landed = new Map<string, number>();
  const untethered = new Set<string>();
  const summons = events.filter((event) => event.type === "summon").length;
  let sprouted = 0;
  let notice: string | null = null;
  let strike: Strike | null = null;
  let t = 0;

  /** When a result reaches the unit: as the attack lands, ring by ring for the quake, or at `t`. */
  const when = (id: string) => {
    if (!strike) return t;
    const unit = unitIn(before, id);
    return strike.kind === "quake" && unit
      ? strike.start + DURATIONS.ring * distance(strike.attacker, unit)
      : strike.land;
  };
  const result = (id: string, cue: Cue) => {
    const at = when(id);
    landed.set(id, at);
    add(at, cue);
  };

  function walk(unit: UnitState, to: Tile, path: Tile[]): void {
    if (path.length === 0) {
      add(t, { kind: "vanish", unit: unit.id });
      add(t + DURATIONS.step, { kind: "appear", unit: unit.id, at: tileOf(to) });
      t += 2 * DURATIONS.step;
      return;
    }
    let from = tileOf(unit);
    path.forEach((tile, index) => {
      const at = t + DURATIONS.step * index;
      const facing = heading(from, tile);
      add(at, { kind: "step", unit: unit.id, from, to: tileOf(tile), facing });
      const friend = before.units.find(
        (each) => each.id !== unit.id && each.side === unit.side && sameTile(each, tile),
      );
      if (friend) add(at, { kind: "sidestep", unit: friend.id, away: aside(tile, facing) });
      from = tileOf(tile);
    });
    t += DURATIONS.step * path.length;
  }

  /** Adds the attack's effect from `start` and returns when its results land. */
  function effect(kind: Effect | Special, attacker: UnitState, aimed: Tile, start: number): number {
    const from = tileOf(attacker);
    const area = attackArea(before, attacker.id, aimed);
    const end = area.at(-1) ?? aimed;
    /** The tiles of the units these events name, as they stood before the command. */
    const struck = (type: GameEvent["type"]) =>
      events
        .filter((event) => event.type === type)
        .flatMap((event) => ("unit" in event && unitIn(before, event.unit)) || [])
        .map(tileOf);
    if (HOPS.has(kind)) add(start, { kind: "turn", unit: attacker.id });
    switch (kind) {
      case "lunge":
        add(start, { kind: "lunge", unit: attacker.id, toward: tileOf(aimed) });
        return start + DURATIONS.lunge / 2;
      case "slash":
        add(start, { kind: "burst", burst: "slash", tiles: area });
        return start;
      case "arrow":
      case "boulder":
      case "fireball": {
        // It stops at the first unit the engine says it reaches (rule 5.4), or at the line's end.
        const first = forecast(before, attacker.id, aimed)[0];
        const reached = (first && unitIn(before, first.unit)) || end;
        add(start, { kind: "missile", missile: kind, from, to: tileOf(reached) });
        return start + DURATIONS.missile[kind];
      }
      case "fire": {
        const land = start + DURATIONS.missile.fire;
        add(start, { kind: "missile", missile: "fire", from, to: tileOf(aimed) });
        add(land, { kind: "burst", burst: "fire", tiles: area });
        return land;
      }
      case "dark":
        add(start, { kind: "beam", beam: "dark", from, to: end });
        return start + DURATIONS.beam.dark;
      case "lightning":
        add(start, { kind: "beam", beam: "lightning", from, to: tileOf(aimed) });
        return start + DURATIONS.strike;
      case "heal":
        add(start, { kind: "burst", burst: "heal", tiles: struck("heal") });
        return start + DURATIONS.healLands;
      case "focus":
        return start + DURATIONS.tether;
      case "blast":
        add(start, { kind: "burst", burst: "blast", tiles: [from, ...struck("hit")] });
        return start + DURATIONS.blastLands;
      case "quake":
        for (let reach = 1; reach <= 3; reach++) {
          add(start + DURATIONS.ring * (reach - 1), { kind: "ring", at: from, reach });
        }
        return start + DURATIONS.ring;
      case "summon":
      case "encage":
      case "none":
        return start;
    }
  }

  for (const event of events) {
    switch (event.type) {
      case "move": {
        const unit = unitIn(before, event.unit);
        if (unit) walk(unit, event.to, event.path);
        break;
      }
      case "attack": {
        const attacker = unitIn(before, event.unit);
        if (!attacker) break;
        let start = t;
        const facing = unitIn(after, attacker.id)?.facing;
        if (attacker.facing && facing && facing !== attacker.facing) {
          add(t, { kind: "turn", unit: attacker.id });
          start = t + DURATIONS.turn;
        }
        const kind = (event.special && SPECIALS[attacker.type]) || EFFECTS[attacker.type];
        const land = effect(kind, attacker, event.target ?? tileOf(attacker), start);
        strike = { attacker, kind, start, land };
        break;
      }
      case "hit": {
        const was = hp.get(event.unit) ?? 0;
        hp.set(event.unit, was - event.damage);
        result(event.unit, {
          kind: "struck",
          unit: event.unit,
          damage: event.damage,
          hp: [was, was - event.damage],
          rank: rank(event.unit),
        });
        break;
      }
      case "block":
        result(event.unit, { kind: "blocked", unit: event.unit, rank: rank(event.unit) });
        break;
      case "heal": {
        const was = hp.get(event.unit) ?? 0;
        hp.set(event.unit, was + event.amount);
        result(event.unit, {
          kind: "healed",
          unit: event.unit,
          amount: event.amount,
          hp: [was, was + event.amount],
          rank: rank(event.unit),
        });
        break;
      }
      case "effect": {
        const at = when(event.unit);
        add(at, { kind: "marked", unit: event.unit });
        // The tether is drawn out from the spell's start and reaches the unit as it lands.
        if (event.on && strike) {
          add(strike.start, { kind: "tether", caster: strike.attacker.id, target: event.unit });
        }
        if (!event.on) {
          for (const caster of before.units) {
            const { focus } = caster;
            if (focus?.kind === event.kind && focus.targets.includes(event.unit)) {
              untethered.add(tetherKey(caster.id, event.unit));
              add(at, { kind: "untether", caster: caster.id, target: event.unit });
            }
          }
        }
        break;
      }
      case "stun":
        add(when(event.unit), { kind: "marked", unit: event.unit });
        break;
      case "summon": {
        const gap =
          strike?.kind === "encage"
            ? Math.min(DURATIONS.enragedSprout, DURATIONS.enragedLast / Math.max(1, summons - 1))
            : DURATIONS.sprout;
        add((strike?.start ?? t) + gap * sprouted, { kind: "grows", unit: event.unit });
        sprouted += 1;
        break;
      }
      case "destroyed":
        add((landed.get(event.unit) ?? when(event.unit)) + DURATIONS.settle, {
          kind: "destroyed",
          unit: event.unit,
        });
        break;
      case "turn-end":
        notice ??= `${SIDE_NAMES[after.toMove]}'s turn`;
        break;
      case "result":
        notice = resultHeading(event.result);
        break;
    }
  }

  const kept = new Set(tethers(after).map(({ key }) => key));
  for (const { caster, target, key } of tethers(before)) {
    const ends = { caster: caster.id, target: target.id };
    if (kept.has(key)) {
      // A focus that holds while its caster or target moves lets go as the unit sets off and holds
      // again where it stops, so that the tether never points at a tile the unit has not reached.
      const moves = timed.filter(
        ({ cue }) => MOVING.has(cue.kind) && (names(cue, caster.id) || names(cue, target.id)),
      );
      if (moves.length > 0) {
        add(Math.min(...moves.map(({ at }) => at)), { kind: "untether", ...ends });
        add(sceneLength(moves), { kind: "tether", ...ends });
      }
    } else if (!untethered.has(key)) {
      // A focus that ended with no event of its own (rule 7.6, or a target destroyed) still fades.
      const gone = timed.find(
        ({ cue }) => cue.kind === "destroyed" && (cue.unit === caster.id || cue.unit === target.id),
      );
      add(gone?.at ?? 0, { kind: "untether", ...ends });
    }
  }

  for (const unit of after.units) {
    const was = unitIn(before, unit.id);
    const turned = timed.some(({ cue }) => TURNING.has(cue.kind) && names(cue, unit.id));
    if (was && was.facing !== unit.facing && !turned) {
      add(free(unit.id), { kind: "turn", unit: unit.id });
    }
  }

  if (notice) add(sceneLength(timed), { kind: "notice", words: notice });
  return timed;
}
