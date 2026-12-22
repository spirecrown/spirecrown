// @vitest-environment jsdom
//
// The rules page's seven diagrams, each checked against the engine it is drawn from.
import {
  apply,
  attackableTiles,
  attackArea,
  boardTiles,
  createGame,
  DEFAULT_TEAM,
  distance,
  effects,
  hitChance,
  movableTiles,
} from "@spirecrown/engine";
import type { Command, GameState } from "@spirecrown/engine";
import { describe, expect, it } from "vitest";
import { afterNextFrame } from "../src/dom";
import { statusMarks } from "../src/names";
import { parseTile, tileName } from "../src/notation";
import { position, unitAt } from "../src/diagram";
import { DIAGRAMS, drawDiagram, drawDiagrams } from "../src/rules-diagrams";
import type { DiagramName } from "../src/rules-diagrams";
import { showPage } from "./dom-helpers";

const NAMES = Object.keys(DIAGRAMS) as DiagramName[];

/** What the diagram shows on each tile that `selector` finds something on, by tile name. */
function shown(name: DiagramName, selector: string): Map<string, string[]> {
  const drawn = drawDiagram(document, name);
  const found = new Map<string, string[]>();
  for (const cell of drawn.querySelectorAll("[data-tile]")) {
    const texts = [...cell.querySelectorAll(selector)].map(
      (each) => each.textContent?.trim() ?? "",
    );
    if (texts.length > 0) found.set(cell.getAttribute("data-tile") ?? "", texts);
  }
  return found;
}

/** The tiles the diagram highlights with the pattern, by name, sorted. */
function marked(name: DiagramName, pattern: string): string[] {
  return [...shown(name, `.highlight.${pattern}`).keys()].sort();
}

function names(tiles: { x: number; y: number }[]): string[] {
  return tiles.map(tileName).sort();
}

