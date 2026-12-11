import type { UnitType } from "@spirecrown/engine";

// The words of the unit guide, one entry per unit type, which the page and the dialog both show.
// `[words](address)` in a text is a link. Every number in the words is held to the engine by
// unit-guide.test.ts.

export interface UnitText {
  /** The attack: its name, what it does, and the caption of its Attack diagram. */
  attack?: { name: string; text: string; caption: string };
  /** What the unit does without being told to, always. */
  passive?: { name: string; text: string };
  /** What its special attack does; the special is named by SPECIAL_NAMES. */
  special?: string;
  notes?: string[];
  /** The rules the words explain, beside those of the lines the guide writes from the engine. */
  rules: string[];
}

/** A Spire's note on its Block, which stops every blockable attack while the Spire can block. */
const spireBlock = (unless: string) =>
  `It blocks alike from every side, and its Block is 100, so a blockable attack never hurts it unless it is ${unless}.`;

const NO_POWER = "It has no Power: it never deals damage.";

/** The note of a unit Dragonspeak changes. */
const dragonspeak = (change: string) => `${change}: see [Wyrmcaller](/units.html#wyrmcaller).`;

const FIRE =
  "It aims at a tile up to 3 steps away, its own included, and burns that tile and its 4 neighbors, friends included";

/** The caption of an attack aimed along a straight line: the Hexer's, the Elder Drake's, the Lancer's. */
const lineCaption = (name: string, reaches: string) =>
  `Stripes mark the 4 tiles next to the North ${name} on f6, one on each straight line it can aim along. Aimed south, at f7, ${reaches}`;

/** The Flamecaster's fire, which the Wyrmcaller shares. */
const fire = (name: string, text: string) => ({
  name: "Fire",
  text,
  caption: `Stripes mark the 25 tiles up to 3 steps from the North ${name} on f6 that it can aim at. Aimed at f8, the fire covers the crosshatched cross of f8 and its 4 neighbors, catching both South Vanguards, on f8 and g8.`,
});

/**
 * A strike on one tile next to the unit, as the Vanguard, the Mire Titan, and the Ravager make;
 * `more` follows its first sentence.
 */
const strike = (name: string, attack: string, reaches: string, more = "") => ({
  name: attack,
  text: `It strikes one unit on a tile next to it.${more}`,
  caption: `Stripes mark the 4 tiles next to the North ${name} on f6 that it can strike. Aimed at the South Vanguard on f7, ${reaches} that one crosshatched tile.`,
});

