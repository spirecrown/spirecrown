// @vitest-environment jsdom
//
// The unit guide's entries, each checked against docs/rules.md and the engine it is made from.
import {
  aimsAtSelf,
  apply,
  attackableTiles,
  attackArea,
  canSpecial,
  damage,
  distance,
  effects,
  forecast,
  hitChance,
  movableTiles,
  placesFor,
  TEAM_PLACES,
  TRAITS,
  unitLimit,
  UNITS,
} from "@spirecrown/engine";
import type { Command, GameEvent, GameState, Tile, UnitType } from "@spirecrown/engine";
import { afterEach, describe, expect, it, vi } from "vitest";
import { drawPosition, position, tileOf, unitAt, windowOf } from "../src/diagram";
import type { Diagram, Piece } from "../src/diagram";
import { STATS, UNIT_NAMES } from "../src/names";
import { tileName } from "../src/notation";
import { attackDiagram, movesDiagram, showUnitGuide, unitEntry } from "../src/unit-guide";
import { typeOfSlug, unitSlug } from "../src/unit-links";
import { UNIT_TEXT } from "../src/unit-text";
import { read, stubResize, words } from "./dom-helpers";

afterEach(() => {
  vi.unstubAllGlobals();
});

const TYPES = Object.keys(UNIT_NAMES) as UnitType[];
const SPEC = read("../docs/rules.md");
/** Every rule number of the spec. */
const RULES = [...SPEC.matchAll(/^\*\*(\d+\.\d+)/gm)].map(([, number]) => number ?? "");

function entry(type: UnitType): HTMLElement {
  return unitEntry(document, type);
}

/** The rule numbers an entry cites. */
function rulesOfEntry(type: UnitType): string[] {
  return words(entry(type).querySelector(".rule-numbers")).match(/\d+\.\d+/g) ?? [];
}

/** The guide, written into a fresh box. */
async function guide(): Promise<HTMLElement> {
  const root = document.createElement("div");
  await showUnitGuide(root);
  return root;
}

function names(tiles: Tile[]): string[] {
  return tiles.map(tileName).sort();
}

/** The tiles a drawn diagram marks with the pattern, by name, sorted. */
function marked(diagram: Diagram, pattern: string): string[] {
  const drawn = drawPosition(document, diagram);
  return [...drawn.querySelectorAll("[data-tile]")]
    .filter((cell) => cell.querySelector(`.highlight.${pattern}`))
    .map((cell) => cell.getAttribute("data-tile") ?? "")
    .sort();
}

/** Every string in the guide's words, with its links' addresses left out. */
function allText(): string[] {
  return Object.values(UNIT_TEXT)
    .flatMap((text) => [
      ...Object.values(text.attack ?? {}),
      ...Object.values(text.passive ?? {}),
      text.special ?? "",
      ...(text.notes ?? []),
    ])
    .map((words) => words.replace(/\]\([^)]*\)/g, "]"));
}

function events(state: GameState, command: Command): GameEvent[] {
  return apply(state, command, () => 99).events;
}

function hits(found: GameEvent[]): Map<string, number> {
  return new Map(
    found.flatMap((event) => (event.type === "hit" ? [[event.unit, event.damage] as const] : [])),
  );
}

/** The state with the unit on the tile changed. */
function patched(state: GameState, tile: string, change: object): GameState {
  const id = unitAt(state, tile).id;
  return {
    ...state,
    units: state.units.map((unit) => (unit.id === id ? { ...unit, ...change } : unit)),
  };
}

const at = (side: Piece["side"], type: UnitType, tile: string): Piece => ({ side, type, tile });

