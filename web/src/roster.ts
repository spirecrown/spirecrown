import {
  addBlocker,
  placesFor,
  placesUsed,
  TEAM_PLACES,
  unitLimit,
  validateTeam,
} from "@spirecrown/engine";
import type { Placement, Tile, UnitType } from "@spirecrown/engine";
import { UNIT_NAMES } from "./names";
import { tileName } from "./notation";
import { CODE_TYPES } from "./team-code";

/** The unit being placed: a type from the roster, or the unit standing on a tile of the field. */
export type Hand = { from: "roster"; type: UnitType } | { from: "field"; tile: Tile };

export interface RosterRow {
  type: UnitType;
  placed: number;
  limit: number | null;
  /** Why one more can't be added, as the roster shows it, or null if it can. */
  blocked: string | null;
}

export interface BuilderView {
  formation: Placement[];
  hand: Hand | null;
  /** Out of TEAM_PLACES; an Elder Drake takes 2 (rule 2.2). */
  placesUsed: number;
  /** In CODE_TYPES order. */
  roster: RosterRow[];
  /** The rules the formation breaks, from validateTeam. */
  broken: string[];
  /** The last change or refusal, for the live region. */
  said: string | null;
}

const name = (type: UnitType) => UNIT_NAMES[type].name;

function sameTile(a: Tile, b: Tile): boolean {
  return a.x === b.x && a.y === b.y;
}

function places(formation: Placement[]): string {
  return `${placesUsed(formation)} of ${TEAM_PLACES} places used.`;
}

/** Why one more `type` can't join the formation: the roster's words and the sentence said. */
function blocker(formation: Placement[], type: UnitType): { short: string; said: string } | null {
  const rule = addBlocker(formation, type);
  const used = placesUsed(formation);
  if (rule === "2.5") {
    const limit = unitLimit(type) ?? 0;
    return {
      short: `at its limit of ${limit}, rule 2.5`,
      said: `${name(type)} is at its limit of ${limit} (rule 2.5).`,
    };
  }
  if (rule === null) return null;
  const needs = placesFor(type);
  if (needs > 1 && used < TEAM_PLACES) {
    return {
      short: `needs ${needs} places: ${used} of ${TEAM_PLACES} used, rule 2.1`,
      said: `${name(type)} needs ${needs} places; ${used} of ${TEAM_PLACES} are used (rule 2.1).`,
    };
  }
  return {
    short: `no room: ${used} of ${TEAM_PLACES} places, rule 2.1`,
    said: `No room for ${name(type)}: ${used} of ${TEAM_PLACES} places are used (rule 2.1).`,
  };
}

const RULES: Record<string, string> = {
  "1.5": "every unit needs its own tile in the five home rows (rule 1.5)",
  "2.1": `a team takes at most ${TEAM_PLACES} places, and an Elder Drake takes 2 (rules 2.1 and 2.2)`,
  "2.3": "a team needs a unit that moves (rule 2.3)",
};

function ruleWords(rule: string): string {
  return RULES[rule] ?? `it breaks rule ${rule}`;
}

/**
 * The unit in hand, in words, so that the hand is shown as text and not only by a filled button
 * or a ring: "In hand: Vanguard, from the roster."
 */
export function handText({ hand, formation }: BuilderView): string {
  if (!hand) return "Nothing in hand.";
  if (hand.from === "roster") return `In hand: ${name(hand.type)}, from the roster.`;
  const unit = formation.find((placed) => sameTile(placed, hand.tile));
  return unit
    ? `In hand: ${name(unit.type)}, picked up from ${tileName(hand.tile)}.`
    : "Nothing in hand.";
}

/** The rules the formation breaks, in words: "a team needs a unit that moves (rule 2.3)". */
export function brokenText({ broken, roster }: BuilderView): string {
  const over = roster.filter(({ placed, limit }) => limit !== null && placed > limit);
  const limits = over.map(
    ({ type, placed, limit }) => `${name(type)} is over its limit, ${placed} of ${limit}`,
  );
  return broken
    .map((rule) => (rule === "2.5" ? `${limits.join(", ")} (rule 2.5)` : ruleWords(rule)))
    .join("; ");
}

/**
 * The team builder: a formation, the unit in hand, and the undo history. Every change goes
 * through the engine's team rules; a refusal changes nothing and says the rule.
 */
export class Builder {
  private formation: Placement[];
  private hand: Hand | null = null;
  private said: string | null = null;
  private readonly history: Placement[][] = [];

  constructor(formation: Placement[]) {
    this.formation = formation.map((unit) => ({ ...unit }));
  }

  /** Opens another formation, with an empty hand and nothing to undo. */
  load(formation: Placement[]): void {
    this.formation = formation.map((unit) => ({ ...unit }));
    this.hand = null;
    this.said = null;
    this.history.length = 0;
  }

