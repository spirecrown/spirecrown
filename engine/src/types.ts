export type Side = "north" | "south";

export type Direction = "N" | "E" | "S" | "W";

export interface Tile {
  x: number;
  y: number;
}

export type UnitType =
  | "knight"
  | "scout"
  | "assassin"
  | "cleric"
  | "pyromancer"
  | "enchantress"
  | "dragonspeaker-mage"
  | "dark-magic-witch"
  | "lightning-ward"
  | "barrier-ward"
  | "mud-golem"
  | "golem-ambusher"
  | "frost-golem"
  | "stone-golem"
  | "dragon-tyrant"
  | "berserker"
  | "beast-rider"
  | "poison-wisp"
  | "furgon"
  | "shrub";

export type AttackKind = "blockable" | "unblockable" | "focus" | "heal" | "summon" | "none";

/** A unit type's numbers, from the stats table in docs/rules.md section 9. */
export interface UnitStats {
  hp: number;
  power: number;
  armor: number;
  blocking: number;
  recovery: number;
  movement: number;
  teleports: boolean;
  attack: AttackKind;
}

/** One unit of a formation. Both sides give theirs as the north side would (rule 1.5). */
export interface Placement {
  type: UnitType;
  x: number;
  y: number;
}

export type FocusKind = "paralyze" | "poison" | "barrier" | "armor";

export interface Focus {
  kind: FocusKind;
  /** Ids of the units this focus holds. */
  targets: string[];
}

export interface UnitState {
  /** "n1", "n2", ... and "s1", "s2", ... in placement order; a Shrub takes its side's next number. */
  id: string;
  type: UnitType;
  side: Side;
  x: number;
  y: number;
  /** null for the wards and Shrubs, which face no direction. */
  facing: Direction | null;
  hp: number;
  /** Turns of its owner's still to sit out (rule 6.1). */
  wait: number;
  /** Rule 5.17. */
  blockModifier: number;
  focus: Focus | null;
  /** Furgon only (rules 9.15 and 9.16). */
  enraged: boolean;
  exhausted: boolean;
}

export type Result =
  | { kind: "win"; winner: Side; by: "units" | "surrender" }
  | { kind: "draw"; by: "units" | "passes" | "no-contact" };

/** What the unit commanded this turn has done so far (rule 3.3). */
export interface Acted {
  unit: string;
  moved: boolean;
  attacked: boolean;
}

/** What the turn in progress has done that a later command or the turn's end looks back on. */
export interface TurnNotes {
  /** An attack has reached an opposing unit (rule 8.6). */
  contact: boolean;
  /** The commanded unit moved out of poison, so it cannot attack (rule 7.12). */
  leftPoison: boolean;
  /** Units of the side to move that a stun gave a wait they did not have when the turn began. */
  stunned: string[];
}

/** The whole game. Plain data: it survives JSON.stringify and JSON.parse unchanged. */
export interface GameState {
  units: UnitState[];
  toMove: Side;
  /** 1 for the game's first turn, rising by 1 with every turn of either player. */
  turn: number;
  acted: Acted | null;
  result: Result | null;
  /** Each side's unit count when the game began (rule 3.15). */
  startingUnits: Record<Side, number>;
  /** The number the next unit of each side takes, so that a Shrub gets an id never used before. */
  nextNumber: Record<Side, number>;
  /** Turns in a row in which no unit was commanded (rule 8.4). */
  passes: number;
  /** Turns in a row with no contact between opposing units (rule 8.5). */
  quietTurns: number;
  notes: TurnNotes;
}

export type Command =
  | { type: "move"; unit: string; to: Tile }
  | { type: "attack"; unit: string; target: Tile }
  /** The Assassin's Desperation Attack, the Mud Golem's quake, or the Furgon's Enraged Attack. */
  | { type: "special"; unit: string }
  /** Change direction, which ends the turn (rule 3.4). */
  | { type: "face"; unit: string; direction: Direction }
  | { type: "pass" }
  | { type: "surrender"; side: Side }
  /** The turn's time ran out (rule 3.17). */
  | { type: "timeout" };

export type GameEvent =
  | { type: "move"; unit: string; to: Tile }
  | { type: "attack"; unit: string; target: Tile | null; special: boolean }
  | { type: "hit"; unit: string; damage: number }
  | { type: "block"; unit: string }
  | { type: "heal"; unit: string; amount: number }
  | { type: "effect"; kind: FocusKind; unit: string; on: boolean }
  | { type: "stun"; unit: string }
  | { type: "summon"; unit: string; at: Tile }
  | { type: "destroyed"; unit: string }
  | { type: "turn-end"; side: Side }
  | { type: "result"; result: Result };

/** Status effects on a unit, worked out from every unit's focus. */
export interface Effects {
  paralyzed: boolean;
  poisoned: boolean;
  barriered: boolean;
  focusing: boolean;
  armorBonus: number;
  powerBonus: number;
}

export interface Applied {
  state: GameState;
  events: GameEvent[];
}

/** Draws one number, uniform from 0 up to but not including 100 (rule 5.15). */
export type Roll = () => number;
