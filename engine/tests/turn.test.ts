import { describe, expect, it } from "vitest";
import { apply, createGame } from "../src/index";
import type { Command, GameState, Side, UnitType } from "../src/index";
import {
  arena,
  attack,
  expectRefused,
  face,
  formation,
  has,
  move,
  NORTH_SPARE,
  pass,
  play,
  SOUTH_SPARE,
  special,
  TYPES,
  unit,
} from "./helpers";

/** A knight each at (5,4) and (5,6), and a spare knight each far away. */
function duel(): GameState {
  return arena(
    [
      ["knight", 5, 4],
      ["knight", 8, 0],
    ],
    [
      ["knight", 5, 6],
      ["knight", 2, 10],
    ],
  );
}

/** A north Enchantress that has paralyzed the south knight s1. */
function held(): GameState {
  const state = arena(
    [
      ["enchantress", 5, 4],
      ["knight", 8, 0],
    ],
    [
      ["knight", 5, 6],
      ["knight", 2, 10],
    ],
  );
  return play(state, attack("n1", 5, 4));
}

const OPENS_WAITING: UnitType[] = [
  "scout",
  "pyromancer",
  "dragonspeaker-mage",
  "dark-magic-witch",
  "mud-golem",
  "golem-ambusher",
  "dragon-tyrant",
  "poison-wisp",
];

function openingWait(type: UnitType, first: Side): number {
  const north = formation([type, "cleric"]);
  return unit(createGame({ north, south: formation(["knight"]), first }), "n1").wait;
}

