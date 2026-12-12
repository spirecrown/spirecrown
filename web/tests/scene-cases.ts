// The commands whose scenes the tests of the scene and of the stage play, each built afresh.
import { aimsAtSelf, apply, attackableTiles, attackArea, UNITS } from "@spirecrown/engine";
import type { Command, GameEvent, GameState, Tile, UnitState, UnitType } from "@spirecrown/engine";
import { scene } from "../src/scene";
import type { Timed } from "../src/scene";
import { arena, HITS, played, unitOf } from "./helpers";
import type { Piece } from "./helpers";

/** A command as the board receives it: the states around it, and the engine's events. */
export interface Shown {
  command: Command;
  roll: () => number;
  before: GameState;
  events: GameEvent[];
  after: GameState;
  timed: Timed[];
}

/** Applies the commands in turn and gives the last one's scene. */
export function shown(state: GameState, commands: Command[], roll = HITS): Shown {
  const all = played(state, commands, roll);
  const before = all.at(-2)?.state ?? state;
  const [last, command] = [all.at(-1), commands.at(-1)];
  if (!last || !command) throw new Error("no command was given");
  return {
    command,
    roll,
    before,
    events: last.events,
    after: last.state,
    timed: scene(before, last.events, last.state),
  };
}

export const move = (unit: string, x: number, y: number): Command => ({
  type: "move",
  unit,
  to: { x, y },
});
export const attack = (unit: string, x: number, y: number): Command => ({
  type: "attack",
  unit,
  target: { x, y },
});
export const special = (unit: string): Command => ({ type: "special", unit });
export const PASS: Command = { type: "pass" };

/** A knight far from the middle, so that each side keeps a mobile unit it can command. */
export const NORTH_SPARE: Piece = ["knight", 8, 0];
export const SOUTH_SPARE: Piece = ["knight", 2, 10];
export const SHRUB: Partial<UnitState> = { type: "shrub", facing: null, hp: 0 };

/** The scenes of the tests below, built afresh wherever they are needed. */
export const WALK = () => shown(arena([["knight", 5, 5]], [SOUTH_SPARE]), [move("n1", 5, 8)]);
export const THROUGH = () =>
  shown(
    arena(
      [
        ["knight", 5, 5],
        ["cleric", 5, 6],
      ],
      [SOUTH_SPARE],
    ),
    [move("n1", 5, 7)],
  );
export const TELEPORT = () =>
  shown(arena([["mud-golem", 5, 5], NORTH_SPARE], [SOUTH_SPARE]), [move("n1", 7, 7)]);
/** North's knight at (5, 5) and south's at (5, 6), side by side, the second facing west. */
export const SIDE_ON = (roll = HITS) =>
  shown(
    arena([["knight", 5, 5], NORTH_SPARE], [["knight", 5, 6, { facing: "W" }], SOUTH_SPARE]),
    [attack("n1", 5, 6)],
    roll,
  );

/**
 * Each type's ordinary attack, n1 on (5, 5), on the first tile it can aim at whose area holds a
 * unit, among a hurt friend and enemies near and far.
 */
export function ordinary(type: UnitType): Shown {
  const state = arena(
    [[type, 5, 5], ["knight", 4, 4, { hp: 10 }], NORTH_SPARE],
    [["knight", 5, 6], ["knight", 5, 9], SOUTH_SPARE],
  );
  const self = { x: 5, y: 5 };
  const aims = aimsAtSelf(state, "n1") ? [self] : attackableTiles(state, "n1");
  const aimed = aims.find((tile) =>
    attackArea(state, "n1", tile).some((each) =>
      state.units.some((unit) => unit.x === each.x && unit.y === each.y),
    ),
  );
  if (!aimed) throw new Error(`${type} reaches no unit`);
  return shown(state, [attack("n1", aimed.x, aimed.y)]);
}

/** The Desperation Attack: north's Assassin at 4 hit points, between two south knights. */
export const DESPERATION = () =>
  shown(
    arena(
      [["assassin", 5, 5, { hp: 4 }], NORTH_SPARE],
      [["knight", 5, 6], ["knight", 6, 5], SOUTH_SPARE],
    ),
    [special("n1")],
  );

/** The quake, with south's clerics at distance 1, 2, and 3 from the Mire Titan. */
export const QUAKE = () =>
  shown(
    arena(
      [["mud-golem", 5, 5], NORTH_SPARE],
      [["cleric", 5, 6], ["cleric", 5, 7], ["cleric", 5, 8], SOUTH_SPARE],
    ),
    [special("n1")],
  );

/** The Enraged Attack: a Furgon ringed by Thornbushes, and `enemies` south knights in the open. */
export function enraged(enemies: Tile[]): Shown {
  const ring: Piece[] = [
    ["knight", 5, 1, SHRUB],
    ["knight", 4, 2, SHRUB],
    ["knight", 6, 2, SHRUB],
    ["knight", 5, 3, SHRUB],
  ];
  const south = enemies.map(({ x, y }): Piece => ["knight", x, y]);
  return shown(arena([["furgon", 5, 2, { enraged: true }], ...ring], south), [special("n1")]);
}
export const ENRAGED = () => enraged([{ x: 2, y: 8 }]);

