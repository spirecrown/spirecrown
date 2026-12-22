import {
  apply,
  attackableTiles,
  canSpecial,
  createGame,
  damage,
  forecast,
  hitChance,
  movableTiles,
  RuleError,
  turnTimeLimit,
} from "@spirecrown/engine";
import type { Command, Placement } from "@spirecrown/engine";
import { replay } from "@spirecrown/protocol";
import type { Played } from "@spirecrown/protocol";
import { describe, expect, it } from "vitest";
import { describeEvents } from "../src/log";
import { Match } from "../src/match";
import type { Allow } from "../src/match";
import {
  aimedVolley,
  arena,
  BLOCKS,
  confirming,
  DEFAULT_TEAM,
  HITS,
  KNIGHT,
  matchAt,
  newMatch,
  setupOf,
  sorted,
  unitOf,
} from "./helpers";
import { easyGame } from "./record-helpers";

const NORTH_KNIGHT = { x: 5, y: 4 };
const SOUTH_KNIGHT = { x: 5, y: 6 };
const BETWEEN = { x: 5, y: 5 };

/** North's knight has stepped up beside south's, and its attack is the thing to aim. */
function stepped(roll = HITS) {
  const made = newMatch(KNIGHT, KNIGHT, "north", roll);
  made.match.activate(NORTH_KNIGHT);
  made.match.activate(BETWEEN);
  return made;
}

