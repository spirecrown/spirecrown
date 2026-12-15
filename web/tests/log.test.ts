import {
  aimsAtSelf,
  apply,
  attackableTiles,
  createGame,
  damage,
  forecast,
  hitChance,
  isTile,
  UNITS,
} from "@spirecrown/engine";
import type {
  Focus,
  Forecast,
  GameEvent,
  GameState,
  Placement,
  Tile,
  UnitState,
  UnitType,
} from "@spirecrown/engine";
import { describe, expect, it } from "vitest";
import { describeEvents, describeForecast, explainedIn, explainForecast } from "../src/log";
import { SPECIAL_NAMES } from "../src/names";
import { tileName } from "../src/notation";
import { arena, HITS, unitOf } from "./helpers";
import type { Piece } from "./helpers";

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
      { type: "hit", unit: "s1", damage: 17, poison: false },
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
    expect(describeForecast(unitOfType("knight"), { chance: 20, damage: 17, heal: 0 })).toBe(
      "20% chance, 17 damage",
    );
  });

  it("log: a heal reads as what it restores, or that there is nothing to heal", () => {
    const mender = unitOfType("cleric");
    expect(describeForecast(mender, { chance: 100, damage: 0, heal: 6 })).toBe("heals 6");
    expect(describeForecast(mender, { chance: 100, damage: 0, heal: 0 })).toBe("nothing to heal");
  });

  it("log: a focus spell reads as the spell, with any poison", () => {
    expect(describeForecast(unitOfType("enchantress"), { chance: 100, damage: 0, heal: 0 })).toBe(
      "takes the spell",
    );
    expect(describeForecast(unitOfType("poison-wisp"), { chance: 100, damage: 4, heal: 0 })).toBe(
      "4 poison",
    );
  });
});