describe("3. a turn", () => {
  it.each(["north", "south"] as const)("3.1: the game opens on the first turn of %s", (first) => {
    const team = formation(["knight"]);
    const state = createGame({ north: team, south: team, first });
    expect(state).toMatchObject({ toMove: first, turn: 1, acted: null, result: null });
  });

  it("3.2: a second unit cannot be commanded in the same turn", () => {
    const moved = play(duel(), move("n1", 5, 5));
    expect(moved.acted).toEqual({ unit: "n1", moved: true, attacked: false });
    expectRefused(() => apply(moved, move("n2", 8, 1)), "3.2");
    expectRefused(() => apply(moved, attack("n2", 8, 1)), "3.2");
    expectRefused(() => apply(moved, face("n2", "E")), "3.2");
  });

  it("3.3: a unit may move and then attack, and the state given is left as it was", () => {
    const state = duel();
    const before = structuredClone(state);
    const done = play(state, move("n1", 5, 5), attack("n1", 4, 5));
    expect(state).toEqual(before);
    expect(unit(done, "n1")).toMatchObject({ x: 5, y: 5 });
    expect(done.acted).toEqual({ unit: "n1", moved: true, attacked: true });
    expect(done.toMove).toBe("north");
  });

  it("3.3: a unit may attack and then move", () => {
    const done = play(duel(), attack("n1", 4, 4), move("n1", 5, 5));
    expect(unit(done, "n1")).toMatchObject({ x: 5, y: 5 });
    expect(done.acted).toEqual({ unit: "n1", moved: true, attacked: true });
  });

  it("3.3: a unit cannot move twice in a turn", () => {
    const moved = play(duel(), move("n1", 5, 5));
    expectRefused(() => apply(moved, move("n1", 5, 4)), "3.3");
  });

  it("3.3: a unit cannot attack twice in a turn", () => {
    const attacked = play(duel(), attack("n1", 4, 4));
    expectRefused(() => apply(attacked, attack("n1", 6, 4)));
  });

  it("3.4: changing direction ends the turn at once", () => {
    const turned = play(duel(), face("n1", "E"));
    expect(unit(turned, "n1").facing).toBe("E");
    expect(turned).toMatchObject({ toMove: "south", turn: 2, acted: null });
  });

  it("3.4: choosing the direction the unit already faces also ends the turn", () => {
    const turned = play(duel(), face("n1", "S"));
    expect(unit(turned, "n1").facing).toBe("S");
    expect(turned.toMove).toBe("south");
  });

  it("3.4: a unit may change direction after moving and attacking", () => {
    const turned = play(duel(), move("n1", 5, 5), attack("n1", 4, 5), face("n1", "N"));
    expect(unit(turned, "n1")).toMatchObject({ x: 5, y: 5, facing: "N" });
    expect(turned.toMove).toBe("south");
  });

  it.each(["lightning-ward", "barrier-ward"] as const)(
    "3.5: a %s cannot change direction",
    (ward) => {
      const state = arena(
        [
          [ward, 5, 2],
          ["knight", 8, 0],
        ],
        [["knight", 2, 10]],
      );
      expectRefused(() => apply(state, face("n1", "S")));
    },
  );

  it("3.6: a player may pass without acting", () => {
    const state = duel();
    const passed = play(state, pass);
    expect(passed).toMatchObject({ toMove: "south", turn: 2, acted: null, result: null });
    expect(passed.units).toEqual(state.units);
  });

  it("3.6: a player may pass after acting", () => {
    const passed = play(duel(), move("n1", 5, 5), pass);
    expect(unit(passed, "n1")).toMatchObject({ x: 5, y: 5 });
    expect(passed).toMatchObject({ toMove: "south", turn: 2, acted: null });
  });

  it("3.7: a unit with wait left cannot be commanded", () => {
    const team = formation(["scout", "knight"]);
    const state = createGame({ north: team, south: formation(["knight"]), first: "north" });
    expectRefused(() => apply(state, move("n1", 2, 1)), "3.7");
    expectRefused(() => apply(state, attack("n1", 2, 1)), "3.7");
    expectRefused(() => apply(state, face("n1", "E")), "3.7");
  });

  it("3.7: a paralyzed unit cannot be commanded", () => {
    const state = held();
    expect(state.toMove).toBe("south");
    expectRefused(() => apply(state, move("s1", 5, 7)), "3.7");
    expectRefused(() => apply(state, attack("s1", 5, 5)), "3.7");
    expectRefused(() => apply(state, face("s1", "E")), "3.7");
  });

  it("3.9: a special attack is the unit's one attack for the turn", () => {
    const state = arena(
      [
        ["mud-golem", 5, 4],
        ["knight", 8, 0],
      ],
      [
        ["cleric", 5, 6],
        ["knight", 2, 10],
      ],
    );
    const quaked = play(state, special("n1"));
    expect(quaked.acted).toEqual({ unit: "n1", moved: false, attacked: true });
    expectRefused(() => apply(quaked, attack("n1", 5, 3)));
    expectRefused(() => apply(play(state, attack("n1", 5, 3)), special("n1")));
  });

  it("3.9: a unit may still move after its special attack", () => {
    const state = arena([["mud-golem", 5, 4], NORTH_SPARE], [["cleric", 5, 6]]);
    const done = play(state, special("n1"), move("n1", 5, 2));
    expect(done.acted).toEqual({ unit: "n1", moved: true, attacked: true });
  });

  it("3.10: the turn goes on after a mobile unit has moved and attacked, for it can turn", () => {
    const done = play(duel(), move("n1", 5, 5), attack("n1", 4, 5));
    expect(done).toMatchObject({ toMove: "north", turn: 1 });
  });

  it("3.10: the turn ends by itself when an immobile unit has attacked", () => {
    const state = arena(
      [
        ["lightning-ward", 5, 2],
        ["knight", 8, 0],
      ],
      [
        ["knight", 5, 5],
        ["knight", 2, 10],
      ],
    );
    const { state: after, events } = apply(state, attack("n1", 5, 5));
    expect(after).toMatchObject({ toMove: "south", turn: 2, acted: null });
    expect(events).toContainEqual({ type: "turn-end", side: "north" });
  });

  it("3.10: the turn ends by itself when the unit begins to focus", () => {
    expect(held()).toMatchObject({ toMove: "south", turn: 2, acted: null });
  });

  it("3.10: the turn ends by itself when the unit has died", () => {
    const state = arena(
      [
        ["assassin", 5, 4, { hp: 4 }],
        ["knight", 8, 0],
      ],
      [
        ["cleric", 5, 5],
        ["knight", 2, 10],
      ],
    );
    const after = play(state, special("n1"));
    expect(has(after, "n1")).toBe(false);
    expect(after).toMatchObject({ toMove: "south", turn: 2, result: null });
  });

  it("3.11: a turn passes by itself when its player has no unit to command", () => {
    const start = arena([["knight", 5, 4]], [["knight", 5, 6, { wait: 2 }]]);

    const { state: third, events } = apply(start, pass);
    expect(events.filter((event) => event.type === "turn-end")).toEqual([
      { type: "turn-end", side: "north" },
      { type: "turn-end", side: "south" },
    ]);
    expect(third).toMatchObject({ toMove: "north", turn: 3, result: null });
    expect(unit(third, "s1").wait).toBe(1);

    const fifth = play(third, pass);
    expect(fifth).toMatchObject({ toMove: "north", turn: 5, result: null });
    expect(unit(fifth, "s1").wait).toBe(0);

    expect(play(fifth, pass)).toMatchObject({ toMove: "south", turn: 6, result: null });
  });

  it.each(TYPES)("3.12: a %s on the side that moves first opens with its wait", (type) => {
    expect(openingWait(type, "north")).toBe(OPENS_WAITING.includes(type) ? 1 : 0);
  });

  it.each(OPENS_WAITING)("3.13: a %s on the side that moves second opens ready", (type) => {
    expect(openingWait(type, "south")).toBe(0);
  });
});

describe("commands that name nothing real", () => {
  it("3.2: a command to a unit that is not on the board is refused", () => {
    const state = arena([["knight", 5, 4], NORTH_SPARE], [SOUTH_SPARE]);
    expectRefused(() => apply(state, move("n9", 5, 5)), "3.2");
  });

  it("1.3: a change to a direction that is not north, east, south, or west is refused", () => {
    const state = arena([["knight", 5, 4], NORTH_SPARE], [SOUTH_SPARE]);
    const sideways = { type: "face", unit: "n1", direction: "NE" } as unknown as Command;
    expectRefused(() => apply(state, sideways), "1.3");
  });
});