describe("diagrams", () => {
  it("diagrams: each is drawn as an svg hidden from screen readers, with no grid role and no tab stops", () => {
    for (const name of NAMES) {
      const drawn = drawDiagram(document, name);
      expect(drawn.tagName.toLowerCase(), name).toBe("svg");
      expect(drawn.getAttribute("aria-hidden"), name).toBe("true");
      expect(drawn.hasAttribute("role"), name).toBe(false);
      expect(drawn.querySelector("[role]"), name).toBeNull();
      expect(drawn.querySelector("[tabindex]"), name).toBeNull();
      expect(drawn.hasAttribute("tabindex"), name).toBe(false);
    }
  });

  it("diagrams: board writes each of the 109 tiles' names on it", () => {
    const drawn = drawDiagram(document, "board");
    const written = [...drawn.querySelectorAll(".tile-words")].map((each) => each.textContent);
    expect(written).toEqual(boardTiles().map(tileName));
    expect(written).toHaveLength(109);
    expect(drawn.querySelector(".token")).toBeNull();
  });

  it("diagrams: start shows a wait of 1 on exactly the North units that open waiting", () => {
    const waits = shown("start", ".wait text");
    expect(Object.fromEntries(waits)).toEqual({ c2: ["1"], d2: ["1"], h2: ["1"], j3: ["1"] });
    const game = createGame({ north: DEFAULT_TEAM, south: DEFAULT_TEAM, first: "north" });
    const waiting = game.units.filter((unit) => unit.wait > 0);
    expect(waiting.every((unit) => unit.side === "north" && unit.wait === 1)).toBe(true);
    expect(waiting.map(tileName).sort()).toEqual([...waits.keys()].sort());
    expect(drawDiagram(document, "start").querySelectorAll(".token")).toHaveLength(20);
  });

  it("diagrams: moving dots exactly the Vanguard's movable tiles, f8 among them and d5 not", () => {
    const state = DIAGRAMS.moving.state();
    const vanguard = unitAt(state, "f5");
    expect(vanguard.type).toBe("knight");
    const dots = marked("moving", "pattern-dots");
    expect(dots).toEqual(names(movableTiles(state, vanguard.id)));
    expect(dots).toContain("f8");
    expect(dots).not.toContain("d5");
  });

  it("diagrams: attacking stripes the Flamecaster's 25 targets and crosshatches f6, e7, f7, g7, and f8", () => {
    const state = DIAGRAMS.attacking.state();
    const caster = unitAt(state, "f5");
    expect(caster.type).toBe("pyromancer");
    const stripes = marked("attacking", "pattern-stripes");
    expect(stripes).toEqual(names(attackableTiles(state, caster.id)));
    expect(stripes).toHaveLength(25);
    const hatch = marked("attacking", "pattern-hatch");
    expect(hatch).toEqual(names(attackArea(state, caster.id, { x: 5, y: 6 })));
    expect(hatch).toEqual(["e7", "f6", "f7", "f8", "g7"]);
  });

  it("diagrams: blocking writes the engine's chance on every tile 1 to 3 steps from the Vanguard, 20 in front, 60 to the sides, 100 behind", () => {
    const written = shown("blocking", ".tile-words");
    const center = { x: 5, y: 5 };
    const near = boardTiles().filter((tile) => distance(tile, center) >= 1);
    expect([...written.keys()].sort()).toEqual(
      names(near.filter((tile) => distance(tile, center) <= 3)),
    );
    for (const [tile, [number]] of written) {
      const shot = position([
        { side: "south", type: "knight", tile: "f6", facing: "N" },
        { side: "north", type: "scout", tile },
      ]);
      expect(Number(number), tile).toBe(
        hitChance(shot, unitAt(shot, tile).id, unitAt(shot, "f6").id),
      );
    }
    const read = (tile: string) => written.get(tile)?.[0];
    for (const tile of ["f5", "e5", "g5"]) expect(read(tile), tile).toBe("20");
    for (const tile of ["d6", "h6"]) expect(read(tile), tile).toBe("60");
    for (const tile of ["f7", "e7", "g7"]) expect(read(tile), tile).toBe("100");
    expect(written.has("f6")).toBe(false);
  });

  it("diagrams: recovery's waits are what the engine gives a Flamecaster after moving and attacking, moving, and attacking", () => {
    const start = position([
      { side: "north", type: "pyromancer", tile: "f5" },
      { side: "south", type: "knight", tile: "f9" },
    ]);
    const caster = unitAt(start, "f5").id;
    const move: Command = { type: "move", unit: caster, to: { x: 5, y: 3 } };
    const attack: Command = { type: "attack", unit: caster, target: { x: 5, y: 6 } };
    const waitAfter = (commands: Command[]) => {
      const end = [...commands, { type: "pass" } as const].reduce(
        (state: GameState, command) => apply(state, command).state,
        start,
      );
      return end.units.find((unit) => unit.id === caster)?.wait;
    };
    const waits = [waitAfter([move, attack]), waitAfter([move]), waitAfter([attack])];
    expect(waits).toEqual([3, 1, 2]);
    const badges = shown("recovery", ".wait text");
    expect(["d5", "f5", "h5"].map((tile) => Number(badges.get(tile)?.[0]))).toEqual(waits);
    expect(badges.size).toBe(3);
  });

  it("diagrams: focus marks the Mesmer F and exactly e6, f8, and h6 Z", () => {
    const state = DIAGRAMS.focus.state();
    const marks = shown("focus", ".status text");
    for (const unit of state.units) {
      const expected = statusMarks(effects(state, unit.id)).map(({ mark }) => mark);
      expect(marks.get(tileName(unit)) ?? [], tileName(unit)).toEqual(expected);
    }
    expect(Object.fromEntries(marks)).toEqual({ f6: ["F"], e6: ["Z"], f8: ["Z"], h6: ["Z"] });
    expect(unitAt(state, "f9").type).toBe("berserker");
  });

  it("diagrams: drawDiagrams fills every box under the root once, and drawing twice adds nothing", async () => {
    const root = document.createElement("div");
    for (const name of NAMES) {
      const box = document.createElement("div");
      box.dataset["diagram"] = name;
      root.append(box);
    }
    root.append(document.createElement("p"));
    await drawDiagrams(root);
    await drawDiagrams(root);
    expect(root.querySelectorAll("svg")).toHaveLength(NAMES.length);
    for (const box of root.querySelectorAll("[data-diagram]")) {
      expect(box.children).toHaveLength(1);
      expect(box.firstElementChild?.tagName.toLowerCase()).toBe("svg");
    }
  });

  // CI: the seven drawn in one task held the page up for 288 ms, over its 200 ms budget.
  it("diagrams: drawDiagrams draws each diagram after the last is on screen", async () => {
    showPage("rules");
    const drawn = () => document.querySelectorAll("[data-diagram] svg").length;
    const drawing = drawDiagrams(document);
    expect(drawn()).toBe(0);
    await afterNextFrame();
    expect(drawn()).toBe(1);
    await afterNextFrame();
    expect(drawn()).toBe(2);
    await drawing;
    expect(drawn()).toBe(7);
  });

  it("diagrams: a position refuses a piece off the board, and no unit stands on an empty tile", () => {
    expect(() => position([{ side: "north", type: "knight", tile: "a1" }])).toThrow(/a1/);
    expect(() => unitAt(position([]), "f6")).toThrow(/f6/);
    expect(position([]).units).toEqual([]);
    expect(parseTile("f6")).toEqual({ x: 5, y: 5 });
  });
});