describe("unit guide: the words", () => {
  it("unit guide: every unit type has text, and every unit with an attack has its name, text, and caption", () => {
    expect(TYPES).toHaveLength(20);
    expect(Object.keys(UNIT_TEXT).sort()).toEqual(Object.keys(UNITS).sort());
    for (const type of TYPES) {
      const { attack } = UNIT_TEXT[type];
      if (UNITS[type].attack === "none") {
        expect(attack, type).toBeUndefined();
      } else {
        expect(attack?.name.trim(), type).toBeTruthy();
        expect(attack?.text.trim(), type).toBeTruthy();
        expect(attack?.caption.trim(), type).toBeTruthy();
      }
    }
    expect(UNIT_TEXT.shrub.attack).toBeUndefined();
  });

  it("unit guide: every note of section 9 is explained by an entry", async () => {
    const notes = RULES.filter((rule) => rule.startsWith("9."));
    const cited = [...(await guide()).querySelectorAll(".rule-numbers")].map(words).join(" ");
    expect(notes).toHaveLength(16);
    for (const note of notes) expect(cited, note).toMatch(new RegExp(`\\b${note}\\b`));
  });

  it("unit guide: every rule number an entry cites is in the spec", async () => {
    const lines = [...(await guide()).querySelectorAll(".rule-numbers")].map(words);
    expect(lines).toHaveLength(20);
    for (const line of lines) {
      expect(line).toMatch(/^Rules \d/);
      for (const [number] of line.matchAll(/\d+\.\d+/g)) expect(RULES, line).toContain(number);
    }
    expect(words(entry("scout").querySelector(".rule-numbers"))).toBe(
      "Rules 2.5, 3.12, 3.13, 5.4, 5.5, 5.7, and 9.1.",
    );
  });

  it("unit guide: units go by Spirecrown's names, never the original's", async () => {
    const shown = await guide();
    const text = [...allText(), words(shown)].join(" ");
    const originals = [
      ...TYPES.map((type) => type.replace(/-/g, " ")),
      ...["ward", "wards", "golem", "golems", "Tactics Arena"],
    ];
    for (const original of originals) {
      expect(text, original).not.toMatch(new RegExp(`\\b${original}\\b`, "i"));
    }
    for (const { name } of Object.values(UNIT_NAMES)) {
      for (const [found] of text.matchAll(new RegExp(`\\b${name}`, "gi"))) expect(found).toBe(name);
    }
    // The ids and links a reader can see in an address; a figure's <use> names its drawing by the
    // engine's type, which no address shows.
    const addresses = [...shown.querySelectorAll("[id], a[href]")].flatMap((element) => [
      element.id,
      element.getAttribute("href") ?? "",
    ]);
    for (const address of addresses) {
      for (const type of TYPES) {
        expect(address, type).not.toMatch(new RegExp(`(^|[#/-])${type}($|-)`));
      }
    }
  });

  it("unit guide: slugs are made from the names, unique, and read back", () => {
    expect(unitSlug("lightning-ward")).toBe("storm-spire");
    expect(unitSlug("knight")).toBe("vanguard");
    expect(unitSlug("dragon-tyrant")).toBe("elder-drake");
    expect(new Set(TYPES.map(unitSlug)).size).toBe(20);
    for (const type of TYPES) expect(typeOfSlug(unitSlug(type))).toBe(type);
    expect(typeOfSlug("knight")).toBeUndefined();
  });

  it("unit guide: the stats shown are the engine's", () => {
    for (const type of TYPES.filter((each) => each !== "shrub")) {
      const list = entry(type).querySelector("dl.unit-stats");
      expect([...(list?.querySelectorAll("dt") ?? [])].map(words), type).toEqual(
        STATS.map(({ name }) => name),
      );
      expect([...(list?.querySelectorAll("dd") ?? [])].map(words), type).toEqual(
        STATS.map(({ text }) => text(UNITS[type])),
      );
    }
    const movement = (type: UnitType) => words(entry(type).querySelectorAll("dl.unit-stats dd")[4]);
    expect(movement("mud-golem")).toBe("5, by teleport");
    expect(movement("knight")).toBe("3");
    const thornbush = entry("shrub");
    expect(thornbush.querySelector("dl")).toBeNull();
    expect(words(thornbush)).toContain(
      "It has no numbers: it can't act, and it is destroyed by any attack that can harm.",
    );
    expect(thornbush.querySelector("h3, .unit-diagrams")).toBeNull();
  });

  it("unit guide: each trait line appears exactly when the engine says it holds", () => {
    const lines: [string, (type: UnitType) => boolean][] = [
      ["A team may field only one.", (type) => unitLimit(type) === 1],
      ["A team may field up to 3.", (type) => unitLimit(type) === 3],
      [`It takes 2 of a team's ${TEAM_PLACES} places.`, (type) => placesFor(type) === 2],
      [
        "Its attack is blockable: it can be blocked from the front and side.",
        (type) => UNITS[type].attack === "blockable",
      ],
      [
        "Its attack is unblockable: only a Barrier stops it.",
        (type) => UNITS[type].attack === "unblockable",
      ],
      [
        "Its attack is a focus spell: it lasts while the unit keeps focusing, and nothing stops it.",
        (type) => UNITS[type].attack === "focus",
      ],
      ["Its attack heals and never harms.", (type) => UNITS[type].attack === "heal"],
      [
        "It never moves, and it faces no way, so it can't turn.",
        (type) => UNITS[type].movement === 0 && type !== "shrub",
      ],
      [
        "It teleports: it lands on any empty tile in reach, whatever stands between.",
        (type) => UNITS[type].teleports,
      ],
      ["It never steps aside to let a friend through.", (type) => TRAITS[type].holdsGround],
      [
        "It sits out its side's first turn when its side moves first.",
        (type) => TRAITS[type].opensWaiting,
      ],
    ];
    for (const type of TYPES) {
      const shown = [...entry(type).querySelectorAll(".unit-traits li")].map(words);
      for (const [line, holds] of lines)
        expect(shown.includes(line), `${type}: ${line}`).toBe(holds(type));
      expect(shown.length, type).toBe(lines.filter(([, holds]) => holds(type)).length);
    }
    const links = [...entry("scout").querySelectorAll(".unit-traits a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/rules#attack-kinds",
      "/rules#start",
    ]);
    expect(words(entry("shrub").querySelector(".unit-traits"))).toBe(
      "It never steps aside to let a friend through.",
    );
  });

  it("unit guide: specials are named as the game names them, and the always-on ones say so", () => {
    const titles = (type: UnitType) => [...entry(type).querySelectorAll("h3")].map(words);
    expect(titles("assassin")).toEqual(["Attack: Strike", "Last Rite"]);
    expect(titles("mud-golem")).toEqual(["Attack: Punch", "Quake"]);
    expect(titles("dragonspeaker-mage")).toEqual(["Attack: Fire", "Dragonspeak (always on)"]);
    expect(titles("furgon")).toEqual(["Attack: Summon", "Enraged (always on)", "Wild Growth"]);
  });

  // Review: both Spires said a blockable attack hurts one only while it focuses, but a paralyzed
  // unit can't block either (rule 7.7), and the Storm Spire never focuses.
  it("unit guide: a Spire's Block note names when a blockable attack hurts it, as the engine has it", () => {
    const note = (type: UnitType) =>
      (UNIT_TEXT[type].notes ?? []).find((each) => /Block/.test(each));
    expect(note("lightning-ward")).toMatch(/Block is 100, .* unless it is paralyzed\.$/);
    expect(note("barrier-ward")).toMatch(/Block is 100, .* unless it is focusing or paralyzed\.$/);
    expect(UNITS["lightning-ward"].attack).not.toBe("focus");
    // The North Vanguard on d6 keeps North in the game while its Spire is paralyzed, and takes the
    // Aegis Spire's Barrier.
    const keeper = at("north", "knight", "d6");
    for (const type of ["lightning-ward", "barrier-ward"] as const) {
      expect(UNITS[type].blocking, type).toBe(100);
      const state = position(
        [
          at("north", type, "f6"),
          keeper,
          at("south", "knight", "f7"),
          at("south", "frost-golem", "f9"),
        ],
        "south",
      );
      const chance = (from: GameState) =>
        hitChance(from, unitAt(from, "f7").id, unitAt(from, "f6").id);
      expect(chance(state), type).toBe(0);
      const held = apply(state, {
        type: "attack",
        unit: unitAt(state, "f9").id,
        target: { x: 5, y: 5 },
      }).state;
      expect(effects(held, unitAt(held, "f6").id).paralyzed, type).toBe(true);
      expect(chance(held), type).toBe(100);
    }
    const aegis = position([
      at("north", "barrier-ward", "f6"),
      keeper,
      at("south", "knight", "f7"),
    ]);
    const shielding = apply(aegis, {
      type: "attack",
      unit: unitAt(aegis, "f6").id,
      target: tileOf("d6"),
    }).state;
    expect(hitChance(shielding, unitAt(shielding, "f7").id, unitAt(shielding, "f6").id)).toBe(100);
  });

  // Review: the Flamecaster, which Dragonspeak also changes, said nothing of it, and the
  // Wyrmcaller's Dragonspeak named the Elder Drake without a link back.
  it("unit guide: on the page a unit's link goes to its entry, between every unit Dragonspeak changes", () => {
    const links: [UnitType, string, string][] = [
      ["dragon-tyrant", "Wyrmcaller", "#wyrmcaller"],
      ["pyromancer", "Wyrmcaller", "#wyrmcaller"],
      ["dragonspeaker-mage", "Elder Drake", "#elder-drake"],
    ];
    for (const [type, name, href] of links) {
      const link = entry(type).querySelector(`a[href="${href}"]`);
      expect(words(link), type).toBe(name);
      expect(link?.hasAttribute("data-unit"), type).toBe(false);
      expect(rulesOfEntry(type), type).toContain("9.10");
    }
  });
});

