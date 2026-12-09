import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { apply, chooseCommand, createGame, mulberry32 } from "../src/index";
import type { GameState, Level, Placement, Side } from "../src/index";
import { DEFAULT_TEAM } from "./helpers";

/** Where the games are kept: the Rust crate replays the same file. */
const FILE = new URL(
  "../../crates/spirecrown-engine/tests/data/opponent-games.json",
  import.meta.url,
);

/** The most commands a self-play game is given, as in the opponent tests. */
const GAME_LIMIT = 400;

/** Teams that bring in the unit types the default team lacks: golems, wards, dragons, Furgon. */
const TEAMS: Record<string, Placement[]> = {
  default: DEFAULT_TEAM,
  golems: [
    { type: "mud-golem", x: 2, y: 1 },
    { type: "frost-golem", x: 4, y: 1 },
    { type: "stone-golem", x: 6, y: 1 },
    { type: "golem-ambusher", x: 8, y: 1 },
    { type: "barrier-ward", x: 5, y: 0 },
    { type: "lightning-ward", x: 3, y: 0 },
    { type: "knight", x: 4, y: 2 },
    { type: "knight", x: 6, y: 2 },
    { type: "poison-wisp", x: 5, y: 3 },
    { type: "cleric", x: 7, y: 0 },
  ],
  dragon: [
    { type: "dragon-tyrant", x: 5, y: 1 },
    { type: "dragonspeaker-mage", x: 4, y: 0 },
    { type: "pyromancer", x: 6, y: 0 },
    { type: "furgon", x: 5, y: 2 },
    { type: "berserker", x: 3, y: 2 },
    { type: "beast-rider", x: 7, y: 2 },
    { type: "assassin", x: 2, y: 2 },
    { type: "scout", x: 8, y: 2 },
    { type: "dark-magic-witch", x: 3, y: 1 },
  ],
  mixed: [
    { type: "knight", x: 4, y: 2 },
    { type: "knight", x: 6, y: 2 },
    { type: "enchantress", x: 5, y: 0 },
    { type: "poison-wisp", x: 3, y: 1 },
    { type: "berserker", x: 7, y: 1 },
    { type: "beast-rider", x: 2, y: 2 },
    { type: "furgon", x: 8, y: 2 },
    { type: "cleric", x: 5, y: 1 },
    { type: "frost-golem", x: 4, y: 1 },
  ],
};

/** Six pairings of the three levels, north's first. */
const LEVEL_PAIRS: [Level, Level][] = [
  ["hard", "hard"],
  ["normal", "normal"],
  ["easy", "easy"],
  ["hard", "normal"],
  ["normal", "easy"],
  ["easy", "hard"],
];

const GAMES = 24;

interface Game {
  name: string;
  setup: { north: Placement[]; south: Placement[]; first: Side };
  levels: { north: Level; south: Level };
  /** The seed of the game's generators: choices draw from it, block draws from seed + 1000. */
  seed: number;
  commands: number;
  final: GameState;
}

/** The item a counter points at, wrapping round the list; a record is looked up by its key. */
function pick<T>(items: T[] | Record<string, T>, at: number | string): T {
  const found = Array.isArray(items) ? items[Number(at) % items.length] : items[at];
  if (found === undefined) throw new Error(`nothing at ${at}`);
  return found;
}

/** The setup of game number `index`: the four teams and the six pairings of levels, mixed. */
function setupOf(index: number): Omit<Game, "commands" | "final"> {
  const names = Object.keys(TEAMS);
  const north = pick(names, index);
  const south = pick(names, Math.floor(index / names.length));
  const [northLevel, southLevel] = pick(LEVEL_PAIRS, index);
  return {
    name: `${north} (${northLevel}) against ${south} (${southLevel})`,
    setup: {
      north: pick(TEAMS, north),
      south: pick(TEAMS, south),
      first: index % 2 === 0 ? "north" : "south",
    },
    levels: { north: northLevel, south: southLevel },
    seed: 100 + index,
  };
}

/** Plays a game as the web game does: each choice gets a fresh seed, drawn from the game's seed. */
function play(game: Omit<Game, "commands" | "final">): { commands: number; final: GameState } {
  const seeds = mulberry32(game.seed);
  const rolls = mulberry32(game.seed + 1000);
  let state = createGame(game.setup);
  let commands = 0;
  while (commands < GAME_LIMIT && !state.result) {
    const level = game.levels[state.toMove];
    const random = mulberry32(Math.floor(seeds() * 2 ** 32));
    const command = chooseCommand(state, { level, random });
    state = apply(state, command, () => rolls() * 100).state;
    commands++;
  }
  return { commands, final: state };
}

function record(): Game[] {
  const games = Array.from({ length: GAMES }, (_, index) => {
    const setup = setupOf(index);
    return { ...setup, ...play(setup) };
  });
  writeFileSync(FILE, `${JSON.stringify(games)}\n`);
  return games;
}

/** The recorded games, or new ones when the run is told to record again: `RECORD=1 pnpm test`. */
function load(): Game[] {
  if (process.env["RECORD"] === "1") return record();
  return JSON.parse(readFileSync(FILE, "utf8")) as Game[];
}

describe("opponent games: recorded self-play", () => {
  it("opponent games: every recorded game ends in its recorded state after its recorded number of commands", () => {
    const games = load();
    expect(games).toHaveLength(GAMES);
    for (const game of games) {
      const replayed = play(game);
      expect(replayed.commands, game.name).toBe(game.commands);
      expect(replayed.final, game.name).toEqual(game.final);
    }
  }, 300_000);
});
