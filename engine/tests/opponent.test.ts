import { describe, expect, it } from "vitest";
import { apply, attackArea, chooseCommand, createGame, mulberry32, worth } from "../src/index";
import type { Command, Direction, GameState, Level, Side, Tile } from "../src/index";
import { arena, attack, DEFAULT_TEAM, NORTH_SPARE, SOUTH_SPARE, TYPES, unit } from "./helpers";

const LEVELS: Level[] = ["easy", "normal", "hard"];

/** Both sides' default teams, the commands of up to `limit` turns chosen by `levels`. */
function playGame(seed: number, levels: Record<Side, Level>, limit = 400): GameState {
  const random = mulberry32(seed);
  const rolls = mulberry32(seed + 1000);
  let state = createGame({ north: DEFAULT_TEAM, south: DEFAULT_TEAM, first: "north" });
  for (let count = 0; count < limit && !state.result; count++) {
    const command = chooseCommand(state, { level: levels[state.toMove], random });
    state = apply(state, command, () => rolls() * 100).state;
  }
  return state;
}

/** One command chooseCommand gave, and the state it was chosen in. */
interface Step {
  before: GameState;
  command: Command;
}

/** The commands chooseCommand gives the side to move until its turn ends, and the state after. */
function turnOf(state: GameState, level: Level, seed = 1): { state: GameState; steps: Step[] } {
  const random = mulberry32(seed);
  const rolls = mulberry32(seed + 1000);
  const side = state.toMove;
  const steps: Step[] = [];
  let current = state;
  while (current.toMove === side && !current.result && steps.length < 10) {
    const command = chooseCommand(current, { level, random });
    steps.push({ before: current, command });
    current = apply(current, command, () => rolls() * 100).state;
  }
  return { state: current, steps };
}

/** The direction from one tile to the tile beside it, or null when they are not side by side. */
function toward(from: Tile, to: Tile): Direction | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) + Math.abs(dy) !== 1) return null;
  if (dx !== 0) return dx > 0 ? "E" : "W";
  return dy > 0 ? "S" : "N";
}

describe("opponent: chooseCommand", () => {
  // Plan: every command chooseCommand returns is accepted by apply, at every level.
  it.each(LEVELS)(
    "opponent: every command at %s is accepted by apply over seeded games of up to 400 commands",
    (level) => {
      for (const seed of [1, 2]) {
        expect(() => playGame(seed, { north: level, south: level })).not.toThrow();
      }
    },
    60_000,
  );

  // Plan: the same state, level, and seed give the same command.
  it("opponent: the same state, level, and seed give the same command", () => {
    const state = playGame(7, { north: "normal", south: "normal" }, 6);
    for (const level of LEVELS) {
      const first = chooseCommand(state, { level, random: mulberry32(3) });
      const again = chooseCommand(state, { level, random: mulberry32(3) });
      expect(again).toEqual(first);
    }
  });

  // Plan: a Vanguard beside an enemy unit with 1 HP attacks it. A Mender cannot block, so the
  // hit is certain and no flanking move is worth more than the attack.
  it("opponent: it takes a free kill", () => {
    const state = arena(
      [["knight", 5, 4], NORTH_SPARE],
      [["cleric", 5, 5, { hp: 1 }], SOUTH_SPARE],
    );
    const command = chooseCommand(state, { level: "hard", random: mulberry32(1) });
    expect(command).toEqual(attack("n1", 5, 5));
  });

  // Plan: a Mender heals a badly hurt friend rather than passing.
  it("opponent: a Mender heals a badly hurt friend rather than passing", () => {
    const state = arena(
      [["cleric", 5, 4], ["knight", 5, 3, { hp: 10 }], NORTH_SPARE],
      [SOUTH_SPARE],
    );
    const { state: after } = turnOf(state, "hard");
    expect(unit(after, "n2").hp).toBeGreaterThan(10);
  });

  // Plan: after moving next to an enemy, a Vanguard faces it rather than turning its back.
  it("opponent: after moving next to an enemy, a Vanguard faces it", () => {
    const state = arena([["knight", 5, 3], NORTH_SPARE], [["knight", 5, 5], SOUTH_SPARE]);
    const { state: after } = turnOf(state, "hard");
    const mine = unit(after, "n1");
    const enemy = unit(after, "s1");
    const direction = toward(mine, enemy);
    expect(direction).not.toBeNull();
    expect(mine.facing).toBe(direction);
  });

  // Plan: it never attacks only its own units when an enemy is in reach. The Flamecaster's blast
  // is a cross, so aiming at the Vanguard beside it would reach friends alone.
  it.each(LEVELS)("opponent: at %s it never attacks only its own units", (level) => {
    const state = arena(
      [["pyromancer", 5, 4], ["knight", 4, 4], NORTH_SPARE],
      [["knight", 5, 6], SOUTH_SPARE],
    );
    for (const seed of [1, 2, 3, 4, 5]) {
      const { steps } = turnOf(state, level, seed);
      for (const { before, command } of steps) {
        if (command.type === "attack") {
          const area = attackArea(before, command.unit, command.target);
          const hit = before.units.filter((each) =>
            area.some((tile) => tile.x === each.x && tile.y === each.y),
          );
          expect(hit.some((each) => each.side === "south")).toBe(true);
        }
      }
    }
  });
});