describe("match: the controller asks the engine", () => {
  it("match: the game begins as the engine's createGame makes it, with north as given and south turned", () => {
    const { match } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM, "south");
    expect(match.state).toEqual(
      createGame({ north: DEFAULT_TEAM, south: DEFAULT_TEAM, first: "south" }),
    );
    expect(match.view().selected).toBeNull();
    expect(match.view().message).toBeNull();
  });

  it("match: selecting a ready unit of the side to move highlights exactly the engine's movable tiles", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    const state = match.state;
    match.activate(NORTH_KNIGHT);
    const view = match.view();
    expect(view.selected).toBe("n1");
    expect(view.commandable).toBe(true);
    expect(view.mode).toBe("move");
    expect(sorted(view.movable)).toEqual(sorted(movableTiles(state, "n1")));
    expect(view.movable.length).toBeGreaterThan(0);
    expect(view.attackable).toEqual([]);
    expect([view.canMove, view.canAttack, view.canFace]).toEqual([true, true, true]);
    expect(view.canSpecial).toBe(canSpecial(state, "n1"));
  });

  it("match: Attack mode highlights exactly the engine's attackable tiles", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    const state = match.state;
    match.activate(NORTH_KNIGHT);
    match.setMode("attack");
    const view = match.view();
    expect(view.mode).toBe("attack");
    expect(sorted(view.attackable)).toEqual(sorted(attackableTiles(state, "n1")));
    expect(view.attackable.length).toBeGreaterThan(0);
    expect(view.movable).toEqual([]);

    match.setMode("move");
    expect(sorted(match.view().movable)).toEqual(sorted(movableTiles(state, "n1")));
    expect(match.view().attackable).toEqual([]);
  });

  it("activate: a unit that cannot move starts in attack mode, and a unit that cannot turn has no Face", () => {
    const { match } = newMatch(
      [
        { type: "knight", x: 5, y: 4 },
        { type: "lightning-ward", x: 5, y: 1 },
      ],
      KNIGHT,
    );
    const state = match.state;
    match.activate({ x: 5, y: 1 });
    const view = match.view();
    expect(view.selected).toBe("n2");
    expect(view.mode).toBe("attack");
    expect(sorted(view.attackable)).toEqual(sorted(attackableTiles(state, "n2")));
    expect([view.canMove, view.canAttack, view.canFace]).toEqual([false, true, false]);
  });

  it("match: selecting an enemy shows its details but no actions", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    match.activate(SOUTH_KNIGHT);
    const view = match.view();
    expect(view.selected).toBe("s1");
    expect(view.commandable).toBe(false);
    expect(view.mode).toBeNull();
    expect(view.movable).toEqual([]);
    expect(view.attackable).toEqual([]);
    expect([view.canMove, view.canAttack, view.canSpecial, view.canFace]).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it("match: selecting a waiting unit shows its details but no actions", () => {
    // North moves first, so its scout opens with a wait (rule 3.12).
    const { match } = newMatch(
      [
        { type: "knight", x: 5, y: 4 },
        { type: "scout", x: 9, y: 2 },
      ],
      KNIGHT,
    );
    expect(unitOf(match.state, "n2").wait).toBeGreaterThan(0);
    match.activate({ x: 9, y: 2 });
    const view = match.view();
    expect(view.selected).toBe("n2");
    expect(view.commandable).toBe(false);
    expect(view.mode).toBeNull();
    expect(view.movable).toEqual([]);
    expect([view.canMove, view.canAttack, view.canSpecial, view.canFace]).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it("activate: a tile that is neither a move nor a target clears the selection", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    match.activate(NORTH_KNIGHT);
    match.activate({ x: 0, y: 5 });
    expect(match.view().selected).toBeNull();
    expect(match.view().movable).toEqual([]);
  });

  it("match: a move applies, and the mode becomes attack", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    const before = match.state;
    match.activate(NORTH_KNIGHT);
    match.activate(BETWEEN);
    const moved = apply(before, { type: "move", unit: "n1", to: BETWEEN });
    expect(match.state).toEqual(moved.state);
    const view = match.view();
    expect(view.selected).toBe("n1");
    expect(view.mode).toBe("attack");
    expect(view.canMove).toBe(false);
    expect(view.canAttack).toBe(true);
    expect(match.log).toEqual(
      expect.arrayContaining(describeEvents(moved.events, before, moved.state)),
    );
  });

  it("match: an attack takes two clicks, and the preview's chance and damage match the engine's", () => {
    const { match } = stepped();
    const before = match.state;
    match.activate(SOUTH_KNIGHT);
    const view = match.view();
    expect(view.aimed).toEqual(SOUTH_KNIGHT);
    expect(view.area).toContainEqual(SOUTH_KNIGHT);
    expect(view.previews).toMatchObject([
      {
        unit: "s1",
        chance: hitChance(before, "n1", "s1"),
        damage: damage(before, "n1", "s1"),
        heal: 0,
      },
    ]);
    expect(match.state).toEqual(before);

    match.activate(SOUTH_KNIGHT);
    const struck = apply(before, { type: "attack", unit: "n1", target: SOUTH_KNIGHT }, HITS);
    expect(match.state).toEqual(struck.state);
    expect(unitOf(match.state, "s1").hp).toBe(unitOf(before, "s1").hp - damage(before, "n1", "s1"));
    expect(match.view().aimed).toBeNull();
  });

  it("match: the Attack button commits the aimed tile", () => {
    const { match } = stepped();
    const before = match.state;
    match.activate(SOUTH_KNIGHT);
    match.commit();
    const struck = apply(before, { type: "attack", unit: "n1", target: SOUTH_KNIGHT }, HITS);
    expect(match.state).toEqual(struck.state);
  });

  it("match: the attack draws its block from the injected roll", () => {
    const { match } = stepped(BLOCKS);
    const before = match.state;
    match.activate(SOUTH_KNIGHT);
    match.activate(SOUTH_KNIGHT);
    const blocked = apply(before, { type: "attack", unit: "n1", target: SOUTH_KNIGHT }, BLOCKS);
    expect(match.state).toEqual(blocked.state);
    expect(unitOf(match.state, "s1").hp).toBe(unitOf(before, "s1").hp);
  });

  it("match: an attack that reaches several units previews each one's chance and damage", () => {
    const { match } = aimedVolley();
    const state = match.state;
    const view = match.view();
    expect(view.aimed).toEqual(SOUTH_KNIGHT);
    expect(view.area.length).toBeGreaterThan(1);
    expect(view.area).toContainEqual(SOUTH_KNIGHT);
    expect(view.previews).toHaveLength(2);
    for (const id of ["s1", "s2"]) {
      expect(view.previews.find((preview) => preview.unit === id)).toMatchObject({
        unit: id,
        chance: hitChance(state, "n1", id),
        damage: damage(state, "n1", id),
        heal: 0,
      });
      expect(view.area).toContainEqual({ x: unitOf(state, id).x, y: unitOf(state, id).y });
    }
  });

  it("match: a refused command leaves the state unchanged and sets a message naming the rule", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    match.activate(NORTH_KNIGHT);
    const before = structuredClone(match.state);
    expect(() => match.special()).not.toThrow();
    expect(match.state).toEqual(before);
    expect(match.view().message).toMatch(/rule \d+\.\d+/);
  });

  it("match: a unit that cannot turn is refused when told to face", () => {
    const { match } = newMatch(
      [
        { type: "knight", x: 5, y: 4 },
        { type: "lightning-ward", x: 5, y: 1 },
      ],
      KNIGHT,
    );
    match.activate({ x: 5, y: 1 });
    const before = structuredClone(match.state);
    expect(() => match.face("N")).not.toThrow();
    expect(match.state).toEqual(before);
    expect(match.view().message).toMatch(/rule \d+\.\d+/);
  });

  it("activate: a second unit is refused once another has acted this turn", () => {
    const { match } = newMatch(
      [
        { type: "knight", x: 5, y: 4 },
        { type: "cleric", x: 5, y: 0 },
      ],
      KNIGHT,
    );
    match.activate(NORTH_KNIGHT);
    match.activate(BETWEEN);
    const before = structuredClone(match.state);
    expect(() => match.activate({ x: 5, y: 0 })).not.toThrow();
    expect(match.state).toEqual(before);
    expect(match.view().message).toMatch(/rule \d+\.\d+/);
  });

  it("match: the message stays until the next accepted command clears it", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    match.activate(NORTH_KNIGHT);
    match.special();
    expect(match.view().message).not.toBeNull();
    match.endTurn();
    expect(match.view().message).toBeNull();
  });

  it("match: Face applies, and ends the turn", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    const before = match.state;
    match.activate(NORTH_KNIGHT);
    match.face("E");
    const turned = apply(before, { type: "face", unit: "n1", direction: "E" });
    expect(match.state).toEqual(turned.state);
    expect(match.state.toMove).toBe("south");
  });

  it("match: End turn applies as a pass", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    const before = match.state;
    match.endTurn();
    expect(match.state).toEqual(apply(before, { type: "pass" }).state);
  });

  it("match: Surrender applies for the side to move", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    const before = match.state;
    match.surrender();
    expect(match.state).toEqual(apply(before, { type: "surrender", side: "north" }).state);
    expect(match.state.result).toEqual({ kind: "win", winner: "south", by: "surrender" });
  });

  it("match: the Special button applies the special attack when the engine allows it", () => {
    // South moves first, so the Mud Golem, which opens waiting (rule 3.12), is ready on north's turn.
    const north: Placement[] = [{ type: "mud-golem", x: 5, y: 4 }];
    const { match } = newMatch(north, KNIGHT, "south");
    match.endTurn();
    const before = match.state;
    match.activate(NORTH_KNIGHT);
    expect(canSpecial(before, "n1")).toBe(true);
    expect(match.view().canSpecial).toBe(true);
    match.special();
    expect(match.state).toEqual(apply(before, { type: "special", unit: "n1" }).state);
  });

  it("cancel: Escape clears the aim, then the selection", () => {
    const { match } = stepped();
    match.activate(SOUTH_KNIGHT);
    expect(match.view().aimed).not.toBeNull();
    match.cancel();
    expect(match.view().aimed).toBeNull();
    expect(match.view().selected).toBe("n1");
    match.cancel();
    expect(match.view().selected).toBeNull();
  });
});

