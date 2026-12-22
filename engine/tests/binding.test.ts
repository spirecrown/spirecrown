import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import * as engine from "../src/index";
import {
  abilities,
  aimsAtSelf,
  apply,
  attackableTiles,
  chooseCommand,
  COMPUTER_TEAMS,
  createGame,
  DEFAULT_TEAM,
  effects,
  forecast,
  movableTiles,
  RuleError,
  SIDES,
  RULES_VERSION,
  TEAM_PLACES,
  TRAITS,
  UNITS,
  validateTeam,
  otherSide,
  unitIn,
} from "../src/index";
import type { Abilities, Command, GameState, Level, Placement, Side, UnitType } from "../src/index";

// The binding: what crosses between JavaScript and the WebAssembly, and how. The rules themselves
// are tested in crates/spirecrown-engine.

const LEVELS: Level[] = ["beginner", "easy", "normal", "hard"];

const pass: Command = { type: "pass" };

function move(unit: string, x: number, y: number): Command {
  return { type: "move", unit, to: { x, y } };
}

function attack(unit: string, x: number, y: number): Command {
  return { type: "attack", unit, target: { x, y } };
}

/** A game with north to move, each side's units given as north places them (rule 1.5). */
function game(north: Placement[], south: Placement[] = north): GameState {
  return createGame({ north, south, first: "north" });
}

/** A knight, n1 or s1, and a Barrier Ward, n2 or s2. */
const WARDED: Placement[] = [
  { type: "knight", x: 5, y: 4 },
  { type: "barrier-ward", x: 3, y: 0 },
];

/**
 * North's knight n1 on (5, 5), in front of south's knight s1 on (5, 6), with its attack still to
 * make: one block draw.
 */
function duel(): GameState {
  return apply(game(WARDED), move("n1", 5, 5)).state;
}

/**
 * North's Beast Rider n1 on (5, 5), with south's knights s1 on (5, 6) and s2 on (5, 7) in the
 * line of its attack: two block draws, the nearer knight's first (rule 5.15).
 */
function charge(): GameState {
  const south: Placement[] = [
    { type: "knight", x: 5, y: 4 },
    { type: "knight", x: 5, y: 3 },
  ];
  return apply(game([{ type: "beast-rider", x: 5, y: 4 }], south), move("n1", 5, 5)).state;
}

/** A roll that gives these numbers in order, and counts how often it is asked. */
function rolling(...draws: number[]) {
  const roll = Object.assign(
    () => {
      const next = draws[roll.calls];
      roll.calls += 1;
      if (next === undefined) throw new Error("the engine drew more numbers than the test gave");
      return next;
    },
    { calls: 0 },
  );
  return roll;
}

