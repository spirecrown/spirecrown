import type {
  Direction,
  Effects,
  Level,
  Placement,
  Result,
  UnitState,
  UnitStats,
  UnitType,
} from "@spirecrown/engine";
import type { TurnTime } from "@spirecrown/protocol";
import { SIDE_NAMES } from "@spirecrown/protocol/words";
import { listOf } from "./lists";
import type { Look } from "./settings";

/** Each turn time as the pages name it. */
export const TURN_TIMES: Record<TurnTime, string> = {
  standard: "Standard turns",
  long: "Long turns, three times as long",
  day: "One day a turn",
  "three-days": "Three days a turn",
};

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

/**
 * A unit's six numbers, named and in the order How to play explains them, each as it is written:
 * for a unit type, or, given a unit on the board, its Hit points as current of starting and its
 * Block with its blocking modifier.
 */
export const STATS: { name: string; text(stats: UnitStats, unit?: UnitState): string }[] = [
  { name: "Hit points", text: ({ hp }, unit) => (unit ? `${unit.hp} of ${hp}` : String(hp)) },
  { name: "Power", text: ({ power }) => String(power) },
  { name: "Armor", text: ({ armor }) => String(armor) },
  { name: "Block", text: ({ blocking }, unit) => blockingText(blocking, unit?.blockModifier) },
  {
    name: "Movement",
    text: ({ movement, teleports }) => (teleports ? `${movement}, by teleport` : String(movement)),
  },
  { name: "Recovery", text: ({ recovery }) => String(recovery) },
];

/** The names of the computer's prepared teams, by the engine's ids, in `COMPUTER_TEAMS`'s order. */
export const TEAM_NAMES: Record<string, string> = {
  "flank-march": "Flank March",
  "hexer-wall": "Hexer Wall",
  firebrand: "Firebrand",
  "twin-menders": "Twin Menders",
  "ravager-charge": "Ravager Charge",
  "twin-spires": "Twin Spires",
  "lance-and-rime": "Lance and Rime",
  "thorn-keep": "Thorn Keep",
  "siege-line": "Siege Line",
  "drake-rush": "Drake Rush",
  "granite-shell": "Granite Shell",
  wildwood: "Wildwood",
};

const COUNTS = ["two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/**
 * "three Vanguards, a Longbow, and an Elder Drake": a formation's units in rule 9's order, one
 * with "a" or "an", more counted in words.
 */
export function teamWords(formation: Placement[]): string {
  const counted = (Object.keys(UNIT_NAMES) as UnitType[]).flatMap((type) => {
    const count = formation.filter((unit) => unit.type === type).length;
    const { name } = UNIT_NAMES[type];
    if (count === 0) return [];
    if (count === 1) return [`${/^[AEIOU]/.test(name) ? "an" : "a"} ${name}`];
    return [`${COUNTS[count - 2] ?? String(count)} ${name}s`];
  });
  return listOf(counted);
}

export { SIDE_NAMES };

/** The computer's levels, as the new-game dialog names them. */
export const LEVEL_NAMES: Record<Level, string> = {
  beginner: "Beginner",
  easy: "Easy",
  normal: "Normal",
  hard: "Hard",
};

/**
 * The result dialog's heading, "North wins" or "A draw", which also rises over the board, is the
 * turn line once a game is over, and heads a kept game's replay.
 */
export function resultHeading(result: Result): string {
  return result.kind === "win" ? `${SIDE_NAMES[result.winner]} wins` : "A draw";
}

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

/**
 * "marked Va 1 V": the text a unit's token shows, its glyph and then its badges, in order, for a
 * tile's label, or "" when it shows none. The text on a tile is then in its name (WCAG 2.5.3), so a
 * speech user can say what they see. Checkers skip words in parentheses, so the text is not put in
 * them. A figure has no text of its own, so with figures only the badges are named.
 */
export function marking(type: UnitType, look: Look, badges: string[] = []): string {
  const words = [...(look === "letters" ? [UNIT_NAMES[type].glyph] : []), ...badges];
  return words.length > 0 ? `marked ${words.join(" ")}` : "";
}

/** "North Vanguard". */
export function unitName(unit: Pick<UnitState, "side" | "type">): string {
  return `${SIDE_NAMES[unit.side]} ${UNIT_NAMES[unit.type].name}`;
}

/** "12", or "−12" with the minus sign. */
export function figure(value: number): string {
  return value < 0 ? `−${-value}` : `${value}`;
}

/** "+12", or "−12" with the minus sign. */
export function signed(value: number): string {
  return value > 0 ? `+${value}` : figure(value);
}

/**
 * "80%, modifier +48": a unit's Block and its blocking modifier (rule 5.17), rounded down, so that
 * Block plus the modifier is the chance to block from the front before it is held between 0 and
 * 100. A modifier of 0 is left out: "80%", as is a missing one.
 */
export function blockingText(blocking: number, modifier = 0): string {
  const shown = Math.floor(modifier);
  return shown === 0 ? `${blocking}%` : `${blocking}%, modifier ${signed(shown)}`;
}

/** "16.1" for 1609 hundredths: always one decimal, halves up. */
export function tenths(hundredths: number): string {
  return (Math.round(hundredths / 10) / 10).toFixed(1);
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