describe("unit guide: the diagrams", () => {
  it("unit guide: Moves dots exactly the unit's movable tiles from f6, and units that never move have the line instead", () => {
    for (const type of TYPES) {
      const diagram = movesDiagram(type);
      const figure = entry(type).querySelector('[id$="-moves"]');
      if (UNITS[type].movement === 0) {
        expect(diagram, type).toBeNull();
        expect(figure, type).toBeNull();
        continue;
      }
      const alone = position([at("north", type, "f6")]);
      const dots = marked(diagram as Diagram, "pattern-dots");
      expect(dots, type).toEqual(names(movableTiles(alone, unitAt(alone, "f6").id)));
      expect(dots.length, type).toBeGreaterThan(0);
      expect(figure, type).not.toBeNull();
    }
    for (const type of ["lightning-ward", "barrier-ward"] as const) {
      const name = UNIT_NAMES[type].name;
      const lines = [...entry(type).querySelectorAll(".unit-diagrams p")].map(words);
      expect(lines).toEqual([`The ${name} never moves.`]);
    }
    expect(words(entry("knight").querySelector("#vanguard-moves"))).toBe(
      "Dots mark every tile the Vanguard on f6 can reach with its Movement of 3 on an empty board, one step at a time to the north, east, south, or west.",
    );
    expect(words(entry("mud-golem").querySelector("#mire-titan-moves"))).toBe(
      "Dots mark every tile the Mire Titan on f6 can teleport to with its Movement of 5: any empty tile that many steps away or fewer, whatever stands between.",
    );
  });

  it("unit guide: Attack stripes and crosshatches exactly what the engine gives, with no stripes for units that aim at themselves", () => {
    const aims: Partial<Record<UnitType, [Piece[], string]>> = {
      knight: [[at("south", "knight", "f7")], "f7"],
      "mud-golem": [[at("south", "knight", "f7")], "f7"],
      berserker: [[at("south", "knight", "f7")], "f7"],
      scout: [[at("south", "knight", "f9")], "f9"],
      assassin: [[at("south", "knight", "f7"), at("north", "knight", "e6")], "f6"],
      cleric: [[at("north", "knight", "d8"), at("north", "knight", "h4")], "f6"],
      pyromancer: [[at("south", "knight", "f8"), at("south", "knight", "g8")], "f8"],
      "dragonspeaker-mage": [[at("south", "knight", "f8"), at("south", "knight", "g8")], "f8"],
      enchantress: [[at("south", "knight", "f8"), at("north", "knight", "e6")], "f6"],
      "dark-magic-witch": [[at("south", "knight", "f8"), at("south", "knight", "f9")], "f7"],
      "lightning-ward": [[at("south", "knight", "f8")], "f8"],
      "barrier-ward": [[at("north", "knight", "f8")], "f8"],
      "golem-ambusher": [[at("south", "knight", "f10")], "f10"],
      "frost-golem": [[at("south", "knight", "f9")], "f9"],
      "stone-golem": [[at("north", "knight", "e7"), at("north", "knight", "g7")], "f7"],
      "dragon-tyrant": [[at("south", "knight", "f8"), at("south", "knight", "f9")], "f7"],
      "beast-rider": [[at("south", "knight", "f7"), at("south", "knight", "f8")], "f7"],
      "poison-wisp": [[at("south", "knight", "f8")], "f6"],
      furgon: [[], "f8"],
    };
    expect(attackDiagram("shrub")).toBeNull();
    for (const type of TYPES.filter((each) => each !== "shrub")) {
      const [pieces, aim] = aims[type] ?? [[], ""];
      const state = position([at("north", type, "f6"), ...pieces]);
      const diagram = attackDiagram(type) as Diagram;
      expect(names(diagram.state().units), type).toEqual(names(state.units));
      const unit = unitAt(state, "f6").id;
      const stripes = marked(diagram, "pattern-stripes");
      expect(stripes, type).toEqual(
        aimsAtSelf(state, unit) ? [] : names(attackableTiles(state, unit)),
      );
      expect(marked(diagram, "pattern-hatch"), type).toEqual(
        names(attackArea(state, unit, tileOf(aim))),
      );
    }
  });

  it("unit guide: each attack caption's facts are the engine's", () => {
    const tiles = (type: UnitType, pattern: string) =>
      marked(attackDiagram(type) as Diagram, pattern);
    expect(tiles("pyromancer", "pattern-stripes")).toHaveLength(25);
    expect(tiles("lightning-ward", "pattern-stripes")).toHaveLength(25);
    expect(tiles("enchantress", "pattern-hatch")).toHaveLength(12);
    expect(tiles("poison-wisp", "pattern-hatch")).toHaveLength(8);
    expect(tiles("poison-wisp", "pattern-hatch")).toContain("f8");
    expect(tiles("dark-magic-witch", "pattern-hatch")).toEqual(["f10", "f7", "f8", "f9"]);
    expect(tiles("beast-rider", "pattern-hatch")).toEqual(["f7", "f8"]);
    expect(tiles("stone-golem", "pattern-hatch")).toEqual(["e7", "f6", "f7", "f8", "g7"]);
    expect(tiles("cleric", "pattern-hatch")).toEqual(["d8", "f6", "h4"]);
    expect(tiles("assassin", "pattern-hatch")).toEqual(["e6", "f5", "f7", "g6"]);
    expect(tiles("pyromancer", "pattern-hatch")).toEqual(["e8", "f7", "f8", "f9", "g8"]);
    expect(tiles("furgon", "pattern-hatch")).toEqual(["e8", "f7", "f8", "f9", "g8"]);
    for (const type of ["knight", "mud-golem", "berserker"] as const) {
      expect(tiles(type, "pattern-stripes"), type).toEqual(["e6", "f5", "f7", "g6"]);
      expect(tiles(type, "pattern-hatch"), type).toEqual(["f7"]);
    }
    // Review: these four captions left out the stripes their diagrams draw.
    for (const type of ["dark-magic-witch", "dragon-tyrant", "beast-rider"] as const) {
      expect(tiles(type, "pattern-stripes"), type).toEqual(["e6", "f5", "f7", "g6"]);
      expect(UNIT_TEXT[type].attack?.caption, type).toMatch(
        /^Stripes mark the 4 tiles next to .*, one on each straight line .* Aimed south, at f7,/,
      );
    }
    expect(tiles("stone-golem", "pattern-stripes")).toEqual(["e6", "f5", "f6", "f7", "g6"]);
    expect(UNIT_TEXT["stone-golem"].attack?.caption).toMatch(
      /^Stripes mark the 5 tiles .* its own and the 4 next to it\./,
    );
    // Review: the reaches the words give, held to the farthest stripe from f6.
    const reaches: [UnitType, number][] = [
      ["scout", 6],
      ["barrier-ward", 6],
      ["frost-golem", 4],
      ["pyromancer", 3],
      ["lightning-ward", 3],
      ["furgon", 2],
    ];
    for (const [type, steps] of reaches) {
      expect(UNIT_TEXT[type].attack?.text, type).toContain(`up to ${steps} steps`);
      const farthest = Math.max(
        ...tiles(type, "pattern-stripes").map((name) => distance(tileOf(name), tileOf("f6"))),
      );
      expect(farthest, type).toBe(steps);
    }
    const center = { x: 5, y: 5 };
    const thrown = tiles("golem-ambusher", "pattern-stripes").map((name) =>
      distance(unitAt(position([at("north", "knight", name)]), name), center),
    );
    expect(thrown.length).toBeGreaterThan(0);
    for (const steps of thrown) expect([4, 5]).toContain(steps);

    const drake = (attackDiagram("dragon-tyrant") as Diagram).state();
    const fireball = forecast(drake, unitAt(drake, "f6").id, { x: 5, y: 6 });
    expect(fireball.map(({ unit }) => unit)).toEqual([unitAt(drake, "f8").id]);
    expect(tiles("dragon-tyrant", "pattern-hatch")).toEqual(["f7", "f8", "f9"]);

    const flight = (attackDiagram("scout") as Diagram).state();
    const arrow = forecast(flight, unitAt(flight, "f6").id, { x: 5, y: 8 });
    expect(arrow.map(({ unit }) => unit)).toEqual([unitAt(flight, "f9").id]);
  });

  it("unit guide: the numbers in the text are the engine's", () => {
    const mender = patched(
      position([
        at("north", "cleric", "f6"),
        at("north", "knight", "d8"),
        at("north", "knight", "h4"),
      ]),
      "d8",
      { hp: 30 },
    );
    const healed = events(mender, {
      type: "attack",
      unit: unitAt(mender, "f6").id,
      target: { x: 5, y: 5 },
    });
    expect(healed).toContainEqual({ type: "heal", unit: unitAt(mender, "d8").id, amount: 12 });

    const shade = patched(
      position([
        at("north", "assassin", "f6"),
        at("south", "knight", "f7"),
        at("north", "knight", "e6"),
      ]),
      "f6",
      { hp: 4 },
    );
    const rite = hits(events(shade, { type: "special", unit: unitAt(shade, "f6").id }));
    expect(rite.get(unitAt(shade, "f7").id)).toBe(99);
    expect(rite.get(unitAt(shade, "e6").id)).toBe(99);
    expect(UNIT_TEXT.assassin.special).toContain("below 5");
    expect(canSpecial(patched(shade, "f6", { hp: 5 }), unitAt(shade, "f6").id)).toBe(false);

    const granite = position([at("north", "stone-golem", "f6"), at("north", "knight", "e7")]);
    const armored = apply(granite, {
      type: "attack",
      unit: unitAt(granite, "f6").id,
      target: { x: 5, y: 6 },
    }).state;
    expect(effects(armored, unitAt(armored, "e7").id).armorBonus).toBe(30);

    const quaking = position([
      at("north", "mud-golem", "f6"),
      at("north", "dark-magic-witch", "f7"),
      at("north", "dark-magic-witch", "f8"),
      at("north", "dark-magic-witch", "f9"),
      at("north", "poison-wisp", "e6"),
    ]);
    const quake = hits(events(quaking, { type: "special", unit: unitAt(quaking, "f6").id }));
    expect(["f7", "f8", "f9"].map((tile) => quake.get(unitAt(quaking, tile).id))).toEqual([
      15, 10, 5,
    ]);
    expect(quake.has(unitAt(quaking, "e6").id)).toBe(false);

    const moth = position([at("north", "poison-wisp", "f6"), at("south", "knight", "f8")]);
    const landed = apply(moth, {
      type: "attack",
      unit: unitAt(moth, "f6").id,
      target: { x: 5, y: 5 },
    });
    const sick = unitAt(moth, "f8").id;
    expect(hits(landed.events).get(sick)).toBe(4);
    // 4 more at the end of North's turn and of South's, then never below 1 Hit point.
    const ended = (state: GameState) => apply(state, { type: "pass" });
    const north = ended(landed.state);
    const south = ended(north.state);
    expect([hits(north.events).get(sick), hits(south.events).get(sick)]).toEqual([4, 4]);
    const weak = ended(patched(south.state, "f8", { hp: 3 }));
    expect(hits(weak.events).get(sick)).toBe(2);
    const last = ended(weak.state);
    expect(hits(last.events).has(sick)).toBe(false);
    expect(unitAt(last.state, "f8").hp).toBe(1);

    const ravager = position([at("north", "berserker", "f6"), at("south", "knight", "f7")]);
    const clawed = apply(
      ravager,
      { type: "attack", unit: unitAt(ravager, "f6").id, target: { x: 5, y: 6 } },
      () => 99,
    ).state;
    expect(unitAt(clawed, "f7").wait).toBe(unitAt(ravager, "f7").wait + 1);

    // A Thornbush on each tile next to the Thornkeeper, grown by its own Summon, then enraged. The
    // Vanguard on c3 keeps North's next turn from passing by itself while the Thornkeeper waits.
    const keeper = position([
      at("north", "furgon", "f6"),
      at("north", "knight", "c3"),
      at("south", "knight", "f10"),
    ]);
    const id = unitAt(keeper, "f6").id;
    const grown = [
      { type: "attack", unit: id, target: { x: 5, y: 5 } },
      { type: "pass" },
      { type: "pass" },
    ].reduce((state: GameState, command) => apply(state, command as Command).state, keeper);
    const ringed = patched(grown, "f6", { enraged: true, wait: 0 });
    const wild = apply(ringed, { type: "special", unit: id }).state;
    expect(unitAt(wild, "f6").wait).toBe(6);

    // Dragonspeak, with one caster (the Wyrmcaller), two, and three, against an Armor-0 Hexer.
    const casters = [
      ["dragonspeaker-mage"],
      ["dragonspeaker-mage", "pyromancer"],
      ["dragonspeaker-mage", "pyromancer", "pyromancer"],
    ] as const;
    const powers = casters.map((list) => {
      const team = position([
        at("north", "dragon-tyrant", "f6"),
        ...list.map((type, index) => at("north", type, ["d6", "h6", "f4"][index] ?? "")),
        at("south", "dark-magic-witch", "f8"),
      ]);
      const target = unitAt(team, "f8").id;
      return [
        damage(team, unitAt(team, "f6").id, target),
        damage(team, unitAt(team, "d6").id, target),
      ];
    });
    expect(powers).toEqual([
      [16, 27],
      [4, 27],
      [0, 24],
    ]);
  });

  it("unit guide: each diagram is an svg hidden from screen readers, named by its caption, with no roles and no tab stops", async () => {
    const boxes = [...(await guide()).querySelectorAll(".diagram")];
    expect(boxes).toHaveLength(36);
    for (const box of boxes) {
      expect(box.getAttribute("role")).toBe("img");
      const caption = box.closest("figure")?.querySelector("figcaption");
      expect(box.getAttribute("aria-labelledby")).toBe(caption?.id);
      expect(words(caption)).toBeTruthy();
      const drawn = box.querySelector("svg");
      expect(drawn?.getAttribute("aria-hidden")).toBe("true");
      expect(drawn?.querySelector("[role], [tabindex]")).toBeNull();
      expect(drawn?.hasAttribute("tabindex")).toBe(false);
    }
  });

  // Review: every box was a tab stop, though on a wide screen it doesn't scroll (WCAG 2.4.3).
  it("unit guide: a diagram's box is a tab stop only while it scrolls sideways", async () => {
    const resize = stubResize();
    const root = await guide();
    const stops = () => root.querySelectorAll('.diagram[tabindex="0"]').length;
    resize(320, 600);
    expect(stops()).toBe(36);
    resize(700, 600);
    expect(root.querySelectorAll(".diagram[tabindex]")).toHaveLength(0);
    resize(320, 600);
    expect(stops()).toBe(36);
  });

  it("unit guide: windowOf covers the pieces and the marks and one tile around, within the board", () => {
    const longbow = attackDiagram("scout") as Diagram;
    const shot = longbow.state();
    expect(windowOf(shot, longbow.marks?.(shot) ?? [])).toEqual({
      columns: [0, 10],
      rows: [0, 10],
    });
    const vanguard = movesDiagram("knight") as Diagram;
    const walk = vanguard.state();
    expect(windowOf(walk, vanguard.marks?.(walk) ?? [])).toEqual({ columns: [1, 9], rows: [1, 9] });
    const drawn = drawPosition(document, vanguard);
    const shown = [...drawn.querySelectorAll("[data-tile]")].map((cell) =>
      cell.getAttribute("data-tile"),
    );
    expect(shown).toContain("b2");
    expect(shown).not.toContain("a5");
    expect(shown).not.toContain("f11");
  });

  it("unit guide: a side with only Spires lends a Vanguard to start the game, and it is left off", () => {
    const spire = position([at("north", "lightning-ward", "f6"), at("south", "knight", "f8")]);
    expect(spire.units.map((unit) => unit.type).sort()).toEqual(["knight", "lightning-ward"]);
  });
});