describe("log: why", () => {
  const TARGET = { x: 5, y: 5 };

  /** The tile a unit stands on, as a tile alone. */
  const tileOf = ({ x, y }: Tile): Tile => ({ x, y });

  /** The engine's forecast for the unit `id` when n1 aims at `aimed`, if the attack reaches it. */
  function reaching(state: GameState, id: string, aimed: Tile): Forecast | undefined {
    return forecast(state, "n1", aimed).find((each) => each.unit === id);
  }

  /** The working for the unit `id` when n1 aims at `aimed`: the unit's own tile, unless given. */
  function why(state: GameState, id = "s1", aimed = tileOf(unitOf(state, id))): string[] {
    const found = reaching(state, id, aimed);
    if (!found) throw new Error(`the attack does not reach ${id}`);
    return explainForecast(unitOf(state, "n1"), unitOf(state, id), found);
  }

  /** North's `attacker` n1 on (5, 4), straight north of south's `target` s1 on (5, 5). */
  function faceOff(attacker: UnitType, target: UnitType, more: Partial<UnitState> = {}): GameState {
    return arena([[attacker, 5, 4]], [[target, 5, 5, more]]);
  }

  /** A Vanguard's blow on a Vanguard. */
  const BLOW = [
    "Power 22.",
    "Armor 25.",
    "22 × (100 − 25) ÷ 100 = 16.5.",
    "Rounded to the nearest whole number, halves up: 17.",
    "Damage if it hits: 17.",
  ];
  /** A Vanguard's blow on a unit with no Armor. */
  const BARE = ["Power 22.", "Armor 0.", "Damage if it hits: 22."];
  const UNBLOCKABLE = ["This attack can't be blocked.", "Chance to hit: 100%."];
  const BARRIER = "It is under a Barrier, so nothing but a focus spell touches it.";
  const SPELL = [
    "A focus spell always takes effect, even through a Barrier.",
    "Chance to hit: 100%.",
  ];
  const POISON =
    "Poison: 4 damage now and 4 more at the end of every turn, either player's. Armor doesn't reduce it, and it never takes a unit below 1 hit point.";

  const holding = (kind: Focus["kind"], ...targets: string[]): Partial<UnitState> => ({
    focus: { kind, targets },
  });

  // Aim-explainer plan, test 18, and the example it names: "A South Vanguard with a modifier of
  // +48 hit from the side: "Attacked from the side." / "Block 80, modifier +48: 128." / "Halved
  // from the side: 64." / "Chance to block: 64%. Chance to hit: 36%."" and the damage lines.
  it("log: why: a blockable attack from the side adds the modifier, then halves, then works out the damage", () => {
    expect(why(faceOff("knight", "knight", { facing: "E", blockModifier: 48 }))).toEqual([
      "Attacked from the side.",
      "Block 80, modifier +48: 128.",
      "Halved from the side: 64.",
      "Chance to block: 64%. Chance to hit: 36%.",
      ...BLOW,
    ]);
  });

  // Aim-explainer plan, test 19: "the +40.6 example, and −28.4 giving "Block 80, modifier −29:
  // 51."." Decision: "The modifier is shown rounded down".
  it("log: why: a chance past 100 is held, and a fractional modifier is shown rounded down", () => {
    expect(why(faceOff("knight", "knight", { blockModifier: 40.6 }))).toEqual([
      "Attacked from the front.",
      "Block 80, modifier +40: 120.",
      "Held between 0 and 100: 100.",
      "Chance to block: 100%. Chance to hit: 0%.",
      ...BLOW,
    ]);
    expect(why(faceOff("knight", "knight", { blockModifier: -28.4 }))).toEqual([
      "Attacked from the front.",
      "Block 80, modifier −29: 51.",
      "Chance to block: 51%. Chance to hit: 49%.",
      ...BLOW,
    ]);
  });

  // Rule 5.18 lowers the modifier by 200 − Block after a side block, so a Vanguard that just
  // blocked from the side has −120. The plan's decision: "with the minus sign "−"".
  it("log: why: a sum and a half below 0 are written with the minus sign", () => {
    expect(why(faceOff("knight", "knight", { facing: "E", blockModifier: -120 }))).toEqual([
      "Attacked from the side.",
      "Block 80, modifier −120: −40.",
      "Halved from the side: −20.",
      "Held between 0 and 100: 0.",
      "Chance to block: 0%. Chance to hit: 100%.",
      ...BLOW,
    ]);
  });

  // Aim-explainer plan, test 20: "behind (with "Attacked from behind." before it), zero-block (with
  // no approach line), focusing, paralyzed, and exhausted." Where it comes from is "left out when
  // the reason below is "zero-block", or when the approach is "around" and there is any reason".
  it("log: why: each reason a unit can't block has its own line", () => {
    const HIT = "Chance to hit: 100%.";
    const cases: [string, GameState, string[]][] = [
      [
        "behind",
        faceOff("knight", "knight", { facing: "S" }),
        ["Attacked from behind.", "Nothing blocks an attack from behind.", HIT, ...BLOW],
      ],
      [
        "zero-block",
        faceOff("knight", "cleric"),
        ["It can't block: its Block is 0.", HIT, ...BARE],
      ],
      [
        "focusing",
        arena(
          [["knight", 5, 4]],
          [
            ["barrier-ward", 5, 5, holding("barrier", "s2")],
            ["knight", 5, 7],
          ],
        ),
        ["It can't block while it is focusing.", HIT, ...BARE],
      ],
      [
        "paralyzed",
        arena(
          [
            ["knight", 5, 4],
            ["frost-golem", 5, 2, holding("paralyze", "s1")],
          ],
          [["knight", 5, 5]],
        ),
        ["Attacked from the front.", "It can't block while it is paralyzed.", HIT, ...BLOW],
      ],
      [
        "exhausted",
        faceOff("knight", "furgon", { exhausted: true }),
        ["Attacked from the front.", "It can't block while it is exhausted.", HIT, ...BARE],
      ],
    ];
    for (const [reason, state, lines] of cases) expect(why(state), reason).toEqual(lines);
  });

  // Aim-explainer plan, test 21: ""The Storm Spire blocks alike from every side." / "Block 100." /
  // "Chance to block: 100%. Chance to hit: 0%." and the damage lines."
  it("log: why: a Spire blocks alike from every side", () => {
    expect(why(faceOff("knight", "lightning-ward"))).toEqual([
      "The Storm Spire blocks alike from every side.",
      "Block 100.",
      "Chance to block: 100%. Chance to hit: 0%.",
      "Power 22.",
      "Armor 18.",
      "22 × (100 − 18) ÷ 100 = 18.04.",
      "Rounded to the nearest whole number, halves up: 18.",
      "Damage if it hits: 18.",
    ]);
  });

  // Aim-explainer plan, test 22: "the Wyrmcaller example, all seven lines": "A Wyrmcaller (with an
  // Elder Drake on its team) firing at a Vanguard held by a Granite Titan's armor".
  it("log: why: an unblockable attack shows its bonuses", () => {
    const state = arena(
      [
        ["dragonspeaker-mage", 5, 2],
        ["dragon-tyrant", 8, 2],
      ],
      [
        ["knight", 5, 5],
        ["stone-golem", 5, 6, holding("armor", "s1")],
      ],
    );
    expect(why(state)).toEqual([
      ...UNBLOCKABLE,
      "Power 15, bonus +12: 27.",
      "Armor 25, bonus +30, held between 0 and 100: 55.",
      "27 × (100 − 55) ÷ 100 = 12.15.",
      "Rounded to the nearest whole number, halves up: 12.",
      "Damage if it hits: 12.",
    ]);
  });

  // Aim-explainer plan, test 23: "the Flamecaster on a Mender (five lines), and a Hexer on a
  // Vanguard, whose "24 × (100 − 25) ÷ 100 = 18." is followed directly by "Damage if it hits:
  // 18."."
  it("log: why: Armor 0 shows no multiplication, and a whole product no rounding", () => {
    expect(why(faceOff("pyromancer", "cleric"))).toEqual([
      ...UNBLOCKABLE,
      "Power 15.",
      "Armor 0.",
      "Damage if it hits: 15.",
    ]);
    expect(why(faceOff("dark-magic-witch", "knight"))).toEqual([
      ...UNBLOCKABLE,
      "Power 24.",
      "Armor 25.",
      "24 × (100 − 25) ÷ 100 = 18.",
      "Damage if it hits: 18.",
    ]);
  });

  // Aim-explainer plan, test 24: "the Barrier line and "Chance to hit: 0%." for a Vanguard's
  // attack; the Barrier line alone for a heal." A focus spell is the one attack the Barrier line
  // is not for: "a Barrier, for any attack but a focus spell, heals included".
  it("log: why: a Barrier stops all but a focus spell", () => {
    const warded = (attacker: UnitType) =>
      arena(
        [[attacker, 5, 4]],
        [
          ["knight", 5, 5],
          ["barrier-ward", 5, 7, holding("barrier", "s1")],
        ],
      );
    expect(why(warded("knight"))).toEqual([BARRIER, "Chance to hit: 0%."]);
    expect(why(warded("poison-wisp"))).toEqual([...SPELL, POISON]);

    const healed = arena(
      [
        ["cleric", 5, 3],
        ["knight", 5, 4, { hp: 40 }],
        ["barrier-ward", 2, 2, holding("barrier", "n2")],
      ],
      [["knight", 5, 8]],
    );
    expect(why(healed, "n2")).toEqual([BARRIER]);
  });

  // Aim-explainer plan, test 25: "the Blight Moth's three lines and the Mesmer's two."
  it("log: why: poison and the other focus spells", () => {
    expect(why(faceOff("poison-wisp", "knight"))).toEqual([...SPELL, POISON]);
    expect(why(faceOff("enchantress", "knight"))).toEqual(SPELL);
  });

  // Aim-explainer plan, test 26: ""Heals the Mender's Power, 12, but never past the unit's starting
  // hit points: 5." for a friend 5 below its start, and the nothing-to-heal line for one at its
  // start."
  it("log: why: a heal, and nothing to heal", () => {
    const state = arena(
      [
        ["cleric", 5, 3],
        ["knight", 5, 4, { hp: UNITS.knight.hp - 5 }],
        ["knight", 6, 4],
      ],
      [["knight", 5, 8]],
    );
    expect(why(state, "n2")).toEqual([
      "Heals the Mender's Power, 12, but never past the unit's starting hit points: 5.",
    ]);
    expect(why(state, "n3")).toEqual([
      "It is at its starting hit points, so there is nothing to heal.",
    ]);
  });

  // Aim-explainer plan, test 27: "a Vanguard on a Thornbush ends "It can't block: its Block is 0."
  // … "A Thornbush has no hit points: any blow that lands destroys it.""
  it("log: why: a Thornbush falls to any blow", () => {
    expect(why(faceOff("knight", "shrub"))).toEqual([
      "It can't block: its Block is 0.",
      "Chance to hit: 100%.",
      ...BARE,
      "A Thornbush has no hit points: any blow that lands destroys it.",
    ]);
  });

  /** One type of each kind of attack: blockable, unblockable, focus, heal, and Summon. */
  const KINDS: UnitType[] = ["knight", "lightning-ward", "poison-wisp", "cleric", "furgon"];

  /** The tiles next to (5, 5) or in line with it, straight and diagonal, to the board's edge. */
  function standpoints(): Tile[] {
    const steps = [-1, 0, 1];
    return steps
      .flatMap((dx) => steps.map((dy) => ({ dx, dy })))
      .filter(({ dx, dy }) => dx !== 0 || dy !== 0)
      .flatMap(({ dx, dy }) =>
        [1, 2, 3, 4, 5].map((far) => ({ x: TARGET.x + dx * far, y: TARGET.y + dy * far })),
      )
      .filter(({ x, y }) => isTile(x, y));
  }

  /** The first of n1's aims that reaches the unit `id`, if any does from where n1 stands. */
  function aim(state: GameState, id: string): Tile | undefined {
    const aims = aimsAtSelf(state, "n1")
      ? [tileOf(unitOf(state, "n1"))]
      : attackableTiles(state, "n1");
    return aims.find((aimed) => reaching(state, id, aimed));
  }

  /** The one number `pattern` captures among the lines, or null when no line has it. */
  function numberIn(lines: string[], pattern: RegExp): number | null {
    const found = lines.flatMap((line) => pattern.exec(line)?.[1] ?? []);
    expect(found.length, lines.join(" ")).toBeLessThanOrEqual(1);
    return found.length > 0 ? Number(found[0]) : null;
  }

  /** Rule 5.14, worked out here: the chance to block, with the half taken from the side. */
  function blockChance(blocking: number, modifier: number, fromSide: boolean): number {
    const sum = blocking + Math.floor(modifier);
    return Math.min(100, Math.max(0, fromSide ? Math.floor(sum / 2) : sum));
  }

  // Aim-explainer plan, test 28: "over the same attacker, target, and tile set as test 14 (types
  // reduced to one of each attack kind to keep it fast), the "Chance to hit: N%." line has N =
  // `hitChance`, and the "Damage if it hits: D." line, when present, has D = `damage`." As there,
  // a Barrier is tried on every pairing, and a heal is aimed at the healer's own team. A heal's
  // working has neither line, and a spell's or a barred attack's has no damage line. The chance to
  // block is also worked out here, by the rule's order, since the plan's shown working expects
  // this test to fail when the half and the modifier are swapped in the engine.
  it("log: why: every working ends on the engine's chance and damage", () => {
    for (const attacker of KINDS) {
      const kind = UNITS[attacker].attack;
      const id = kind === "heal" ? "n3" : "s1";
      /** North's attacker n1 and Aegis Spire n2, and the target on (5, 5): s1, or n3 for a heal. */
      const pairing = (target: UnitType, from: Tile, modifier = 0, barrier = false) => {
        const aimedAt: Piece = [target, TARGET.x, TARGET.y, { blockModifier: modifier }];
        const north: Piece[] = [
          [attacker, from.x, from.y],
          ["barrier-ward", 2, 0, barrier ? holding("barrier", id) : {}],
        ];
        return kind === "heal" ? arena([...north, aimedAt], []) : arena(north, [aimedAt]);
      };
      let reached = 0;
      for (const target of KINDS) {
        for (const from of standpoints()) {
          const aimed = aim(pairing(target, from), id);
          if (aimed) {
            reached += 1;
            for (const modifier of [-150, -28.4, 0, 48, 130]) {
              for (const barrier of [false, true]) {
                const state = pairing(target, from, modifier, barrier);
                const label = `a ${attacker} at ${tileName(from)} on a ${target}, modifier ${modifier}, Barrier ${barrier}`;
                const lines = why(state, id, aimed);
                const struck = (kind === "blockable" || kind === "unblockable") && !barrier;
                expect(numberIn(lines, /Chance to hit: (\d+)%\.$/), label).toBe(
                  kind === "heal" ? null : hitChance(state, "n1", id),
                );
                expect(numberIn(lines, /^Damage if it hits: (\d+)\.$/), label).toBe(
                  struck ? damage(state, "n1", id) : null,
                );
                const guard = reaching(state, id, aimed)?.guard;
                expect(numberIn(lines, /^Chance to block: (\d+)%\./), label).toBe(
                  guard && !guard.noBlock
                    ? blockChance(UNITS[target].blocking, modifier, guard.approach === "side")
                    : null,
                );
              }
            }
          }
        }
      }
      // A Summon touches no unit (rule 9.13); every other attack reaches its target from somewhere.
      expect(reached > 0, attacker).toBe(kind !== "summon");
    }
  });

  // Aim-explainer plan, "For other rows", row 15: the working links to How to play "at
  // `#blocking` for a blockable attack, at `#damage` for an unblockable one, and at `#focus` for a
  // focus spell"; a heal goes to the same part as damage, "Damage and healing".
  it("log: why: each kind of attack is explained in its own part of How to play", () => {
    const parts = (["knight", "pyromancer", "poison-wisp", "cleric"] as const).map(explainedIn);
    expect(parts).toEqual(["blocking", "damage", "focus", "damage"]);
  });
});