describe("match: the turn timer", () => {
  it("match: the limit is 300 seconds on turns 1 and 2", () => {
    const { match, wind } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM);
    expect(match.timeLeft()).toBe(300);
    wind(10);
    expect(match.timeLeft()).toBe(290);

    match.endTurn();
    expect(match.state.turn).toBe(2);
    expect(match.timeLeft()).toBe(300);
  });

  it("match: from turn 3 the limit is the engine's turnTimeLimit", () => {
    const { match, wind } = newMatch(DEFAULT_TEAM, DEFAULT_TEAM);
    match.endTurn();
    wind(20);
    match.endTurn();
    expect(match.state.turn).toBe(3);
    expect(turnTimeLimit(match.state)).toBeLessThan(300);
    expect(match.timeLeft()).toBe(turnTimeLimit(match.state));
  });

  it("match: the timer sends timeout at the limit, and with no command the side surrenders (rule 3.17)", () => {
    const { match, wind } = newMatch(KNIGHT, KNIGHT);
    const before = match.state;
    wind(299);
    match.tick();
    expect(match.state).toEqual(before);

    wind(1);
    expect(match.timeLeft()).toBe(0);
    match.tick();
    expect(match.state).toEqual(apply(before, { type: "timeout" }).state);
    expect(match.state.result).toEqual({ kind: "win", winner: "south", by: "surrender" });
  });

  it("match: at the limit after a command, the timeout only ends the turn", () => {
    const { match, wind } = newMatch(KNIGHT, KNIGHT);
    match.activate(NORTH_KNIGHT);
    match.activate(BETWEEN);
    const expected = apply(match.state, { type: "timeout" }).state;
    wind(300);
    match.tick();
    expect(match.state).toEqual(expected);
    expect(match.state.result).toBeNull();
    expect(match.state.toMove).toBe("south");
    expect(match.timeLeft()).toBe(300);
  });

  it("match: timedOut is true only when the clock's timeout ended the game", () => {
    const surrendered = newMatch(KNIGHT, KNIGHT).match;
    surrendered.surrender();
    expect(surrendered.state.result).not.toBeNull();
    expect(surrendered.timedOut).toBe(false);

    const idle = newMatch(KNIGHT, KNIGHT);
    expect(idle.match.timedOut).toBe(false);
    idle.wind(300);
    idle.match.tick();
    expect(idle.match.state.result?.kind).toBe("win");
    expect(idle.match.timedOut).toBe(true);

    const moved = newMatch(KNIGHT, KNIGHT);
    moved.match.activate(NORTH_KNIGHT);
    moved.match.activate(BETWEEN);
    moved.wind(300);
    moved.match.tick();
    expect(moved.match.state.result).toBeNull();
    expect(moved.match.timedOut).toBe(false);
  });
});