/** What the act throws, or undefined when it throws nothing. */
function thrownBy(act: () => unknown): unknown {
  try {
    act();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** Expects a RuleError that names the rule. */
function expectRefused(act: () => unknown, rule: string): void {
  const thrown = thrownBy(act);
  expect(thrown).toBeInstanceOf(RuleError);
  expect(thrown).toMatchObject({ name: "RuleError", rule });
}

/** Expects an ordinary Error: one that is not a refusal under a rule. */
function expectError(act: () => unknown): Error {
  const thrown = thrownBy(act);
  expect(thrown).toBeInstanceOf(Error);
  expect(thrown).not.toBeInstanceOf(RuleError);
  return thrown as Error;
}

describe("binding: values cross as plain data", () => {
  // Plan: apply returns plain data: it survives JSON.stringify and JSON.parse unchanged, a ward's
  // facing, an idle unit's focus, and a game in play's result are null, and nothing is undefined.
  it("binding: what createGame and apply return survives JSON unchanged, with null where a value is missing", () => {
    const state = duel();
    const passed = apply(state, pass);
    const struck = apply(state, attack("n1", 5, 6), () => 99);
    // toStrictEqual tells a key that holds undefined from one that is missing, and a Map from an
    // object, so anything JSON would drop or change fails here.
    for (const value of [game(WARDED), passed, struck]) {
      expect(JSON.parse(JSON.stringify(value))).toStrictEqual(value);
    }

    const ward = struck.state.units.find((unit) => unit.id === "n2");
    expect(ward?.facing).toBeNull();
    expect(ward?.focus).toBeNull();
    expect(struck.state.result).toBeNull();
    expect(passed.state.acted).toBeNull();
    expect(struck.events.length).toBeGreaterThan(0);
  });

  // Plan: the move event gains the path the unit takes, so a board can walk it (rule 4.8).
  it("binding: a move event carries its path", () => {
    const to = { x: 3, y: 4 };
    const { events } = apply(game(WARDED), move("n1", to.x, to.y));
    expect(events[0]).toStrictEqual({ type: "move", unit: "n1", to, path: [{ x: 4, y: 4 }, to] });
  });

  // Game-summary plan, test 13: "a Knight's attack gives `{ type: "hit", unit: "s1", damage: 17,
  // poison: false }`."
  it("binding: a blow's hit is not poison", () => {
    const { events } = apply(duel(), attack("n1", 5, 6), () => 99);
    expect(events).toContainEqual({ type: "hit", unit: "s1", damage: 17, poison: false });
  });

  // Plan: apply leaves the state it is given unchanged.
  it("binding: apply leaves the state it is given unchanged, whether it accepts the command or not", () => {
    const state = duel();
    const before = structuredClone(state);
    expect(apply(state, attack("n1", 5, 6), () => 99).state).not.toBe(state);
    apply(state, pass);
    expectRefused(() => apply(state, move("n9", 5, 5)), "3.2");
    expect(state).toStrictEqual(before);
  });

  // Plan: UNITS has the 20 types and the Knight's numbers from rule 9; DEFAULT_TEAM is legal;
  // TEAM_PLACES is 10.
  it("binding: UNITS has the 20 types and the Knight's numbers, DEFAULT_TEAM is legal, and TEAM_PLACES is 10", () => {
    expect(Object.keys(UNITS).sort()).toEqual(
      [
        "knight",
        "scout",
        "assassin",
        "cleric",
        "pyromancer",
        "enchantress",
        "dragonspeaker-mage",
        "dark-magic-witch",
        "lightning-ward",
        "barrier-ward",
        "mud-golem",
        "golem-ambusher",
        "frost-golem",
        "stone-golem",
        "dragon-tyrant",
        "berserker",
        "beast-rider",
        "poison-wisp",
        "furgon",
        "shrub",
      ].sort(),
    );
    expect(UNITS.knight).toStrictEqual({
      hp: 50,
      power: 22,
      armor: 25,
      blocking: 80,
      recovery: 1,
      movement: 3,
      teleports: false,
      attack: "blockable",
    });
    expect(Array.isArray(DEFAULT_TEAM)).toBe(true);
    expect(validateTeam(DEFAULT_TEAM)).toEqual([]);
    expect(TEAM_PLACES).toBe(10);
  });

  // The unit guide: TRAITS gives rules 3.12 and 4.4 as flags, beside UNITS.
  it("binding: TRAITS has the 20 types, rule 3.12's eight that open waiting, and rule 4.4's six that hold their ground", () => {
    expect(Object.keys(TRAITS).sort()).toEqual(Object.keys(UNITS).sort());
    const flagged = (flag: keyof (typeof TRAITS)["knight"]) =>
      Object.entries(TRAITS)
        .filter(([, traits]) => traits[flag])
        .map(([type]) => type)
        .sort();
    expect(flagged("opensWaiting")).toEqual(
      [
        "scout",
        "pyromancer",
        "dragonspeaker-mage",
        "dark-magic-witch",
        "mud-golem",
        "golem-ambusher",
        "dragon-tyrant",
        "poison-wisp",
      ].sort(),
    );
    expect(flagged("holdsGround")).toEqual(
      [
        "beast-rider",
        "berserker",
        "dragon-tyrant",
        "lightning-ward",
        "barrier-ward",
        "shrub",
      ].sort(),
    );
  });

  // Plan (computer-teams), test 12: the WebAssembly gives each team's id, formation, and levels;
  // the self-play numbers stay in Rust.
  it("binding: COMPUTER_TEAMS gives each team's id, formation, and the levels that field it", () => {
    expect(COMPUTER_TEAMS).toHaveLength(12);
    expect(COMPUTER_TEAMS[0]?.id).toBe("flank-march");
    for (const team of COMPUTER_TEAMS) expect(validateTeam(team.formation), team.id).toEqual([]);
    const levels = (id: string) => COMPUTER_TEAMS.find((team) => team.id === id)?.levels;
    expect(levels("flank-march")).toEqual(["beginner", "easy", "normal"]);
    expect(levels("twin-menders")).toEqual(["beginner", "easy", "normal", "hard"]);
    expect(levels("drake-rush")).toEqual(["normal", "hard"]);
    expect(levels("wildwood")).toEqual([]);
  });

  // Replays plan, test 3: "`RULES_VERSION is the Rust constant`: it equals 1." It is the game
  // archive plan's test 9 under the same name: the crate's constant, read through the
  // WebAssembly's rulesVersion.
  it("RULES_VERSION is the Rust constant", () => {
    expect(RULES_VERSION).toBe(1);
  });

  // Aim-explainer plan, test 16: "the side case of the first example gives `guard` [...], `harm`
  // [...], and `barrier: false`; a Flamecaster's forecast has `guard: null`; a Blight Moth's has
  // `guard: null` and `harm: null`."
  it("binding: forecast carries its working as JSON, with null where it doesn't apply", () => {
    // The plan's first example: North's Vanguard on f3 aims at North's Vanguard beside it, on e3.
    const beside = game([
      { type: "knight", x: 5, y: 2 },
      { type: "knight", x: 4, y: 2 },
    ]);
    expect(forecast(beside, "n1", { x: 4, y: 2 })).toStrictEqual([
      {
        unit: "n2",
        chance: 60,
        damage: 17,
        heal: 0,
        barrier: false,
        guard: {
          approach: "side",
          noBlock: null,
          blocking: 80,
          modifier: 0,
          sum: 80,
          half: 40,
          chance: 40,
        },
        harm: {
          power: 22,
          powerBonus: 0,
          totalPower: 22,
          armor: 25,
          armorBonus: 0,
          totalArmor: 25,
          exact: 16.5,
          damage: 17,
        },
      },
    ]);

    // North's n1 on (5, 4) reaches south's knight s1 on (5, 6), two tiles in front of it.
    const reached = (type: UnitType) => {
      const state = game([{ type, x: 5, y: 4 }], [{ type: "knight", x: 5, y: 4 }]);
      return forecast(state, "n1", { x: 5, y: 6 }).find((each) => each.unit === "s1");
    };
    const burned = reached("pyromancer");
    expect(burned?.guard).toBeNull();
    expect(burned?.harm).toEqual(expect.any(Object));
    expect(reached("poison-wisp")).toMatchObject({ guard: null, harm: null });
  });

  // Plan, the package's interface: the exports of engine/src/index.ts. `mulberry32` and `worth`
  // leave the TypeScript API, and every other export keeps its name.
  // Game-summary plan, the engine: `tally` joins them. The replays plan adds RULES_VERSION,
  // "beside `TEAM_PLACES`".
  it("binding: the package exports the plan's names and no others", () => {
    expect(Object.keys(engine).sort()).toEqual(
      [
        "RuleError",
        "UNITS",
        "TRAITS",
        "DEFAULT_TEAM",
        "COMPUTER_TEAMS",
        "TEAM_PLACES",
        "RULES_VERSION",
        "createGame",
        "apply",
        "chooseCommand",
        "abilities",
        "validateTeam",
        "placesFor",
        "placesUsed",
        "unitLimit",
        "formationTiles",
        "addBlocker",
        "boardTiles",
        "isTile",
        "distance",
        "movableTiles",
        "attackableTiles",
        "attackArea",
        "aimsAtSelf",
        "forecast",
        "hitChance",
        "damage",
        "canSpecial",
        "effects",
        "tally",
        "turnTimeLimit",
        "SIDES",
        "otherSide",
        "unitIn",
      ].sort(),
    );
  });

  it("binding: otherSide gives the side across the board, and SIDES lists both, North first", () => {
    expect(otherSide("north")).toBe("south");
    expect(otherSide("south")).toBe("north");
    expect(SIDES).toEqual(["north", "south"]);
  });

  it("binding: unitIn finds a unit by its id", () => {
    const state = duel();
    expect(unitIn(state, "n1")).toMatchObject({ id: "n1", x: 5, y: 5 });
    expect(unitIn(state, "n99")).toBeUndefined();
    expect(unitIn(state, null)).toBeUndefined();
  });

  // Build: effects works out every unit's at once for a state and looks the rest up.
  it("binding: effects answers for the state it is given, and an id not on the board breaks rule 3.2", () => {
    // Rule 7.2: the Enchantress's focus paralyzes the knight two tiles away, not the one three away.
    const before = createGame({
      north: [{ type: "enchantress", x: 2, y: 0 }],
      south: [
        { type: "knight", x: 2, y: 0 },
        { type: "knight", x: 4, y: 0 },
      ],
      first: "north",
    });
    for (const unit of before.units) unit.wait = 0;
    Object.assign(unitIn(before, "n1") ?? {}, { x: 5, y: 4 });
    Object.assign(unitIn(before, "s1") ?? {}, { x: 5, y: 6 });
    Object.assign(unitIn(before, "s2") ?? {}, { x: 5, y: 7 });
    expect(effects(before, "s1")).toMatchObject({ paralyzed: false });
    const after = apply(before, { type: "attack", unit: "n1", target: { x: 5, y: 4 } }).state;
    expect(effects(after, "n1")).toMatchObject({ focusing: true, paralyzed: false });
    expect(effects(after, "s1")).toMatchObject({ paralyzed: true, focusing: false });
    expect(effects(after, "s2")).toMatchObject({ paralyzed: false });
    expect(effects(before, "s1")).toMatchObject({ paralyzed: false });
    const without = { ...after, units: after.units.filter(({ id }) => id !== "s1") };
    expectRefused(() => effects(without, "s1"), "3.2");
  });
});

describe("binding: refusals and errors", () => {
  // Plan: a refused command throws a RuleError with its rule.
  it("binding: a refused command throws a RuleError with its rule", () => {
    const state = duel();
    expectRefused(() => apply(state, move("n9", 5, 5)), "3.2");
    expectRefused(() => apply(state, attack("n1", 5, 9), () => 99), "5.1");
    const over = apply(state, { type: "surrender", side: "north" }).state;
    expectRefused(() => apply(over, pass), "8.1");
    expect(thrownBy(() => apply(over, pass))).toMatchObject({
      message: "The command breaks rule 8.1.",
    });
  });

  // Plan: refusals cross as values, and the TypeScript wrapper throws: one helper, for every
  // export where the rules can refuse.
  it("binding: every function the rules can refuse throws a RuleError, not only apply", () => {
    const fourKnights: Placement[] = [2, 3, 4, 5].map((x) => ({ type: "knight", x, y: 0 }));
    expectRefused(() => game(fourKnights), "2.5");
    const state = duel();
    expectRefused(() => movableTiles(state, "n9"), "3.2");
    expectRefused(() => abilities(state, "n9"), "3.2");
    const over = apply(state, { type: "surrender", side: "north" }).state;
    expectRefused(() => chooseCommand(over, { level: "easy", seed: 1 }), "8.1");
  });

  // Not in the plan yet. Row 1 left it for the binding: Rust reads a direction as one of four
  // names, so another is a parse error there, and the TypeScript engine refuses it under rule 1.3.
  it.each(["X", "NE", "n", ""])(
    'binding: a face command with the unknown direction "%s" is refused under rule 1.3',
    (direction) => {
      const state = duel();
      const before = structuredClone(state);
      const turn = { type: "face", unit: "n1", direction } as unknown as Command;
      expectRefused(() => apply(state, turn), "1.3");
      expect(state).toStrictEqual(before);
      expect(apply(state, { type: "face", unit: "n1", direction: "E" }).state.toMove).toBe("south");
    },
  );

  // Decided in the build: as in the TypeScript engine, a turn to an unknown way breaks rule 1.3 only
  // after the rules that refuse any turn by that unit: 3.2 for a unit of the side not to move, 3.5
  // for a ward.
  it("binding: a turn to an unknown way is first refused under the rule that stops any turn by the unit", () => {
    const state = game(WARDED);
    const turn = (unit: string) => ({ type: "face", unit, direction: "X" }) as unknown as Command;
    expectRefused(() => apply(state, turn("s1")), "3.2");
    expectRefused(() => apply(state, turn("n2")), "3.5");
    expectRefused(() => apply(state, turn("n1")), "1.3");
  });

  // Decided in the build: as in the TypeScript engine, a string that isn't a unit's id names no unit
  // on the board, which breaks rule 3.2, wherever a unit is named; a game that is over refuses any
  // command under rule 8.1 first.
  it.each(["x1", "n01", "n", ""])(
    'binding: the unit id "%s" breaks rule 3.2, and the next call still works',
    (id) => {
      const state = duel();
      const turn = { type: "face", unit: id, direction: "X" } as unknown as Command;
      expectRefused(() => apply(state, move(id, 5, 5)), "3.2");
      expectRefused(() => apply(state, turn), "3.2");
      expectRefused(() => movableTiles(state, id), "3.2");
      expectRefused(() => abilities(state, id), "3.2");
      const over = apply(state, { type: "surrender", side: "north" }).state;
      expectRefused(() => apply(over, move(id, 5, 5)), "8.1");
      expect(apply(state, pass).state.toMove).toBe("south");
    },
  );

  // Review: a unit id or a type name that isn't a string trapped the WebAssembly, which then
  // refused every later call. As in the TypeScript engine, such an id names no unit (rule 3.2),
  // and such a type is one the game doesn't know.
  it.each([5, null, undefined, { id: "n1" }])(
    "binding: %s as a unit id breaks rule 3.2, as a type name is unknown, and the next call still works",
    (value) => {
      const state = duel();
      const id = value as unknown as string;
      expectRefused(() => movableTiles(state, id), "3.2");
      expectRefused(() => abilities(state, id), "3.2");
      expectRefused(() => engine.hitChance(state, "n1", id), "3.2");
      expectRefused(() => engine.damage(state, id, "s1"), "3.2");
      const type = value as unknown as Placement["type"];
      expect(engine.placesFor(type)).toBe(engine.placesFor("dragon" as Placement["type"]));
      expect(engine.unitLimit(type)).toBe(engine.unitLimit("dragon" as Placement["type"]));
      expect(engine.addBlocker([], type)).toBe("2.1");
      expect(abilities(state, "n1").attack).toBe(true);
    },
  );

  // Review: isTile read its numbers as 32-bit integers, so 2^32 + 5 passed for 5 and NaN for 0,
  // and the protocol let such a tile through to the server. Only whole numbers on the board are
  // tiles. (The TypeScript engine also said yes to 5.5, which names no tile.)
  it("binding: isTile is true only for whole numbers on the board", () => {
    expect(engine.isTile(5, 5)).toBe(true);
    expect(engine.isTile(-0, 5)).toBe(true);
    for (const far of [
      2 ** 32 + 5,
      2 ** 53,
      -(2 ** 32) + 5,
      NaN,
      Infinity,
      -Infinity,
      10.5,
      -0.5,
      5.5,
    ]) {
      expect(engine.isTile(far, 5), `x = ${far}`).toBe(false);
      expect(engine.isTile(5, far), `y = ${far}`).toBe(false);
    }
    expect(engine.isTile(undefined as unknown as number, 5)).toBe(false);
  });

  // Plan: an attack that needs a draw, with no roll given, throws an Error naming rule 5.15, not a
  // RuleError.
  it("binding: an attack that needs a draw, with no roll given, throws an Error naming rule 5.15", () => {
    const state = duel();
    expect(expectError(() => apply(state, attack("n1", 5, 6))).message).toContain("5.15");
    expect(apply(state, attack("n1", 5, 6), () => 99).events).toContainEqual(
      expect.objectContaining({ type: "hit", unit: "s1" }),
    );
  });

  // Plan: malformed input (an unknown command type) throws an Error, and the next call still works.
  it("binding: malformed input throws an Error, and the next call still works", () => {
    const state = duel();
    expectError(() => apply(state, { type: "dance", unit: "n1" } as unknown as Command));
    expectError(() => apply({ units: "none" } as unknown as GameState, pass));
    expect(apply(state, pass).state.toMove).toBe("south");
  });

  // Plan: validateTeam reports 2.1 for a unit type that doesn't exist. The team functions read a
  // unit's type as a string, so an unknown name still breaks rule 2.1, as today.
  it("binding: a unit type that does not exist breaks rule 2.1", () => {
    const formation = [{ type: "dragon", x: 5, y: 0 } as unknown as Placement];
    expect(validateTeam(formation)).toContain("2.1");
    expectRefused(() => game(formation, DEFAULT_TEAM), "2.1");
  });
});

describe("binding: the roll", () => {
  // Plan: the roll is called once per block draw, in order.
  it("binding: the roll is called once per block draw, the nearer target's first", () => {
    const state = charge();
    const blocked = (events: unknown[], unit: string) =>
      expect(events).toContainEqual({ type: "block", unit });
    const hit = (events: unknown[], unit: string) =>
      expect(events).toContainEqual(expect.objectContaining({ type: "hit", unit }));

    const nearHit = rolling(99, 0);
    const first = apply(state, attack("n1", 5, 6), nearHit).events;
    expect(nearHit.calls).toBe(2);
    hit(first, "s1");
    blocked(first, "s2");

    const nearBlocked = rolling(0, 99);
    const second = apply(state, attack("n1", 5, 6), nearBlocked).events;
    expect(nearBlocked.calls).toBe(2);
    blocked(second, "s1");
    hit(second, "s2");
  });

  // Plan: the roll is called once per block draw. A command that draws nothing never asks.
  it("binding: a command that needs no draw never calls the roll", () => {
    const roll = rolling();
    const state = game(WARDED);
    for (const command of [pass, move("n1", 5, 5), { type: "face", unit: "n1", direction: "E" }]) {
      apply(state, command as Command, roll);
    }
    // A rule broken is refused before any draw is asked for.
    expectRefused(() => apply(duel(), attack("n1", 5, 9), roll), "5.1");
    expect(roll.calls).toBe(0);
  });

  // Plan: a roll that throws stops the command, and the same error object reaches the caller.
  it("binding: a roll that throws stops the command, and the same error object reaches the caller", () => {
    const state = charge();
    const before = structuredClone(state);
    const failure = new Error("the record has no draw here");

    let calls = 0;
    const atOnce = thrownBy(() =>
      apply(state, attack("n1", 5, 6), () => {
        calls += 1;
        throw failure;
      }),
    );
    expect(atOnce).toBe(failure);
    expect(calls).toBe(1);

    calls = 0;
    const onTheSecond = thrownBy(() =>
      apply(state, attack("n1", 5, 6), () => {
        calls += 1;
        if (calls === 2) throw failure;
        return 99;
      }),
    );
    expect(onTheSecond).toBe(failure);
    expect(calls).toBe(2);

    // The engine is as it was: the state is untouched, and the same attack still applies.
    expect(state).toStrictEqual(before);
    expect(apply(state, attack("n1", 5, 6), rolling(99, 99)).events).toContainEqual(
      expect.objectContaining({ type: "hit", unit: "s2" }),
    );
  });
});

describe("binding: abilities", () => {
  /** What trying each command says the unit can do, as web/src/match.ts worked it out before. */
  function tried(state: GameState, id: string): Abilities {
    const unit = unitIn(state, id);
    if (!unit) throw new Error(`no unit ${id}`);
    const allowed = (command: Command) =>
      !(thrownBy(() => apply(state, command, () => 0)) instanceof RuleError);
    const aims = aimsAtSelf(state, id) ? [{ x: unit.x, y: unit.y }] : attackableTiles(state, id);
    return {
      move: movableTiles(state, id).some((to) => allowed({ type: "move", unit: id, to })),
      attack: aims.some((target) => allowed({ type: "attack", unit: id, target })),
      special: allowed({ type: "special", unit: id }),
      face: allowed({ type: "face", unit: id, direction: unit.facing ?? "N" }),
    };
  }

  // Plan, the package's interface: abilities(state, unit) gives { move, attack, special, face }.
  it("binding: abilities gives move, attack, special, and face, and nothing else", () => {
    const none = { move: false, attack: false, special: false, face: false };
    const opening = game(DEFAULT_TEAM);
    // A knight that opens ready, a scout that opens waiting (rule 3.12), and a knight of the side
    // that is not to move.
    expect(abilities(opening, "n7")).toStrictEqual({
      ...none,
      move: true,
      attack: true,
      face: true,
    });
    expect(abilities(opening, "n10")).toStrictEqual(none);
    expect(abilities(opening, "s7")).toStrictEqual(none);
    // A ward neither moves nor turns (rule 3.5).
    expect(abilities(game(WARDED), "n2")).toStrictEqual({ ...none, attack: true });
  });

  // Plan: abilities is defined exactly as Match.abilities is today: a move or an aim the rules
  // accept, a special, a turn.
  it("binding: abilities agrees with trying each command, for every unit, before and after a move and once the game is over", () => {
    const opening = game(DEFAULT_TEAM);
    const moved = apply(opening, move("n7", 4, 3)).state;
    const over = apply(opening, { type: "surrender", side: "south" }).state;
    for (const state of [opening, moved, duel(), charge(), over]) {
      for (const { id } of state.units) {
        expect(abilities(state, id), `${id} on turn ${state.turn}`).toStrictEqual(tried(state, id));
      }
    }
  });
});

describe("binding: the opponent", () => {
  // Plan: chooseCommand gives the same command for the same seed, and that command is legal. The
  // seed runs from 0 to 2^32 − 1.
  it.each(LEVELS)(
    "binding: chooseCommand at %s gives the same command for the same seed, and apply accepts it",
    (level) => {
      const state = game(DEFAULT_TEAM);
      for (const seed of [0, 7, 2 ** 32 - 1]) {
        const command = chooseCommand(state, { level, seed });
        expect(chooseCommand(state, { level, seed }), `seed ${seed}`).toStrictEqual(command);
        expect(() => apply(state, command, () => 50), `seed ${seed}`).not.toThrow();
      }
    },
  );

  /** The engine's seeded generator (Mulberry32), which the recorded games drew from. */
  function mulberry32(seed: number): () => number {
    let state = seed;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** The seed from 0 to 2^32 − 1 that draws as `seed` did in the TypeScript engine's generator. */
  function wholeSeed(seed: number): number {
    return (((seed + 0x6d2b79f5) | 0) - 0x6d2b79f5) >>> 0;
  }

  /**
   * The commands Beginner, the play that was Easy, chooses in a game of 40 commands, every choice
   * from the one seed.
   */
  function choices(seed: number): Command[] {
    let state = game(DEFAULT_TEAM);
    const chosen: Command[] = [];
    while (chosen.length < 40 && !state.result) {
      const command = chooseCommand(state, { level: "beginner", seed });
      state = apply(state, command, () => 50).state;
      chosen.push(command);
    }
    return chosen;
  }

  // Review: the seed was read as a u32, so -1 or 2^32 + 7 threw, where the TypeScript engine's
  // mulberry32 took any number. Each seed here draws as its whole seed does in that generator,
  // and chooses as it does.
  it.each([
    [-1, 2 ** 32 - 1],
    [2 ** 32 + 7, 7],
    [1.5, 1],
    [-1.5, 2 ** 32 - 2],
  ])("binding: the seed %s chooses as %s does, as the TypeScript engine drew", (seed, whole) => {
    expect(wholeSeed(seed)).toBe(whole);
    const [any, same] = [mulberry32(seed), mulberry32(whole)];
    for (let draw = 0; draw < 5; draw += 1) expect(any()).toBe(same());
    expect(choices(seed)).toStrictEqual(choices(whole));
  });

  it("binding: a different seed chooses differently, so the seed tests above can fail", () => {
    expect(choices(7)).not.toStrictEqual(choices(8));
  });

  /** One game of crates/spirecrown-engine/tests/data/opponent-games.json. */
  interface Game {
    name: string;
    setup: { north: Placement[]; south: Placement[]; first: Side };
    levels: Record<Side, Level>;
    /** The seed of the game's generators: choices draw from it, block draws from seed + 1000. */
    seed: number;
    commands: number;
    final: GameState;
  }

  /** The most commands a recorded game was given. */
  const GAME_LIMIT = 400;

  /** Plays a game as the web game does: each choice gets a fresh seed, drawn from the game's. */
  function play(game: Game): { commands: number; final: GameState } {
    const seeds = mulberry32(game.seed);
    const rolls = mulberry32(game.seed + 1000);
    let state = createGame(game.setup);
    let commands = 0;
    while (commands < GAME_LIMIT && !state.result) {
      const level = game.levels[state.toMove];
      const command = chooseCommand(state, { level, seed: Math.floor(seeds() * 2 ** 32) });
      state = apply(state, command, () => rolls() * 100).state;
      commands += 1;
    }
    return { commands, final: state };
  }

  // Plan: two of the recorded games, played through the binding, reach their recorded states.
  // These two have all four levels and all four teams between them.
  it.each(["mixed (beginner) against dragon (hard)", "default (normal) against golems (easy)"])(
    "binding: the recorded game %s reaches its recorded state",
    (name) => {
      const file = new URL(
        "../../crates/spirecrown-engine/tests/data/opponent-games.json",
        import.meta.url,
      );
      const games = JSON.parse(readFileSync(file, "utf8")) as Game[];
      const game = games.find((each) => each.name === name);
      if (!game) throw new Error(`no recorded game named ${name}`);
      const replayed = play(game);
      expect(replayed.commands).toBe(game.commands);
      expect(replayed.final).toStrictEqual(game.final);
    },
    120_000,
  );

  /** The first 30 positions of a game from the default team where every command is Normal's. */
  function normalGame(): GameState[] {
    let state = game(DEFAULT_TEAM);
    const positions: GameState[] = [];
    while (positions.length < 30 && !state.result) {
      positions.push(state);
      state = apply(state, chooseCommand(state, { level: "normal", seed: 7 }), () => 50).state;
    }
    return positions;
  }

  // Plan: with no time, Hard keeps the one-turn search it always finishes, Normal's.
  it("binding: with thinkMs 0, Hard plays Normal's command", () => {
    for (const [index, state] of normalGame().entries()) {
      expect(
        chooseCommand(state, { level: "hard", seed: 7, thinkMs: 0 }),
        `position ${index}`,
      ).toStrictEqual(chooseCommand(state, { level: "normal", seed: 7 }));
    }
  });

  // Plan: only the count of positions limits Hard without thinkMs, so the clock can't change its
  // choice; a minute is far more than it needs, so it chooses the same.
  it("binding: without thinkMs, Hard's choice doesn't depend on the clock", () => {
    for (const [index, state] of normalGame().entries()) {
      const command = chooseCommand(state, { level: "hard", seed: 7 });
      expect(chooseCommand(state, { level: "hard", seed: 7 }), `position ${index}`).toStrictEqual(
        command,
      );
      expect(
        chooseCommand(state, { level: "hard", seed: 7, thinkMs: 60_000 }),
        `position ${index}`,
      ).toStrictEqual(command);
    }
  }, 60_000);
});

describe("binding: the size of the WebAssembly", () => {
  // Plan: the gzipped .wasm is within its budget: a test fails the build if it grows more than 10
  // percent past the size measured in row 2. The measured size is kept in tests/wasm-size.json.
  it("binding: the gzipped .wasm is no more than 10 percent over its measured size", () => {
    const folder = new URL("../wasm/", import.meta.url);
    const built = readdirSync(folder).filter((file) => file.endsWith(".wasm"));
    expect(built).toHaveLength(1);
    const gzipped = gzipSync(readFileSync(new URL(String(built[0]), folder))).length;
    const measured = JSON.parse(
      readFileSync(new URL("./wasm-size.json", import.meta.url), "utf8"),
    ) as { gzipBytes: number };
    expect(measured.gzipBytes).toBeGreaterThan(0);
    expect(gzipped).toBeLessThanOrEqual(measured.gzipBytes * 1.1);
  });
});
