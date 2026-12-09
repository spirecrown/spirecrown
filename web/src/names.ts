import type { Direction, Effects, Side, UnitState, UnitType } from "@spirecrown/engine";

/** Spirecrown's name and two-letter glyph for each of the engine's unit types. */
export const UNIT_NAMES: Record<UnitType, { name: string; glyph: string }> = {
  knight: { name: "Vanguard", glyph: "Va" },
  scout: { name: "Longbow", glyph: "Lb" },
  assassin: { name: "Shade", glyph: "Sh" },
  cleric: { name: "Mender", glyph: "Me" },
  pyromancer: { name: "Flamecaster", glyph: "Fc" },
  enchantress: { name: "Mesmer", glyph: "Ms" },
  "dragonspeaker-mage": { name: "Wyrmcaller", glyph: "Wc" },
  "dark-magic-witch": { name: "Hexer", glyph: "Hx" },
  "lightning-ward": { name: "Storm Spire", glyph: "SS" },
  "barrier-ward": { name: "Aegis Spire", glyph: "AS" },
  "mud-golem": { name: "Mire Titan", glyph: "MT" },
  "golem-ambusher": { name: "Boulder Titan", glyph: "BT" },
  "frost-golem": { name: "Rime Titan", glyph: "RT" },
  "stone-golem": { name: "Granite Titan", glyph: "GT" },
  "dragon-tyrant": { name: "Elder Drake", glyph: "ED" },
  berserker: { name: "Ravager", glyph: "Rv" },
  "beast-rider": { name: "Lancer", glyph: "La" },
  "poison-wisp": { name: "Blight Moth", glyph: "BM" },
  furgon: { name: "Thornkeeper", glyph: "Tk" },
  shrub: { name: "Thornbush", glyph: "Tb" },
};

export const SIDE_NAMES: Record<Side, string> = { north: "North", south: "South" };

export const SPECIAL_NAMES: Partial<Record<UnitType, string>> = {
  assassin: "Last Rite",
  "mud-golem": "Quake",
  furgon: "Wild Growth",
};

export const DIRECTION_NAMES: Record<Direction, string> = {
  N: "north",
  E: "east",
  S: "south",
  W: "west",
};

/** "North Vanguard". */
export function unitName(unit: Pick<UnitState, "side" | "type">): string {
  return `${SIDE_NAMES[unit.side]} ${UNIT_NAMES[unit.type].name}`;
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : `−${-value}`;
}

/** The status effects on a unit, each as words and as the one-letter mark its token shows. */
export function statusMarks(effects: Effects): { words: string; mark: string }[] {
  const marks: { words: string; mark: string; on: boolean }[] = [
    { words: "paralyzed", mark: "Z", on: effects.paralyzed },
    { words: "poisoned", mark: "V", on: effects.poisoned },
    { words: "under a barrier", mark: "B", on: effects.barriered },
    { words: "focusing", mark: "F", on: effects.focusing },
    { words: `armor ${signed(effects.armorBonus)}`, mark: "A", on: effects.armorBonus !== 0 },
    { words: `power ${signed(effects.powerBonus)}`, mark: "P", on: effects.powerBonus !== 0 },
  ];
  return marks.filter(({ on }) => on).map(({ words, mark }) => ({ words, mark }));
}
