import { formationTiles, TEAM_PLACES } from "@spirecrown/engine";
import type { Placement, Tile, UnitType } from "@spirecrown/engine";
import { describe, expect, it } from "vitest";
import { Builder, handText } from "../src/roster";
import { sorted, team } from "./helpers";

/** The nth formation tile: team() fills the first ones, so a later one is empty. */
function tileAt(index: number): Tile {
  const { x, y } = formationTiles()[index] as Tile;
  return { x, y };
}

function formationOf(builder: Builder): Placement[] {
  return sorted(builder.view().formation);
}

function countOf(builder: Builder, type: UnitType): number {
  return builder.view().formation.filter((unit) => unit.type === type).length;
}

/** Everything the builder said, whether it refused when the unit was chosen or when a tile was. */
function said(builder: Builder, type: UnitType, tile: Tile): string {
  builder.choose(type);
  const atChoice = builder.view().said ?? "";
  builder.activate(tile);
  return `${atChoice} ${builder.view().said ?? ""}`;
}

describe("roster: the builder", () => {
  it("roster: a roster unit placed twice in a row stays in hand and fills two tiles", () => {
    const builder = new Builder([]);
    builder.choose("cleric");
    builder.activate(tileAt(0));
    builder.activate(tileAt(1));
    expect(builder.view().formation).toHaveLength(2);
    expect(builder.view().hand).toEqual({ from: "roster", type: "cleric" });
    expect(builder.view().formation.every(({ type }) => type === "cleric")).toBe(true);
  });

  // Plan: a fourth Vanguard is refused with rule 2.5.
  it("roster: a fourth Vanguard is refused with rule 2.5 and the formation is unchanged", () => {
    const builder = new Builder(team(["knight", "knight", "knight"]));
    const before = formationOf(builder);
    const row = builder.view().roster.find(({ type }) => type === "knight");
    expect(row).toMatchObject({ placed: 3, limit: 3 });
    expect(row?.blocked).toMatch(/2\.5/);
    expect(said(builder, "knight", tileAt(3))).toMatch(/2\.5/);
    expect(formationOf(builder)).toEqual(before);
  });

  // Plan: an Elder Drake (the engine's Dragon Tyrant) with 9 places used is refused.
  it("roster: an Elder Drake with 9 places used is refused and the formation is unchanged", () => {
    const builder = new Builder(team(Array.from({ length: 9 }, () => "cleric" as const)));
    const before = formationOf(builder);
    expect(builder.view().placesUsed).toBe(9);
    expect(said(builder, "dragon-tyrant", tileAt(9))).toMatch(/needs 2 places.*9 of 10/);
    expect(formationOf(builder)).toEqual(before);
  });

  it("roster: placesUsed counts a placed Elder Drake as 2", () => {
    const builder = new Builder(team(["dragon-tyrant", "cleric", "cleric"]));
    expect(builder.view().placesUsed).toBe(4);
    expect(builder.view().placesUsed).toBeLessThanOrEqual(TEAM_PLACES);
  });

  it("roster: a field unit moves to an empty tile", () => {
    const builder = new Builder(team(["knight", "cleric"]));
    builder.activate(tileAt(0));
    expect(builder.view().hand).toEqual({ from: "field", tile: tileAt(0) });
    builder.activate(tileAt(5));
    expect(formationOf(builder)).toEqual(
      sorted([
        { type: "cleric", ...tileAt(1) },
        { type: "knight", ...tileAt(5) },
      ]),
    );
  });

  it("roster: a field unit swaps with another unit", () => {
    const builder = new Builder(team(["knight", "cleric"]));
    builder.activate(tileAt(0));
    builder.activate(tileAt(1));
    expect(formationOf(builder)).toEqual(
      sorted([
        { type: "cleric", ...tileAt(0) },
        { type: "knight", ...tileAt(1) },
      ]),
    );
  });

  // Plan: a roster unit dropped on a full tile replaces it only when the result is legal.
  it("roster: a roster unit dropped on a full tile replaces it when the result is legal", () => {
    const builder = new Builder(team(Array.from({ length: 10 }, () => "cleric" as const)));
    builder.choose("knight");
    builder.activate(tileAt(3));
    expect(countOf(builder, "knight")).toBe(1);
    expect(countOf(builder, "cleric")).toBe(9);
    expect(builder.view().formation.find(({ type }) => type === "knight")).toMatchObject(tileAt(3));
  });

  it("roster: a roster unit dropped on a full tile leaves it when the result is not legal", () => {
    const builder = new Builder(team(["knight", "knight", "knight", "cleric"]));
    const before = formationOf(builder);
    builder.choose("knight");
    builder.activate(tileAt(3));
    expect(formationOf(builder)).toEqual(before);
    expect(builder.view().said).toMatch(/2\.5/);
  });

  it("roster: Remove, then Undo, restores the formation", () => {
    const builder = new Builder(team(["knight", "cleric", "scout"]));
    const before = formationOf(builder);
    builder.remove(tileAt(1));
    expect(builder.view().formation).toHaveLength(2);
    builder.undo();
    expect(formationOf(builder)).toEqual(before);
  });

  it("roster: Clear, then Undo, restores the formation", () => {
    const builder = new Builder(team(["knight", "cleric", "scout"]));
    const before = formationOf(builder);
    builder.clear();
    expect(builder.view().formation).toEqual([]);
    builder.undo();
    expect(formationOf(builder)).toEqual(before);
  });

  it("roster: a field of only Spires reports rule 2.3 in broken", () => {
    const builder = new Builder(team(["lightning-ward", "barrier-ward"]));
    expect(builder.view().broken).toEqual(["2.3"]);
  });
});

describe("roster: review fixes", () => {
  // Review: a replacement happens only when the result is legal, rule 2.3 included.
  it("roster: a replacement that would leave no unit that moves is refused with rule 2.3", () => {
    const builder = new Builder(team(["knight", "lightning-ward"]));
    const before = formationOf(builder);
    builder.choose("barrier-ward");
    builder.activate(tileAt(0));
    expect(formationOf(builder)).toEqual(before);
    expect(builder.view().said).toMatch(/can't replace Vanguard.*rule 2\.3/);
  });
});

describe("roster: accessibility review", () => {
  // Review: the unit in hand is shown as text, not only as a filled button or a ring.
  it("roster: handText names the unit in hand and where it came from", () => {
    const builder = new Builder(team(["knight"]));
    expect(handText(builder.view())).toBe("Nothing in hand.");
    builder.choose("cleric");
    expect(handText(builder.view())).toBe("In hand: Mender, from the roster.");
    builder.cancel();
    builder.activate(tileAt(0));
    expect(handText(builder.view())).toMatch(/^In hand: Vanguard, picked up from \w\d+\.$/);
  });
});