/** The enchantress at (5, 5) with three south knights around her, paralyzed and then let go. */
export const PARALYZE = () =>
  shown(
    arena(
      [["enchantress", 5, 5], NORTH_SPARE],
      [["knight", 5, 6], ["knight", 4, 5], ["knight", 6, 5], SOUTH_SPARE],
    ),
    [attack("n1", 5, 5)],
  );
export function released(): Shown {
  let state = PARALYZE().after;
  // North's turns pass by themselves while she waits, so south passes until she is ready.
  while (state.toMove !== "north" || unitOf(state, "n1").wait > 0) state = apply(state, PASS).state;
  return shown(state, [move("n1", 5, 3)]);
}

export const SCOUT_EAST = () =>
  shown(arena([["scout", 5, 5, { facing: "N" }], NORTH_SPARE], [["knight", 8, 5], SOUTH_SPARE]), [
    attack("n1", 8, 5),
  ]);
export const FACE = () =>
  shown(arena([["knight", 5, 5], NORTH_SPARE], [SOUTH_SPARE]), [
    { type: "face", unit: "n1", direction: "E" },
  ]);
export const PASSED = () => shown(arena([["knight", 5, 5]], [SOUTH_SPARE]), [PASS]);
export const SURRENDER = () =>
  shown(arena([["knight", 5, 5]], [SOUTH_SPARE]), [{ type: "surrender", side: "south" }]);
export const DESTROYED = () =>
  shown(arena([["knight", 5, 5], NORTH_SPARE], [["knight", 5, 6, { hp: 5 }], SOUTH_SPARE]), [
    attack("n1", 5, 6),
  ]);
/**
 * A Flamecaster's fire over two weak south units. The plan has it end the turn too, but an attack
 * ends the turn only for a unit that focuses or can't move (rule 3.10), which no fire caster is;
 * the enchantress's paralysis below ends its turn, with the notice.
 */
export const FIRESTORM = () =>
  shown(
    arena(
      [["pyromancer", 5, 4], NORTH_SPARE],
      [["knight", 5, 6, { hp: 5 }], ["knight", 4, 6, { hp: 5 }], SOUTH_SPARE],
    ),
    [attack("n1", 5, 6)],
  );
/** North's Granite Titan holding Armor on its knight, which walks three tiles south. */
export const ARMORED_WALK = () =>
  shown(
    arena(
      [
        ["stone-golem", 4, 6, { focus: { kind: "armor", targets: ["n2"] } }],
        ["knight", 5, 6],
      ],
      [SOUTH_SPARE],
    ),
    [move("n2", 5, 9)],
  );
/** A knight's blow that destroys south's last unit and ends the game. */
export const FINAL = () =>
  shown(arena([["knight", 5, 5]], [["knight", 5, 6, { hp: 5 }]]), [attack("n1", 5, 6)]);

export const TYPES = Object.keys(UNITS).filter((type) => type !== "shrub") as Exclude<
  UnitType,
  "shrub"
>[];

/** The longest commands the game has. */
export function LONGEST(): [string, Shown][] {
  const twelve: Piece[] = [
    [5, 6],
    [6, 5],
    [4, 5],
    [5, 7],
    [7, 5],
    [3, 5],
    [6, 6],
    [4, 6],
    [6, 4],
    [4, 4],
    [5, 8],
    [8, 5],
  ].map(([x = 0, y = 0]): Piece => ["cleric", x, y]);
  const eight: Piece[] = [
    [5, 6],
    [6, 5],
    [4, 5],
    [5, 4],
    [5, 7],
    [7, 5],
    [3, 5],
    [6, 6],
  ].map(([x = 0, y = 0]): Piece => ["knight", x, y]);
  return [
    ["a four-tile walk", shown(arena([["scout", 5, 5]], [SOUTH_SPARE]), [move("n1", 5, 9)])],
    ["a pass", PASSED()],
    ["a fire attack that destroys two units", FIRESTORM()],
    [
      "the quake reaching twelve units",
      shown(arena([["mud-golem", 5, 5], NORTH_SPARE], [...twelve, SOUTH_SPARE]), [special("n1")]),
    ],
    [
      "the Enraged Attack growing sixteen Thornbushes",
      enraged([
        { x: 2, y: 8 },
        { x: 8, y: 8 },
        { x: 2, y: 5 },
        { x: 8, y: 5 },
      ]),
    ],
    [
      "the enchantress paralyzing eight units",
      shown(arena([["enchantress", 5, 5], NORTH_SPARE], [...eight, SOUTH_SPARE]), [
        attack("n1", 5, 5),
      ]),
    ],
    ["the game-ending attack", FINAL()],
    [
      "a Boulder Titan that lets go of a Barrier, turns, and ends the game",
      shown(
        arena(
          [
            ["golem-ambusher", 5, 5, { facing: "N" }],
            ["barrier-ward", 2, 2, { focus: { kind: "barrier", targets: ["n1"] } }],
          ],
          [["knight", 9, 5, { hp: 5 }]],
        ),
        [attack("n1", 9, 5)],
      ),
    ],
  ];
}