describe("match: a result stops input", () => {
  it("match: nothing changes after the game is over", () => {
    const { match, wind } = newMatch(KNIGHT, KNIGHT);
    match.surrender();
    const done = structuredClone(match.state);
    wind(1000);
    const attempts = [
      () => match.activate(SOUTH_KNIGHT),
      () => match.activate(NORTH_KNIGHT),
      () => match.setMode("attack"),
      () => match.commit(),
      () => match.special(),
      () => match.face("N"),
      () => match.endTurn(),
      () => match.surrender(),
      () => match.tick(),
    ];
    for (const attempt of attempts) {
      expect(attempt).not.toThrow();
      expect(match.state).toEqual(done);
    }
    expect(match.view().selected).toBeNull();
  });
});

describe("Match constructor", () => {
  it("match: roll and now are optional", () => {
    const match = new Match({ north: KNIGHT, south: KNIGHT, first: "north" });
    expect(match.timeLeft()).toBe(300);
    expect(match.state.result).toBeNull();
  });
});

describe("match: review fixes", () => {
  /** South passes, so North's turn 2 has every unit ready (rule 3.13). */
  function northReady() {
    const made = newMatch(DEFAULT_TEAM, DEFAULT_TEAM, "south");
    made.match.endTurn();
    return made;
  }

  const FLAMECASTER = { x: 3, y: 1 };
  const MOVED = { x: 3, y: 3 };
  const VANGUARD = { x: 4, y: 2 };

  it("activate: once a unit has moved, a friend in its reach is aimed at, not selected", () => {
    const { match } = northReady();
    match.activate(FLAMECASTER);
    expect(movableTiles(match.state, "n3")).toContainEqual(MOVED);
    match.activate(MOVED);
    expect(match.view().mode).toBe("attack");
    match.activate(VANGUARD);
    expect(match.view().selected).toBe("n3");
    expect(match.view().aimed).toEqual(VANGUARD);
  });

  it("activate: a unit that may aim at its own tile can aim there", () => {
    const { match } = northReady();
    match.activate(FLAMECASTER);
    match.setMode("attack");
    match.activate(FLAMECASTER);
    expect(match.view().aimed).toEqual(FLAMECASTER);
  });

  it("match: the previews are the engine's forecast, heals included", () => {
    const { match } = northReady();
    const mender = { x: 5, y: 0 };
    match.activate(mender);
    match.setMode("attack");
    const view = match.view();
    expect(view.aimed).toEqual(mender);
    expect(view.previews).toEqual(forecast(match.state, "n1", mender));
    expect(view.previews.length).toBe(10);
  });

  it("match: the limit is set when the turn starts, so a unit lost mid-turn doesn't shorten it (rule 3.15)", () => {
    const north: Placement[] = [{ type: "dark-magic-witch", x: 5, y: 3 }];
    const south: Placement[] = [
      { type: "cleric", x: 5, y: 4 },
      { type: "knight", x: 1, y: 2 },
    ];
    const { match, wind } = newMatch(north, south);
    match.endTurn();
    expect([match.state.turn, match.state.toMove]).toEqual([3, "north"]);
    const limit = turnTimeLimit(match.state);

    wind(limit - 20);
    match.activate({ x: 5, y: 3 });
    match.setMode("attack");
    match.activate({ x: 5, y: 4 });
    match.activate({ x: 5, y: 4 });
    expect(match.state.units.map(({ id }) => id)).not.toContain("s1");
    expect(turnTimeLimit(match.state)).toBeLessThan(limit - 20);
    expect(match.timeLeft()).toBe(20);
    match.tick();
    expect(match.state.toMove).toBe("north");
  });
});