describe("opponent: worth", () => {
  // Plan: worth is 0 for a Shrub and positive for every other unit.
  it("opponent: worth is 0 for a Shrub and positive for every other unit", () => {
    expect(worth("shrub")).toBe(0);
    for (const type of TYPES) expect(worth(type), type).toBeGreaterThan(0);
  });

  // Plan: an Elder Drake is worth more than a Longbow.
  it("opponent: an Elder Drake is worth more than a Longbow", () => {
    expect(worth("dragon-tyrant")).toBeGreaterThan(worth("scout"));
  });
});

describe("opponent: strength", () => {
  // Plan: Hard beats Easy in most of a handful of seeded games. This is the slow strength check:
  // it plays four full games, Hard on North in two and on South in the other two.
  it("opponent: Hard beats Easy in most of a handful of seeded games", () => {
    const seeds = [1, 2, 3, 4];
    const wins = seeds.filter((seed) => {
      const hard: Side = seed % 2 === 0 ? "north" : "south";
      const levels: Record<Side, Level> =
        hard === "north" ? { north: "hard", south: "easy" } : { north: "easy", south: "hard" };
      const { result } = playGame(seed, levels);
      return result?.kind === "win" && result.winner === hard;
    });
    expect(wins.length).toBeGreaterThan(seeds.length / 2);
  }, 120_000);
});

describe("opponent: draws", () => {
  // Review: a draw gives up only the material balance, so a side ahead plays on. With five passes
  // in a row, one more is a draw (rule 8.4); North is a Mender up.
  it.each(["normal", "hard"] as const)(
    "opponent: at %s, a side ahead does not pass into a draw",
    (level) => {
      const start = createGame({ north: DEFAULT_TEAM, south: DEFAULT_TEAM, first: "north" });
      const state: GameState = {
        ...start,
        units: start.units.filter((each) => each.id !== "s1"),
        passes: 5,
      };
      for (const seed of [1, 2, 3, 4, 5]) {
        expect(chooseCommand(state, { level, random: mulberry32(seed) }).type).not.toBe("pass");
      }
    },
  );

  // Review: after 29 quiet turns, a turn without contact is a draw (rule 8.5). North is a Mender
  // up and its Vanguard can reach the enemy's, so it makes contact.
  it("opponent: a side ahead makes contact rather than let 30 quiet turns draw", () => {
    const state: GameState = {
      ...arena([["knight", 5, 3], ["cleric", 5, 0], NORTH_SPARE], [["knight", 5, 6], SOUTH_SPARE]),
      quietTurns: 29,
    };
    for (const seed of [1, 2, 3]) expect(turnOf(state, "hard", seed).state.result).toBeNull();
  });
});