  view(): BuilderView {
    const formation = this.formation.map((unit) => ({ ...unit }));
    return {
      formation,
      hand: this.hand,
      placesUsed: placesUsed(formation),
      roster: CODE_TYPES.map((type) => ({
        type,
        placed: formation.filter((unit) => unit.type === type).length,
        limit: unitLimit(type),
        blocked: blocker(formation, type)?.short ?? null,
      })),
      broken: validateTeam(formation),
      said: this.said,
    };
  }

  /** A roster button: takes the type in hand, or puts it back if it is already held. */
  choose(type: UnitType): void {
    if (this.hand?.from === "roster" && this.hand.type === type) {
      this.cancel();
      return;
    }
    this.hand = { from: "roster", type };
    const blocked = blocker(this.formation, type);
    this.said = `${name(type)} in hand. ${blocked?.said ?? "Choose a tile for it."}`;
  }

  /** A click, a tap, Enter or Space on a cell, or a drop. */
  activate(tile: Tile): void {
    const at = this.unitAt(tile);
    const hand = this.hand;
    if (hand?.from === "roster") this.place(hand.type, tile, at);
    else if (hand?.from === "field") this.move(hand.tile, tile, at);
    else if (at) {
      this.hand = { from: "field", tile };
      this.said = `${name(at.type)} at ${tileName(tile)} in hand. Choose a tile to move it to.`;
    } else {
      this.said = "Choose a unit from the roster first.";
    }
  }

  /** Delete or Backspace on a cell, the list's Remove, or a drag off the field. */
  remove(tile: Tile): void {
    const at = this.unitAt(tile);
    if (this.hand?.from === "field" && sameTile(this.hand.tile, tile)) this.hand = null;
    if (!at) {
      this.said = `${tileName(tile)} is empty.`;
      return;
    }
    this.change(this.formation.filter((unit) => unit !== at));
    this.said = `${name(at.type)} removed from ${tileName(tile)}. ${places(this.formation)}`;
  }

  /** Escape: empties the hand. */
  cancel(): void {
    const hand = this.hand;
    if (!hand) return;
    this.hand = null;
    const held = hand.from === "roster" ? hand.type : this.unitAt(hand.tile)?.type;
    this.said = held ? `${name(held)} put back.` : null;
  }

  clear(): void {
    this.hand = null;
    if (this.formation.length === 0) {
      this.said = "The field is already empty.";
      return;
    }
    this.change([]);
    this.said = "Field cleared. Undo brings it back.";
  }

  undo(): void {
    const last = this.history.pop();
    this.hand = null;
    if (!last) {
      this.said = "Nothing to undo.";
      return;
    }
    this.formation = last;
    this.said = `Undone. ${places(this.formation)}`;
  }

  private unitAt(tile: Tile): Placement | undefined {
    return this.formation.find((unit) => sameTile(unit, tile));
  }

  /** Every change keeps the old formation for Undo. */
  private change(next: Placement[]): void {
    this.history.push(this.formation);
    this.formation = next;
  }

  /** A roster unit onto a tile: placed if it fits, or in place of the unit there if that is legal. */
  private place(type: UnitType, tile: Tile, at: Placement | undefined): void {
    const where = tileName(tile);
    if (at?.type === type) {
      this.said = `${name(type)} is already at ${where}.`;
      return;
    }
    const rest = this.formation.filter((unit) => unit !== at);
    const blocked = blocker(rest, type);
    if (blocked) {
      this.said = blocked.said;
      return;
    }
    const next = [...rest, { type, ...tile }];
    // A replacement happens only when the team keeps every rule it kept before.
    const kept = validateTeam(this.formation);
    const [broken] = validateTeam(next).filter((rule) => !kept.includes(rule));
    if (at && broken) {
      this.said = `${name(type)} can't replace ${name(at.type)} at ${where}: ${ruleWords(broken)}.`;
      return;
    }
    this.change(next);
    const done = at
      ? `${name(type)} replaces ${name(at.type)} at ${where}.`
      : `${name(type)} placed at ${where}.`;
    this.said = `${done} ${places(this.formation)}`;
    // The type stays in hand while another would still fit.
    if (addBlocker(this.formation, type)) this.hand = null;
  }

  /** A field unit onto a tile: back onto its own, moved to an empty one, or swapped with another. */
  private move(from: Tile, to: Tile, at: Placement | undefined): void {
    const held = this.unitAt(from);
    this.hand = null;
    if (!held || sameTile(from, to)) {
      this.said = held ? `${name(held.type)} put back at ${tileName(from)}.` : null;
      return;
    }
    this.change(
      this.formation.map((unit) => {
        if (unit === held) return { ...unit, ...to };
        if (unit === at) return { ...unit, ...from };
        return unit;
      }),
    );
    this.said = at
      ? `${name(held.type)} and ${name(at.type)} swapped: ${name(held.type)} at ${tileName(to)}, ${name(at.type)} at ${tileName(from)}.`
      : `${name(held.type)} moved to ${tileName(to)}.`;
  }
}