describe("match: a computer opponent", () => {
  /** South, the computer, moves first, so the match starts locked; its knight s1 is on (5, 6). */
  const computerFirst = () => newMatch(KNIGHT, KNIGHT, "south", HITS, ["north"]);

  // Plan: locked is true while a side not in humans is to move.
  it("match: locked is true only while a side that is not human is to move", () => {
    expect(newMatch(KNIGHT, KNIGHT).match.locked).toBe(false);
    const { match } = computerFirst();
    expect(match.locked).toBe(true);
    match.play({ type: "pass" });
    expect(match.locked).toBe(false);
    match.endTurn();
    expect(match.locked).toBe(true);
  });

  // Plan: activate, setMode, and the buttons do nothing while locked.
  it("match: a locked match ignores tile activation, mode changes, and the buttons", () => {
    const { match } = computerFirst();
    const before = structuredClone(match.state);
    const attempts = [
      () => match.activate(SOUTH_KNIGHT),
      () => match.activate(NORTH_KNIGHT),
      () => match.setMode("attack"),
      () => match.commit(),
      () => match.special(),
      () => match.face("E"),
      () => match.endTurn(),
    ];
    for (const attempt of attempts) {
      expect(attempt).not.toThrow();
      expect(match.state).toEqual(before);
      expect(match.view().selected).toBeNull();
      expect(match.view().message).toBeNull();
    }
  });

  // Plan: play(command) is public for the computer.
  it("match: play applies a command even while locked, and logs it", () => {
    const { match } = computerFirst();
    const before = match.state;
    const command = { type: "move", unit: "s1", to: { x: 5, y: 7 } } as const;
    match.play(command);
    expect(match.state).toEqual(apply(before, command, HITS).state);
    expect(match.log.length).toBeGreaterThan(0);
  });

  // Plan: surrender() surrenders the human side when there is exactly one.
  it("match: Surrender against the computer surrenders the human side on the computer's turn", () => {
    const { match } = computerFirst();
    expect(match.state.toMove).toBe("south");
    match.surrender();
    expect(match.state.result).toEqual({ kind: "win", winner: "south", by: "surrender" });
  });

  it("match: with two humans, Surrender still surrenders the side to move", () => {
    const { match } = newMatch(KNIGHT, KNIGHT, "south");
    match.surrender();
    expect(match.state.result).toEqual({ kind: "win", winner: "north", by: "surrender" });
  });

  // Review: the computer's commands never show the player a refusal.
  it("match: play returns false for a refused command and shows no message", () => {
    const { match } = computerFirst();
    const before = match.state;
    expect(match.play({ type: "move", unit: "s1", to: { x: 0, y: 0 } })).toBe(false);
    expect(match.state).toBe(before);
    expect(match.view().message).toBeNull();
  });

  // Review: on the computer's turn the view offers no command and Escape changes nothing.
  it("match: while locked, the view offers no command and cancel does nothing", () => {
    const { match } = computerFirst();
    match.cancel();
    const view = match.view();
    expect([view.canMove, view.canAttack, view.canSpecial, view.canFace]).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });
});

describe("match: the seat the board is drawn from", () => {
  // Own-side-down plan, test 11. Decision: "`Match` gets one getter, `seat`, which is the one
  // human's side when one side is human".
  it("match: the seat is the one human's side, whatever side is to move", () => {
    const { match } = newMatch(KNIGHT, KNIGHT, "north", HITS, ["south"]);
    expect(match.state.toMove).toBe("north");
    expect(match.seat).toBe("south");
    expect(match.play({ type: "pass" })).toBe(true);
    expect(match.state.toMove).toBe("south");
    expect(match.seat).toBe("south");
  });

  // Own-side-down plan, test 12. Decision: the seat is "the side to move when both are" human.
  // That `surrender` uses the seat is checked by the two Surrender tests above, left as they were.
  it("match: at one screen the seat is the side to move", () => {
    const { match } = newMatch(KNIGHT, KNIGHT, "north");
    expect(match.seat).toBe("north");
    match.endTurn();
    expect(match.seat).toBe("south");
  });

  // Review: the engine passes the turn before it draws the game (rules 8.4 and 8.5), so a seat that
  // followed the side to move turned the board as the game ended, and nothing said so.
  it("match: at one screen a draw as the turn passes leaves the seat where it was", () => {
    const { match } = newMatch(KNIGHT, KNIGHT, "north");
    for (let turn = 0; turn < 6; turn++) match.endTurn();
    expect(match.state.result).toEqual({ kind: "draw", by: "passes" });
    expect(match.state.toMove).toBe("north");
    expect(match.seat).toBe("south");
  });
});