export const UNIT_TEXT: Record<UnitType, UnitText> = {
  knight: {
    attack: strike("Vanguard", "Sword", "the sword reaches"),
    rules: ["5.1"],
  },
  scout: {
    attack: {
      name: "Arrow",
      text: "It shoots at any tile up to 6 steps away. The arrow hits the first unit on its line of sight, friend or foe, and stops there.",
      caption:
        "Stripes mark every tile up to 6 steps from the North Longbow on f6 that it can shoot at. Aimed at the South Vanguard on f9, the arrow flies along the crosshatched line and strikes the first unit on it.",
    },
    notes: [
      "Whether the arrow is blocked is judged from the Longbow's tile, by the unit it actually hits.",
    ],
    rules: ["5.4", "5.5", "9.1"],
  },
  assassin: {
    attack: {
      name: "Strike",
      text: "It strikes all 4 tiles next to it at once, friends included.",
      caption:
        "The North Shade on f6 strikes the 4 crosshatched tiles next to it at once, so the South Vanguard on f7 and its own North Vanguard on e6 are both struck.",
    },
    special:
      "When its Hit points are below 5 and it is its team's only Shade, it can give its life: it is destroyed, and every unit on the 4 tiles next to it takes 99 damage that Armor doesn't reduce. Only a Barrier stops it.",
    rules: ["5.2", "9.2"],
  },
  cleric: {
    attack: {
      name: "Heal",
      text: "It heals 12 to every unit of its own team that is below its starting Hit points, wherever it stands, itself included. Units under a Barrier are skipped.",
      caption:
        "The North Mender's heal reaches every unit of its own team, wherever it stands: the crosshatched tiles are the Mender on f6 and the North Vanguards on d8 and h4.",
    },
    notes: ["It may heal when nobody is hurt, which still counts as its attack for the turn."],
    rules: ["5.2", "5.25", "7.8", "9.3"],
  },
  pyromancer: {
    attack: fire("Flamecaster", `${FIRE}.`),
    notes: [
      dragonspeak(
        "With a Wyrmcaller and an Elder Drake on its team, it takes Power from the Drake",
      ),
    ],
    rules: ["5.2", "9.10"],
  },
  enchantress: {
    attack: {
      name: "Paralyze",
      text: `It paralyzes every other unit within 2 steps, friend and foe, for as long as it keeps focusing. ${NO_POWER}`,
      caption:
        "The North Mesmer on f6 needs no aim: its spell reaches the 12 crosshatched tiles within 2 steps, catching the South Vanguard on f8 and its own North Vanguard on e6 alike.",
    },
    rules: ["5.2", "7.2", "7.7"],
  },
  "dragonspeaker-mage": {
    attack: fire("Wyrmcaller", `${FIRE}, as the Flamecaster does.`),
    passive: {
      name: "Dragonspeak",
      text: "While its team also has an [Elder Drake](/units.html#elder-drake), the Drake gives 12 of its Power to each Flamecaster and Wyrmcaller on the team. When that is more than the Drake's 28, the Drake keeps none and the 28 is shared evenly. With one caster, the Drake has 16 Power and the caster 27; with two, the Drake has 4 and each caster 27; with three, the Drake has 0 and each caster 24. It is worked out again whenever one of them is destroyed.",
    },
    rules: ["5.2", "9.10"],
  },
  "dark-magic-witch": {
    attack: {
      name: "Dark energy",
      text: "It aims along one of the 4 straight lines and strikes all 4 tiles of it. A unit on the line doesn't shield the ones behind it.",
      caption: lineCaption(
        "Hexer",
        "its dark energy runs the 4 crosshatched tiles from f7 to f10 and strikes both South Vanguards, on f8 and f9; the first doesn't shield the second.",
      ),
    },
    rules: ["5.1", "9.5"],
  },
  "lightning-ward": {
    attack: {
      name: "Lightning",
      text: "It strikes one tile up to 3 steps away, its own included. Its turn ends when it attacks.",
      caption:
        "Stripes mark the 25 tiles up to 3 steps from the North Storm Spire on f6 that it can strike. Aimed at the South Vanguard on f8, the lightning reaches that one crosshatched tile.",
    },
    notes: [spireBlock("paralyzed")],
    rules: ["5.20", "7.7", "9.6"],
  },
  "barrier-ward": {
    attack: {
      name: "Barrier",
      text: "It puts a Barrier on one unit up to 6 steps away, or on itself, for as long as it keeps focusing. A unit under a Barrier is untouched by every attack except focus spells, and by healing.",
      caption:
        "Stripes mark every tile up to 6 steps from the North Aegis Spire on f6 that it can aim at. Aimed at the North Vanguard on f8, the Barrier covers that one crosshatched tile.",
    },
    notes: [
      "While it holds a Barrier it is focusing, so it can't block, and a hit on it ends the Barrier.",
      spireBlock("focusing or paralyzed"),
    ],
    rules: ["5.20", "7.7", "7.8", "9.7"],
  },
  "mud-golem": {
    attack: strike("Mire Titan", "Punch", "the punch reaches"),
    special:
      "When it is its team's only Mire Titan, it can shake the ground: every unit within 3 steps, friend or foe, takes an unblockable hit of 15 at 1 step, 10 at 2, and 5 at 3, less its Armor share. Blight Moths are unharmed, and every Thornbush in reach is destroyed.",
    rules: ["9.8"],
  },
  "golem-ambusher": {
    attack: {
      name: "Boulder",
      text: "It hurls a boulder at one tile 4 or 5 steps away, over anything between. It can't strike closer.",
      caption:
        "Stripes mark the tiles 4 and 5 steps from the North Boulder Titan on f6, the only ones it can reach. Aimed at the South Vanguard on f10, the boulder lands on that one crosshatched tile.",
    },
    rules: ["5.4"],
  },
  "frost-golem": {
    attack: {
      name: "Paralyze",
      text: `It paralyzes one unit up to 4 steps away for as long as it keeps focusing. ${NO_POWER}`,
      caption:
        "Stripes mark the tiles up to 4 steps from the North Rime Titan on f6 that it can aim at. Aimed at the South Vanguard on f9, the spell holds that one crosshatched tile.",
    },
    rules: ["7.2", "7.7"],
  },
  "stone-golem": {
    attack: {
      name: "Armor",
      text: "It aims at its own tile or one next to it and gives +30 Armor to every unit on that tile and its 4 neighbors, itself included, for as long as it keeps focusing. A unit keeps the bonus when it moves away.",
      caption:
        "Stripes mark the 5 tiles the North Granite Titan on f6 can aim at: its own and the 4 next to it. Aimed at f7, its spell covers the crosshatched cross of f7 and its 4 neighbors, its own tile f6 among them, so the Titan and the North Vanguards on e7 and g7 all gain +30 Armor.",
    },
    rules: ["7.13", "9.9"],
  },
  "dragon-tyrant": {
    attack: {
      name: "Fireball",
      text: "It fires along one of the 4 straight lines, up to 3 tiles, and the fireball hits the first unit on it, friend or foe.",
      caption: lineCaption(
        "Elder Drake",
        "its fireball travels the crosshatched line from f7 to f9 and hits only the first unit on it: the South Vanguard on f8, not the one on f9.",
      ),
    },
    notes: [dragonspeak("With a Wyrmcaller on its team, it gives its Power away")],
    rules: ["5.4", "5.5", "9.10"],
  },
  berserker: {
    attack: strike(
      "Ravager",
      "Claws",
      "the claws reach",
      " A hit adds 1 turn to the target's wait; a blocked attack doesn't.",
    ),
    rules: ["6.5", "9.11"],
  },
  "beast-rider": {
    attack: {
      name: "Polearm",
      text: "It strikes along one of the 4 straight lines, both of the next 2 tiles. Each unit gets its own chance to block, and the second is reached even when the first blocks.",
      caption: lineCaption(
        "Lancer",
        "its polearm reaches the 2 crosshatched tiles f7 and f8, striking both South Vanguards.",
      ),
    },
    rules: ["5.1", "9.4"],
  },
  "poison-wisp": {
    attack: {
      name: "Poison",
      text: "It poisons every unit on the 4 straight lines out to 2 tiles, 8 tiles in all, for as long as it keeps focusing. Poison deals 4 when it lands and 4 more at the end of every turn, either player's, which Armor doesn't reduce and which never takes a unit below 1 Hit point.",
      caption:
        "The North Blight Moth on f6 needs no aim: its poison reaches the 8 crosshatched tiles, 2 along each straight line, catching the South Vanguard on f8.",
    },
    notes: ["It is unharmed by the Mire Titan's Quake."],
    rules: ["5.24", "7.10", "7.11", "9.12"],
  },
  furgon: {
    attack: {
      name: "Summon",
      text: "It aims at a tile up to 2 steps away, its own included, and grows a Thornbush on every empty tile of that tile and its 4 neighbors. At least one of them must be empty. It never deals damage.",
      caption:
        "Stripes mark the tiles up to 2 steps from the North Thornkeeper on f6 that it can aim at. Aimed at f8, it grows a Thornbush on each empty crosshatched tile: f8 and its 4 neighbors.",
    },
    passive: {
      name: "Enraged",
      text: "When an enemy attack destroys a unit of its team that can move, its wait is cleared and it is enraged until the end of its side's next turn.",
    },
    special:
      "When it is enraged, it is its team's only Thornkeeper, and a Thornbush stands on every tile next to it, it can grow a Thornbush on every empty tile next to every enemy unit that can move. Then it is exhausted: it waits 6 of its side's turns, and until then it can't block or step aside.",
    rules: ["4.5", "9.13", "9.15", "9.16"],
  },
  shrub: {
    notes: [
      "The Thornkeeper grows it; no team can field one.",
      "It belongs to the Thornkeeper's side, has no Hit points, and can't act.",
      "It blocks movement and lines of sight.",
      "Any blockable or unblockable attack that reaches it destroys it; healing and focus spells pass it by.",
      "It never wilts.",
    ],
    rules: ["2.1", "9.14"],
  },
};
