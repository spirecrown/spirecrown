// The home page's picture of the board: a position the computer reached playing itself at Normal,
// drawn by the board's own code, with one of South's units aiming an attack. The first test keeps
// src/showcase.html equal to what the game draws now; when the board's look or the engine changes,
// it fails, and `pnpm --filter @spirecrown/web exec vitest run tests/showcase.test.ts -u` redraws
// it. CI never writes the file, only compares it.
import {
  abilities,
  attackableTiles,
  attackArea,
  chooseCommand,
  DEFAULT_TEAM,
} from "@spirecrown/engine";
import type { Side, Tile, UnitState } from "@spirecrown/engine";
import { rollAt } from "@spirecrown/protocol";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { createBoard } from "../src/board-view";
import { Match } from "../src/match";
import { unitName } from "../src/names";
import { tileName } from "../src/notation";

/** The seed of the game's draws, through the server's own dice. */
const SEED = "8422b61d7953caf35fa2f4bb6ef649ed1d5d50601791fd35de0fd8a606082e07";
/** Turn 38, both sides a unit down, South to move, and its Longbow's shot reaching three units. */
const COMMANDS = 93;

const natural = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/** The game after COMMANDS of the computer's commands at Normal, on both sides. */
function play(): Match {
  let draws = 0;
  const match = new Match({
    north: DEFAULT_TEAM,
    south: DEFAULT_TEAM,
    first: "north",
    roll: () => rollAt(SEED, draws++),
    // No turn ever runs out.
    now: () => 0,
  });
  for (let index = 0; index < COMMANDS; index += 1) {
    const command = chooseCommand(match.state, { level: "normal", seed: index });
    expect(match.play(command), `command ${index}`).toBe(true);
  }
  return match;
}

function standsOn(units: UnitState[], side: Side, tiles: Tile[]): UnitState[] {
  return units.filter(
    (unit) => unit.side === side && tiles.some((tile) => tile.x === unit.x && tile.y === unit.y),
  );
}

/**
 * Aims South's attack that reaches the most North units: over South's units that can attack, in id
 * order, and the tiles each can aim at, in name order, the first that reaches the most.
 */
function aim(match: Match): { attacker: UnitState; aimed: Tile } {
  const { state } = match;
  const attackers = state.units
    .filter((unit) => unit.side === "south" && abilities(state, unit.id).attack)
    .sort((a, b) => natural(a.id, b.id));
  let best: { attacker: UnitState; aimed: Tile; reached: number } | null = null;
  for (const attacker of attackers) {
    const tiles = attackableTiles(state, attacker.id).sort((a, b) =>
      natural(tileName(a), tileName(b)),
    );
    for (const aimed of tiles) {
      const reached = standsOn(state.units, "north", attackArea(state, attacker.id, aimed)).length;
      if (!best || reached > best.reached) best = { attacker, aimed, reached };
    }
  }
  if (!best) throw new Error("no South unit can attack");
  match.activate(best.attacker);
  match.setMode("attack");
  match.activate(best.aimed);
  return best;
}

/** The board as a picture: one image with a short name, and nothing in it to focus or read. */
function draw(match: Match, attacker: UnitState, aimed: Tile): string {
  const doc = new JSDOM().window.document;
  const board = createBoard(doc, () => undefined);
  board.update(match);
  const svg = board.element;
  // The board shares its highlight patterns and figures with the page; a picture on its own
  // carries the patterns and the figures it draws.
  const drawn = new Set([...svg.querySelectorAll("use")].map((use) => use.getAttribute("href")));
  const shared = [...(doc.querySelector("svg.shared")?.children ?? [])];
  svg.prepend(...shared.filter((each) => each.tagName === "defs" || drawn.has(`#${each.id}`)));
  for (const element of [svg, ...svg.querySelectorAll("*")]) {
    for (const name of element.getAttributeNames()) {
      if (/^(role|tabindex|data-.*|aria-.*)$/.test(name)) element.removeAttribute(name);
    }
  }
  // The stages, where the board's animation plays, are empty in a still picture.
  for (const element of svg.querySelectorAll(".focus-ring, title, .stage")) element.remove();
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "A Spirecrown board in the middle of a game");
  svg.setAttribute("focusable", "false");
  const caption =
    `Turn ${match.state.turn}: ${unitName(attacker)} aims at ${tileName(aimed)}. ` +
    "Striped tiles are where it can aim, and hatched tiles are what the attack reaches.";
  return `${svg.outerHTML}\n<figcaption>${caption}</figcaption>\n`;
}

let made: { match: Match; attacker: UnitState; aimed: Tile } | undefined;

function showcase() {
  if (!made) {
    const match = play();
    made = { match, ...aim(match) };
  }
  return made;
}

describe("showcase: the home page's picture of the board", () => {
  it("showcase: the picture in src/showcase.html is the one the game draws now", async () => {
    const { match, attacker, aimed } = showcase();
    await expect(draw(match, attacker, aimed)).toMatchFileSnapshot("../src/showcase.html");
  });

  it("showcase: every pattern the picture fills a tile with, and every figure it draws, is defined in it", () => {
    const { match, attacker, aimed } = showcase();
    const picture = draw(match, attacker, aimed);
    const used = new Set([...picture.matchAll(/(?:url\(|href=")#([\w-]+)/g)].map(([, id]) => id));
    for (const kind of ["pattern-", "figure-"]) {
      expect(
        [...used].some((id) => id?.startsWith(kind)),
        kind,
      ).toBe(true);
    }
    for (const id of used) expect(picture, id).toContain(`id="${id}"`);
  });

  it("showcase: the position is mid-game", () => {
    const { state } = showcase().match;
    expect(state.result).toBeNull();
    expect(state.turn).toBeGreaterThanOrEqual(10);
    for (const side of ["north", "south"] as const) {
      const left = state.units.filter((unit) => unit.side === side && unit.type !== "shrub");
      expect(left.length, side).toBeLessThan(DEFAULT_TEAM.length);
      expect(left.length, side).toBeGreaterThanOrEqual(5);
    }
    expect(state.toMove).toBe("south");
  });

  it("showcase: the aimed attack is South's and reaches at least two North units", () => {
    const { match } = showcase();
    const view = match.view();
    const selected = match.state.units.find((unit) => unit.id === view.selected);
    expect(selected?.side).toBe("south");
    expect(view.aimed).not.toBeNull();
    expect(standsOn(match.state.units, "north", view.area).length).toBeGreaterThanOrEqual(2);
  });
});