describe("match: settings", () => {
  const F6 = BETWEEN;
  const E5 = { x: 4, y: 4 };

  // Settings plan, test 32: with the timer off, the game never times out (WCAG 2.2.1).
  it("match: with no time limit the clock never runs out", () => {
    const clock = { ms: 1_000_000 };
    const match = new Match({
      north: KNIGHT,
      south: KNIGHT,
      first: "north",
      turnTime: "off",
      now: () => clock.ms,
    });
    expect(match.timed).toBe(false);
    const before = match.state;
    clock.ms += 10_000 * 1000;
    match.tick();
    expect(match.state).toBe(before);
    expect(match.log).toEqual([]);
  });

  it("match: Long turns at this screen are three times the rules' limit", () => {
    const match = new Match({ north: KNIGHT, south: KNIGHT, first: "north", turnTime: "long" });
    expect(match.timed).toBe(true);
    expect(match.timeLeft()).toBe(900);
  });

  it("match: a remote match is always timed", () => {
    const match = new Match({
      north: KNIGHT,
      south: KNIGHT,
      first: "north",
      humans: ["north"],
      send: () => undefined,
      turnTime: "off",
    });
    expect(match.timed).toBe(true);
  });

  it("activate: with confirm, a move is aimed first and made by choosing the tile again", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    match.activate(NORTH_KNIGHT);
    const before = match.state;
    match.activate(F6, true);
    expect(match.state).toBe(before);
    expect(match.view()).toMatchObject({ aimed: F6, mode: "move", area: [], previews: [] });
    match.activate(F6, true);
    expect(match.state).toEqual(apply(before, { type: "move", unit: "n1", to: F6 }).state);
  });

  it("activate: with confirm, another movable tile moves the aim", () => {
    const { match } = confirming();
    const before = match.state;
    match.activate(E5, true);
    expect(match.state).toBe(before);
    expect(match.view().aimed).toEqual(E5);
  });

  it("activate: without confirm, a move is made at once", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    match.activate(NORTH_KNIGHT);
    const before = match.state;
    match.activate(F6);
    expect(match.state).toEqual(apply(before, { type: "move", unit: "n1", to: F6 }).state);
  });

  it("match: commit moves to the confirmed tile, and attacks the aimed one", () => {
    const { match } = confirming();
    const before = match.state;
    match.commit();
    expect(match.state).toEqual(apply(before, { type: "move", unit: "n1", to: F6 }).state);
    // Nothing aimed, nothing to commit.
    const after = match.state;
    match.commit();
    expect(match.state).toBe(after);
  });

  it("cancel: Escape clears a move being confirmed, then the selection", () => {
    const { match } = confirming();
    match.cancel();
    expect(match.view()).toMatchObject({ aimed: null, selected: "n1", mode: "move" });
    match.cancel();
    expect(match.view().selected).toBeNull();
  });
});

describe("match: a lesson's hooks", () => {
  // Tutorial plan: `Match` gains a `state` option to start from a given position.
  it("match: a match can start from a given state", () => {
    const state = createGame({ north: KNIGHT, south: KNIGHT, first: "south" });
    const match = new Match({ state });
    expect(match.state).toBe(state);
    expect(match.log).toEqual([]);
  });

  // Tutorial plan: `allow(before, command, outcome)`, consulted for commands from the screen;
  // false leaves the game as it was.
  it("match: allow is asked about each command from the screen, and false leaves the game as it was", () => {
    const state = createGame({ north: KNIGHT, south: KNIGHT, first: "north" });
    const asked: Parameters<Allow>[] = [];
    const match = new Match({
      state,
      roll: HITS,
      allow: (...args) => {
        asked.push(args);
        return false;
      },
    });
    match.activate(NORTH_KNIGHT);
    match.activate(BETWEEN);
    expect(match.state).toBe(state);
    expect(match.log).toEqual([]);
    expect(match.view().message).toBeNull();
    const command: Command = { type: "move", unit: "n1", to: BETWEEN };
    expect(asked).toEqual([[state, command, apply(state, command, HITS)]]);
  });

  // Review: choosing a unit the rules refuse went straight to the message, so a lesson showed
  // "Can't command that unit (rule 3.2)." in place of its hint.
  it("match: choosing a unit the rules won't let the player command is put to allow, with no rule number shown", () => {
    const state = createGame({
      north: [...KNIGHT, { type: "cleric", x: 5, y: 0 }],
      south: KNIGHT,
      first: "north",
    });
    const refused: Command[] = [];
    const match = new Match({
      state,
      roll: HITS,
      allow: (_before, command, outcome) => {
        if (outcome instanceof RuleError) refused.push(command);
        return !(outcome instanceof RuleError);
      },
    });
    const cleric = state.units.find(({ type }) => type === "cleric")?.id;
    match.activate(NORTH_KNIGHT);
    match.activate(BETWEEN);
    match.activate({ x: 5, y: 0 });
    expect(refused).toEqual([{ type: "face", unit: cleric, direction: "N" }]);
    expect(match.view().message).toBeNull();
    expect(match.view().selected).not.toBe(cleric);
  });

  it("match: allow is never asked about play or the clock", () => {
    const { clock } = newMatch(KNIGHT, KNIGHT);
    const state = createGame({ north: KNIGHT, south: KNIGHT, first: "north" });
    const match = new Match({ state, now: () => clock.ms, allow: () => false });
    expect(match.play({ type: "pass" })).toBe(true);
    expect(match.state.toMove).toBe("south");
    const passed = match.state;
    clock.ms += turnTimeLimit(passed) * 1000;
    match.tick();
    expect(match.state).not.toBe(passed);
  });

  it("match: a match with allow is coached", () => {
    const state = createGame({ north: KNIGHT, south: KNIGHT, first: "north" });
    expect(new Match({ state, allow: () => true }).coached).toBe(true);
    expect(new Match({ state }).coached).toBe(false);
  });

  it("match: a coached match has no surrender", () => {
    const state = createGame({ north: KNIGHT, south: KNIGHT, first: "north" });
    const match = new Match({ state, humans: ["north"], allow: () => true });
    match.surrender();
    expect(match.state).toBe(state);
  });
});

