import { describe, expectTypeOf, it } from "vitest";
import type {
  Abilities,
  Acted,
  Applied,
  Approach,
  Command,
  Direction,
  Focus,
  Forecast,
  GameEvent,
  GameState,
  Guard,
  Harm,
  Level,
  NoBlock,
  PerSide,
  Placement,
  Result,
  Roll,
  Side,
  Summary,
  Tile,
  Totals,
  UnitState,
  UnitStats,
  UnitTraits,
  UnitType,
} from "../src/index";

// The types the package exports, which are generated from the Rust ones. These are checked by
// `pnpm typecheck`; when the tests run they do nothing.

type Engine = typeof import("../src/index");

describe("types: the shapes generated from Rust", () => {
  // Plan: UnitState["facing"] is Direction | null. A value that can be missing is null, never an
  // optional field, so fixtures, stored rooms, and the board can compare against null.
  it("types: a value that can be missing is null, not optional", () => {
    expectTypeOf<Direction>().toEqualTypeOf<"N" | "E" | "S" | "W">();
    expectTypeOf<UnitState["facing"]>().toEqualTypeOf<Direction | null>();
    expectTypeOf<UnitState["focus"]>().toEqualTypeOf<Focus | null>();
    expectTypeOf<GameState["acted"]>().toEqualTypeOf<Acted | null>();
    expectTypeOf<GameState["result"]>().toEqualTypeOf<Result | null>();
  });

  // Aim-explainer plan, test 17: "`Forecast["guard"]` is `Guard | null`, `Forecast["harm"]` is
  // `Harm | null`, `Approach` is `"front" | "side" | "back" | "around"`, and `NoBlock` is
  // `"zero-block" | "behind" | "focusing" | "paralyzed" | "exhausted"`."
  it("types: a forecast's working is null where it doesn't apply", () => {
    expectTypeOf<Forecast["guard"]>().toEqualTypeOf<Guard | null>();
    expectTypeOf<Forecast["harm"]>().toEqualTypeOf<Harm | null>();
    expectTypeOf<Approach>().toEqualTypeOf<"front" | "side" | "back" | "around">();
    expectTypeOf<NoBlock>().toEqualTypeOf<
      "zero-block" | "behind" | "focusing" | "paralyzed" | "exhausted"
    >();
  });

  // Game-summary plan, test 12: "`Summary` is `PerSide<Totals>`, `Totals` has the eight number
  // fields, and the `hit` member of `GameEvent` has `poison: boolean`."
  it("types: a summary is a Totals for each side, and a hit says whether it was poison", () => {
    expectTypeOf<Summary>().toEqualTypeOf<PerSide<Totals>>();
    expectTypeOf<PerSide<Totals>>().toEqualTypeOf<{ north: Totals; south: Totals }>();
    expectTypeOf<Totals>().toEqualTypeOf<{
      attacks: number;
      damageDealt: number;
      expectedDamage: number;
      damageTaken: number;
      ownDamage: number;
      unitsLost: number;
      blocks: number;
      expectedBlocks: number;
    }>();
    expectTypeOf<Extract<GameEvent, { type: "hit" }>>().toEqualTypeOf<{
      type: "hit";
      unit: string;
      damage: number;
      poison: boolean;
    }>();
  });

  // Plan: Command is the seven-way union on `type`.
  it("types: Command is the seven-way union on type", () => {
    expectTypeOf<Command["type"]>().toEqualTypeOf<
      "move" | "attack" | "special" | "face" | "pass" | "surrender" | "timeout"
    >();
    expectTypeOf<Command>().toEqualTypeOf<
      | { type: "move"; unit: string; to: Tile }
      | { type: "attack"; unit: string; target: Tile }
      | { type: "special"; unit: string }
      | { type: "face"; unit: string; direction: Direction }
      | { type: "pass" }
      | { type: "surrender"; side: Side }
      | { type: "timeout" }
    >();
  });

  // Plan: Placement is { type: UnitType; x: number; y: number }. The plan is unsure that the
  // generated UnitType keeps the kebab-case names, and says this test decides.
  it("types: Placement is { type: UnitType; x: number; y: number }, with the unit types' kebab-case names", () => {
    expectTypeOf<Placement>().toEqualTypeOf<{ type: UnitType; x: number; y: number }>();
    expectTypeOf<UnitType>().toEqualTypeOf<
      | "knight"
      | "scout"
      | "assassin"
      | "cleric"
      | "pyromancer"
      | "enchantress"
      | "dragonspeaker-mage"
      | "dark-magic-witch"
      | "lightning-ward"
      | "barrier-ward"
      | "mud-golem"
      | "golem-ambusher"
      | "frost-golem"
      | "stone-golem"
      | "dragon-tyrant"
      | "berserker"
      | "beast-rider"
      | "poison-wisp"
      | "furgon"
      | "shrub"
    >();
  });
});

describe("types: the package's interface", () => {
  // Plan, the package's interface: chooseCommand(state, { level, seed, thinkMs? }) takes a seed
  // instead of a random function, and Hard's time to search.
  it("types: chooseCommand takes a state and { level, seed, thinkMs? }, and gives a Command", () => {
    expectTypeOf<Engine["chooseCommand"]>().parameters.toEqualTypeOf<
      [GameState, { level: Level; seed: number; thinkMs?: number }]
    >();
    expectTypeOf<Engine["chooseCommand"]>().returns.toEqualTypeOf<Command>();
    expectTypeOf<Level>().toEqualTypeOf<"beginner" | "easy" | "normal" | "hard">();
  });

  // Plan, the package's interface: abilities(state, unit) gives { move, attack, special, face }.
  it("types: abilities takes a state and a unit's id, and gives four booleans", () => {
    expectTypeOf<Engine["abilities"]>().parameters.toEqualTypeOf<[GameState, string]>();
    expectTypeOf<Engine["abilities"]>().returns.toEqualTypeOf<Abilities>();
    expectTypeOf<Abilities>().toEqualTypeOf<{
      move: boolean;
      attack: boolean;
      special: boolean;
      face: boolean;
    }>();
  });

  // Plan, the package's interface: apply(state, command, roll?) gives Applied, and a Roll is
  // () => number.
  it("types: apply takes a state, a command, and an optional roll", () => {
    expectTypeOf<Engine["apply"]>().toBeCallableWith({} as GameState, { type: "pass" });
    expectTypeOf<Engine["apply"]>().parameter(2).toEqualTypeOf<Roll | undefined>();
    expectTypeOf<Engine["apply"]>().returns.toEqualTypeOf<Applied>();
    expectTypeOf<Roll>().toEqualTypeOf<() => number>();
  });

  // Plan, the package's interface: the constants keep their types.
  it("types: UNITS, DEFAULT_TEAM, and TEAM_PLACES keep their types", () => {
    expectTypeOf<Engine["UNITS"]>().toEqualTypeOf<Record<UnitType, UnitStats>>();
    expectTypeOf<Engine["DEFAULT_TEAM"]>().toEqualTypeOf<Placement[]>();
    expectTypeOf<Engine["TEAM_PLACES"]>().toBeNumber();
  });

  // The unit guide: TRAITS is Record<UnitType, UnitTraits>, two flags per type.
  it("types: TRAITS keeps its type", () => {
    expectTypeOf<Engine["TRAITS"]>().toEqualTypeOf<Record<UnitType, UnitTraits>>();
    expectTypeOf<UnitTraits>().toEqualTypeOf<{ opensWaiting: boolean; holdsGround: boolean }>();
  });
});
