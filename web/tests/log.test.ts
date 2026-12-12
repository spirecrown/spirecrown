import { apply, createGame } from "@spirecrown/engine";
import type { GameEvent, GameState, Placement, UnitType } from "@spirecrown/engine";
import { describe, expect, it } from "vitest";
import { describeEvents, describeForecast } from "../src/log";
import { SPECIAL_NAMES } from "../src/names";
import { tileName } from "../src/notation";
import { HITS, unitOf } from "./helpers";

// North: Vanguard n1 at f5, Mender n2 at f1. South: Vanguard s1 at f7.
const NORTH: Placement[] = [
  { type: "knight", x: 5, y: 4 },
  { type: "cleric", x: 5, y: 0 },
];
const SOUTH: Placement[] = [{ type: "knight", x: 5, y: 4 }];
const duel = createGame({ north: NORTH, south: SOUTH, first: "north" });

const aimedAt = { x: 5, y: 6 };

const result = (value: Extract<GameEvent, { type: "result" }>["result"]): GameEvent => ({
  type: "result",
  result: value,
});

/** Each row: the events of one sentence, in order, and what its last sentence must say. */
const SENTENCES: [string, GameEvent[], (string | RegExp)[]][] = [
  [
    "move",
    [{ type: "move", unit: "n1", to: { x: 5, y: 5 }, path: [{ x: 5, y: 5 }] }],
    ["North", "Vanguard", "f6"],
  ],
  [
    "attack",
    [{ type: "attack", unit: "n1", target: aimedAt, special: false }],
    ["North", "Vanguard", "f7"],
  ],
  [
    "attack with no target",
    [{ type: "attack", unit: "n2", target: null, special: false }],
    ["North", "Mender"],
  ],
  [
    "hit",
    [
      { type: "attack", unit: "n1", target: aimedAt, special: false },
      { type: "hit", unit: "s1", damage: 17 },
    ],
    ["South", "Vanguard", "17"],
  ],
  [
    "block",
    [
      { type: "attack", unit: "n1", target: aimedAt, special: false },
      { type: "block", unit: "s1" },
    ],
    ["South", "Vanguard", /block/i],
  ],
  ["heal", [{ type: "heal", unit: "n1", amount: 12 }], ["North", "Vanguard", "12"]],
  [
    "effect on",
    [{ type: "effect", kind: "paralyze", unit: "s1", on: true }],
    ["South", "Vanguard", /paralyz/i],
  ],
  [
    "effect off",
    [{ type: "effect", kind: "poison", unit: "s1", on: false }],
    ["South", "Vanguard", /poison/i],
  ],
  ["stun", [{ type: "stun", unit: "s1" }], ["South", "Vanguard"]],
  ["destroyed", [{ type: "destroyed", unit: "s1" }], ["South", "Vanguard"]],
  ["turn-end", [{ type: "turn-end", side: "north" }], ["North"]],
  ["result: a win by units", [result({ kind: "win", winner: "north", by: "units" })], ["North"]],
  [
    "result: a win by surrender",
    [result({ kind: "win", winner: "south", by: "surrender" })],
    ["South", /surrender/i],
  ],
  ["result: a draw", [result({ kind: "draw", by: "passes" })], [/draw/i]],
];

describe("log: a sentence for each GameEvent type", () => {
  it.each(SENTENCES)("log: %s", (_label, events, expected) => {
    const lines = describeEvents(events, duel, duel);
    expect(lines).toHaveLength(events.length);
    const last = lines.at(-1) ?? "";
    for (const part of expected) {
      expect(last).toMatch(typeof part === "string" ? new RegExp(part) : part);
    }
    expect(last).toMatch(/\.$/);
  });

  it("log: the sentences never show an engine id or a type id", () => {
    const events = SENTENCES.flatMap(([, list]) => list);
    for (const line of describeEvents(events, duel, duel)) {
      expect(line).not.toMatch(/\b[ns]\d+\b|knight|cleric/i);
    }
  });

  it("log: turning a paralysis on and off reads differently", () => {
    const [on, off] = describeEvents(
      [
        { type: "effect", kind: "paralyze", unit: "s1", on: true },
        { type: "effect", kind: "paralyze", unit: "s1", on: false },
      ],
      duel,
      duel,
    );
    expect(on).not.toBe(off);
  });

  it.each<UnitType>(["assassin", "mud-golem", "furgon"])(
    "log: a special attack by a %s is named",
    (type) => {
      const state = createGame({ north: [{ type, x: 5, y: 4 }], south: SOUTH, first: "north" });
      const events: GameEvent[] = [{ type: "attack", unit: "n1", target: null, special: true }];
      const [line] = describeEvents(events, state, state);
      expect(line).toContain(SPECIAL_NAMES[type]);
    },
  );

  it("log: a Summon names the tile each Thornbush grows on", () => {
    const state = createGame({
      north: [{ type: "furgon", x: 5, y: 4 }],
      south: SOUTH,
      first: "north",
    });
    const { state: after, events } = apply(state, {
      type: "attack",
      unit: "n1",
      target: { x: 5, y: 3 },
    });
    const lines = describeEvents(events, state, after);
    expect(lines).toHaveLength(events.length);
    const grown = events.filter((event) => event.type === "summon");
    expect(grown.length).toBeGreaterThan(0);
    for (const event of grown) {
      const at = tileName(event.at);
      expect(lines.some((line) => line.includes(at))).toBe(true);
    }
  });

  it("log: a real attack that destroys a unit and ends the game gets one sentence per event", () => {
    const set: GameState = structuredClone(duel);
    unitOf(set, "n1").y = 5;
    unitOf(set, "s1").hp = 1;
    const { state: after, events } = apply(
      set,
      { type: "attack", unit: "n1", target: aimedAt },
      HITS,
    );
    const types = events.map((event) => event.type);
    expect(types).toEqual(expect.arrayContaining(["attack", "hit", "destroyed", "result"]));

    const lines = describeEvents(events, set, after);
    expect(lines).toHaveLength(events.length);
    expect(lines[types.indexOf("destroyed")]).toMatch(/South.*Vanguard|Vanguard.*South/);
    expect(lines[types.indexOf("result")]).toContain("North");
  });
});

describe("log: forecasts", () => {
  const unitOfType = (type: UnitType) =>
    unitOf(
      createGame({
        north: [
          { type, x: 5, y: 2 },
          { type: "knight", x: 4, y: 2 },
        ],
        south: [{ type: "knight", x: 5, y: 2 }],
        first: "north",
      }),
      "n1",
    );

  it("log: a strike reads as its chance and damage", () => {
    expect(
      describeForecast(unitOfType("knight"), { unit: "s1", chance: 20, damage: 17, heal: 0 }),
    ).toBe("20% chance, 17 damage");
  });

  it("log: a heal reads as what it restores, or that there is nothing to heal", () => {
    const mender = unitOfType("cleric");
    expect(describeForecast(mender, { unit: "n2", chance: 100, damage: 0, heal: 6 })).toBe(
      "heals 6",
    );
    expect(describeForecast(mender, { unit: "n2", chance: 100, damage: 0, heal: 0 })).toBe(
      "nothing to heal",
    );
  });

  it("log: a focus spell reads as the spell, with any poison", () => {
    expect(
      describeForecast(unitOfType("enchantress"), { unit: "s1", chance: 100, damage: 0, heal: 0 }),
    ).toBe("takes the spell");
    expect(
      describeForecast(unitOfType("poison-wisp"), { unit: "s1", chance: 100, damage: 4, heal: 0 }),
    ).toBe("4 poison");
  });
});