describe("match: animation", () => {
  // Animation plan: "`get last(): Happened | null`, set in `take`".
  it("match: the last command is kept with its events and the states around it", () => {
    const { match } = newMatch(KNIGHT, KNIGHT);
    expect(match.last).toBeNull();
    const before = match.state;
    expect(match.play({ type: "move", unit: "n1", to: BETWEEN })).toBe(true);
    const moved = match.last;
    expect(moved?.number).toBe(1);
    expect(moved?.before).toBe(before);
    expect(moved?.after).toBe(match.state);
    expect(moved?.events[0]?.type).toBe("move");
    expect(match.play({ type: "move", unit: "n1", to: NORTH_KNIGHT })).toBe(false);
    expect(match.last).toBe(moved);
    expect(match.play({ type: "attack", unit: "n1", target: SOUTH_KNIGHT })).toBe(true);
    expect(match.last?.number).toBe(2);

    const record: Played[] = [
      { by: "north", command: { type: "move", unit: "n1", to: BETWEEN }, rolls: [] },
      { by: "north", command: { type: "pass" }, rolls: [] },
      { by: "south", command: { type: "pass" }, rolls: [] },
    ];
    const setup = { north: KNIGHT, south: KNIGHT, first: "north" } as const;
    const rebuilt = Match.replay(setup, record, {
      humans: ["north"],
      send: () => {},
      timeLeftMs: 60_000,
    });
    expect(rebuilt.last?.number).toBe(3);
  });
});

describe("match: the game summary", () => {
  // Game-summary plan, test 15: "the North Knight is selected with `activate`, `setMode("attack")`,
  // and (5,5) activated twice (aim, then commit): `match.summary.north` has `attacks` 1,
  // `damageDealt` 17, `expectedDamage` 340; South `damageTaken` 17, `expectedBlocks` 80."
  it("match: the summary adds up each command as it is applied", () => {
    const [north, south] = [NORTH_KNIGHT, BETWEEN];
    const { match } = matchAt(arena([["knight", 5, 4]], [["knight", 5, 5]]), HITS);
    match.activate(north);
    match.setMode("attack");
    match.activate(south);
    match.activate(south);
    expect(unitOf(match.state, "s1").hp).toBe(33);
    expect(match.summary?.north).toMatchObject({
      attacks: 1,
      damageDealt: 17,
      expectedDamage: 340,
    });
    expect(match.summary?.south).toMatchObject({ damageTaken: 17, expectedBlocks: 80 });

    // South strikes back, and its blow is added to the same summary.
    match.endTurn();
    match.activate(south);
    match.setMode("attack");
    match.activate(north);
    match.activate(north);
    for (const side of ["north", "south"] as const) {
      expect(match.summary?.[side], side).toMatchObject({
        attacks: 1,
        damageDealt: 17,
        damageTaken: 17,
      });
    }
  });

  // Game-summary plan, test 16: "`newMatch(...)`'s `summary` is null."
  it("match: there is no summary before the first command", () => {
    expect(newMatch(KNIGHT, KNIGHT).match.summary).toBeNull();
  });
});

