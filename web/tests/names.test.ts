import { UNITS } from "@spirecrown/engine";
import type { UnitState, UnitType } from "@spirecrown/engine";
import { describe, expect, it } from "vitest";
import { blockingText, SIDE_NAMES, SPECIAL_NAMES, STATS, UNIT_NAMES } from "../src/names";
import { builtPage } from "./dom-helpers";

const TYPES = Object.keys(UNITS) as UnitType[];

/** The original's name for an engine id: "dragonspeaker-mage" is "Dragonspeaker Mage". */
function original(id: string): string {
  return id
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

describe("names", () => {
  it("names: every engine UnitType has a name and a two-letter glyph", () => {
    expect(TYPES).toHaveLength(20);
    for (const type of TYPES) {
      expect(UNIT_NAMES[type].name.trim(), type).not.toBe("");
      expect(UNIT_NAMES[type].glyph, type).toMatch(/^[A-Za-z]{2}$/);
    }
  });

  it("names: every glyph is unique", () => {
    const glyphs = TYPES.map((type) => UNIT_NAMES[type].glyph);
    expect(new Set(glyphs).size).toBe(glyphs.length);
  });

  it("names: no name is one of the original's names", () => {
    const originals = TYPES.map((type) => original(type).toLowerCase());
    expect(originals).toContain("dragonspeaker mage");
    expect(originals).toContain("shrub");
    for (const type of TYPES) {
      expect(originals, type).not.toContain(UNIT_NAMES[type].name.toLowerCase());
    }
  });

  it("Spirecrown's unit names: the table gives each unit its name and glyph", () => {
    const table: Record<UnitType, [string, string]> = {
      knight: ["Vanguard", "Va"],
      scout: ["Longbow", "Lb"],
      assassin: ["Shade", "Sh"],
      cleric: ["Mender", "Me"],
      pyromancer: ["Flamecaster", "Fc"],
      enchantress: ["Mesmer", "Ms"],
      "dragonspeaker-mage": ["Wyrmcaller", "Wc"],
      "dark-magic-witch": ["Hexer", "Hx"],
      "lightning-ward": ["Storm Spire", "SS"],
      "barrier-ward": ["Aegis Spire", "AS"],
      "mud-golem": ["Mire Titan", "MT"],
      "golem-ambusher": ["Boulder Titan", "BT"],
      "frost-golem": ["Rime Titan", "RT"],
      "stone-golem": ["Granite Titan", "GT"],
      "dragon-tyrant": ["Elder Drake", "ED"],
      berserker: ["Ravager", "Rv"],
      "beast-rider": ["Lancer", "La"],
      "poison-wisp": ["Blight Moth", "BM"],
      furgon: ["Thornkeeper", "Tk"],
      shrub: ["Thornbush", "Tb"],
    };
    for (const type of TYPES) {
      expect([UNIT_NAMES[type].name, UNIT_NAMES[type].glyph], type).toEqual(table[type]);
    }
  });

  // The unit guide: the panel, the roster, and the guide name a unit's numbers as How to play does.
  it("names: STATS names the six numbers as How to play does, in its order, for a type and for a unit on the board", () => {
    const names = STATS.map(({ name }) => name);
    expect(names).toEqual(["Hit points", "Power", "Armor", "Block", "Movement", "Recovery"]);
    const explained = [...builtPage("rules.html").querySelectorAll("#numbers ~ dl.stats dt")].map(
      (term) => term.textContent,
    );
    expect(explained).toEqual(names);
    const written = (type: keyof typeof UNITS) => STATS.map(({ text }) => text(UNITS[type]));
    expect(written("knight")).toEqual(["50", "22", "25", "80%", "3", "1"]);
    expect(written("mud-golem")[4]).toBe("5, by teleport");
    const unit = { hp: 30, blockModifier: 48 } as UnitState;
    const [hp, , , block] = STATS.map(({ text }) => text(UNITS.knight, unit));
    expect([hp, block]).toEqual(["30 of 50", "80%, modifier +48"]);
  });

  it("names.ts: the sides are North and South, and the three specials have their names", () => {
    expect(SIDE_NAMES).toEqual({ north: "North", south: "South" });
    expect(SPECIAL_NAMES).toEqual({
      assassin: "Last Rite",
      "mud-golem": "Quake",
      furgon: "Wild Growth",
    });
  });

  // Plan: the number shown is the modifier rounded down, and nothing is added when that is 0.
  it("names: the Block line gives the modifier rounded down, and nothing when that is 0", () => {
    expect(blockingText(80, 0)).toBe("80%");
    expect(blockingText(80, 48)).toBe("80%, modifier +48");
    expect(blockingText(80, 49.5)).toBe("80%, modifier +49");
    expect(blockingText(80, -12.6)).toBe("80%, modifier −13");
    expect(blockingText(0, 0)).toBe("0%");
    expect(blockingText(80, undefined)).toBe("80%");
  });
});