describe("match: the record", () => {
  const STEP: Played = {
    by: "north",
    command: { type: "move", unit: "n1", to: BETWEEN },
    rolls: [],
  };

  // Replays plan, test 8: "Vanguard against Vanguard with a roll that returns 40 then 99: a move
  // (`by: "north"`, no draws), an attack that draws once (`rolls: [40]`), a pass, then the clock's
  // timeout through `tick` (`by: "clock"`), then a surrender at the screen (`by` the seat);
  // `record` lists exactly these five entries." In that order the timeout would end the game, since
  // a side that runs out of time with no command surrenders (rule 3.17), so here the clock ends
  // North's turn and the pass is South's: the same five entries, with the timeout third. North's
  // Vanguard sits out the turn after its attack, so North's next turn ends as it starts, and the
  // seat that surrenders is South's.
  it("match: each applied command is recorded with who gave it and the draws it used", () => {
    const draws = [40, 99];
    const { match, wind } = newMatch(KNIGHT, KNIGHT, "north", () => draws.shift() ?? 0);
    expect(match.setup).toEqual({ north: KNIGHT, south: KNIGHT, first: "north" });
    expect(match.record).toEqual([]);

    match.activate(NORTH_KNIGHT);
    match.activate(BETWEEN);
    match.setMode("attack");
    match.activate(SOUTH_KNIGHT);
    match.activate(SOUTH_KNIGHT);
    wind(300);
    match.tick();
    expect(match.state.toMove).toBe("south");
    match.endTurn();
    expect(match.seat).toBe("south");
    match.surrender();
    expect(match.state.result).toEqual({ kind: "win", winner: "north", by: "surrender" });

    expect(match.record).toEqual<Played[]>([
      STEP,
      { by: "north", command: { type: "attack", unit: "n1", target: SOUTH_KNIGHT }, rolls: [40] },
      { by: "clock", command: { type: "timeout" }, rolls: [] },
      { by: "south", command: { type: "pass" }, rolls: [] },
      { by: "south", command: { type: "surrender", side: "south" }, rolls: [] },
    ]);
    // The attack drew once, so the roll's second draw is still to come.
    expect(draws).toEqual([99]);

    // "`get record(): Played[]` (a copy)": changing what it gave changes nothing in the match.
    match.record.pop();
    expect(match.record).toHaveLength(5);
  });

  // Replays plan, test 9: "a move to a tile the rules refuse leaves `record` as it was and the
  // message set." The screen offers no tile the rules refuse, so the refused move is the
  // computer's, through `play`, and the refusal with a message is a Vanguard's special attack.
  it("match: a refused command adds nothing to the record", () => {
    const { match } = stepped();
    expect(match.record).toEqual([STEP]);

    expect(match.play({ type: "move", unit: "n1", to: { x: 5, y: 9 } })).toBe(false);
    expect(match.record).toEqual([STEP]);

    match.special();
    expect(match.view().message).toMatch(/rule \d+\.\d+/);
    expect(match.record).toEqual([STEP]);
  });

  // Replays plan, test 10: "`Match.replay(setup, entries, …)` then one `receive`: `record` equals
  // the entries in order, rolls included." The server's draws are not whole numbers.
  it("match: a remote match records the entries the server sent", () => {
    const setup = { north: KNIGHT, south: KNIGHT, first: "north" } as const;
    const entries: Played[] = [
      STEP,
      {
        by: "north",
        command: { type: "attack", unit: "n1", target: SOUTH_KNIGHT },
        rolls: [40.625],
      },
    ];
    const match = Match.replay(setup, entries, {
      humans: ["south"],
      send: () => undefined,
      timeLeftMs: 60_000,
    });
    expect(match.setup).toEqual(setup);
    expect(match.record).toEqual(entries);

    const pass: Played = { by: "north", command: { type: "pass" }, rolls: [] };
    match.receive(pass, 60_000);
    expect(match.record).toEqual([...entries, pass]);
  });

  // Replays plan, test 11: "a game played to its end with `chooseCommand` at `easy` for both sides
  // and a seeded roll (the tests' existing draw generator): `replay(match.setup, match.record)`
  // equals `match.state`."
  it("match: a match's record replays to its state", () => {
    const match = easyGame(1);
    expect(match.state.result).not.toBeNull();
    expect(match.record.length).toBeGreaterThan(50);
    expect(match.record.some((entry) => entry.rolls.length > 0)).toBe(true);
    expect(replay(setupOf(match), match.record)).toEqual(match.state);
  });
});
