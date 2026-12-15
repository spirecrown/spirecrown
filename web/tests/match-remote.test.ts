// The remote mode of Match, from the online plan's interface (web/src/match.ts, additions):
//   new Match({ north, south, first, now?, humans?, send?: (command: PlayerCommand, at: number) => void })
//   receive(entry: Played, timeLeftMs: number): GameState
//   static replay(setup, record, { humans, send, timeLeftMs }): Match
//   get waiting(): boolean, true while a command was sent and its answer has not come back
// A match given `send` is in remote mode. Where the plan leaves a detail open, the tests fix
// this much:
//   - "The board is locked until the answer" means `locked` is true while `waiting` is.
//   - A match made by `Match.replay` reads the time from `Date.now`, as the constructor does when
//     it is given no `now`, so the tests set the system time.
import { apply, createGame } from "@spirecrown/engine";
import type { Command, GameState, Side } from "@spirecrown/engine";
import { replay } from "@spirecrown/protocol";
import type { Played, PlayerCommand, Setup } from "@spirecrown/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lcg } from "../../protocol/tests/helpers";
import { Match } from "../src/match";
import { KNIGHT, newMatch, START } from "./helpers";

const SETUP: Setup = { north: KNIGHT, south: KNIGHT, first: "north" };
const NORTH_KNIGHT = { x: 5, y: 4 };
const SOUTH_KNIGHT = { x: 5, y: 6 };
const BETWEEN = { x: 5, y: 5 };

// Commands a player may send, which are the engine's commands too.
const STEP = { type: "move", unit: "n1", to: BETWEEN } as const satisfies PlayerCommand;
const STRIKE = {
  type: "attack",
  unit: "n1",
  target: SOUTH_KNIGHT,
} as const satisfies PlayerCommand;
const PASS = { type: "pass" } as const satisfies PlayerCommand;

/** A match in remote mode at the screen of `humans`, and what it has sent. */
function remote(humans: Side[] = ["north"], first: Side = "north") {
  const sent: [PlayerCommand, number][] = [];
  const match = new Match({
    north: KNIGHT,
    south: KNIGHT,
    first,
    humans,
    send: (command, at) => void sent.push([command, at]),
  });
  return { match, sent };
}

function offered(match: Match): boolean[] {
  const view = match.view();
  return [view.canMove, view.canAttack, view.canSpecial, view.canFace];
}

/**
 * A short game played locally, at one screen, and recorded as the server records one: each
 * command with who gave it and the draws it used. North steps up, strikes, and passes; South
 * strikes back and runs out of time; North passes; South surrenders. `steps` holds the state and
 * the log after each entry.
 */
function recordedGame() {
  const draw = lcg(7);
  const drawn: number[] = [];
  const { match, wind } = newMatch(KNIGHT, KNIGHT, "north", () => {
    const roll = draw() * 100;
    drawn.push(roll);
    return roll;
  });
  const record: Played[] = [];
  const steps: { state: GameState; log: string[] }[] = [];
  const note = (by: Played["by"], command: Command) => {
    record.push({ by, command, rolls: drawn.splice(0) });
    steps.push({ state: match.state, log: match.log });
  };
  const play = (command: Command) => {
    const by = command.type === "surrender" ? command.side : match.state.toMove;
    if (!match.play(command)) throw new Error(`the rules refused the ${command.type}`);
    note(by, command);
  };
  const runOut = () => {
    const before = match.state;
    wind(300);
    match.tick();
    if (match.state === before) throw new Error("the turn did not time out");
    note("clock", { type: "timeout" });
  };

  play(STEP);
  play(STRIKE);
  play(PASS);
  play({ type: "attack", unit: "s1", target: BETWEEN });
  runOut();
  play(PASS);
  play({ type: "surrender", side: "south" });
  return { record, steps, local: match };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("match: remote mode, a command of the player's", () => {
  // Tests (row 2), match: "An accepted command is sent with the record's length, not applied,
  // and the board is locked until `receive`." Decision: "clients never apply a command until
  // the server's answer arrives".
  it("match: an accepted command is sent with the record's length, not applied, and the board is locked until receive", () => {
    const { match, sent } = remote();
    const before = structuredClone(match.state);
    expect(match.waiting).toBe(false);
    expect(match.locked).toBe(false);

    match.activate(NORTH_KNIGHT);
    match.activate(BETWEEN);
    expect(sent).toEqual([[STEP, 0]]);
    expect(match.state).toEqual(before);
    expect(match.log).toEqual([]);
    expect(match.waiting).toBe(true);
    expect(match.locked).toBe(true);

    // Locked: the screen offers nothing and sends nothing more.
    expect(offered(match)).toEqual([false, false, false, false]);
    match.activate(NORTH_KNIGHT);
    match.activate({ x: 4, y: 4 });
    match.endTurn();
    expect(sent).toHaveLength(1);
    expect(match.state).toEqual(before);

    const stepped = apply(before, STEP).state;
    expect(match.receive({ by: "north", command: STEP, rolls: [] }, 290_000)).toEqual(stepped);
    expect(match.state).toEqual(stepped);
    expect(match.log.length).toBeGreaterThan(0);
    expect(match.waiting).toBe(false);
    expect(match.locked).toBe(false);
  });

  // Decision, dice: "Clients never draw." Remote mode: the command is checked with the engine
  // first, and "an accepted command goes to `send` with the record's length".
  it("match: an attack that will need a draw is checked, sent, and applied with the server's draw", () => {
    const { match, sent } = remote();
    match.activate(NORTH_KNIGHT);
    match.activate(BETWEEN);
    const stepped = match.receive({ by: "north", command: STEP, rolls: [] }, 290_000);

    match.activate(BETWEEN);
    match.setMode("attack");
    match.activate(SOUTH_KNIGHT);
    match.commit();
    expect(sent).toEqual([
      [STEP, 0],
      [STRIKE, 1],
    ]);
    expect(match.state).toEqual(stepped);
    expect(match.waiting).toBe(true);

    const struck = apply(stepped, STRIKE, () => 99).state;
    expect(match.receive({ by: "north", command: STRIKE, rolls: [99] }, 280_000)).toEqual(struck);
    expect(match.waiting).toBe(false);
    match.endTurn();
    expect(sent.at(-1)).toEqual([PASS, 2]);
  });

  // Tests (row 2), match: "A refused command shows its rule and sends nothing."
  it("match: a command the rules refuse shows its rule at once and sends nothing", () => {
    const { match, sent } = remote();
    match.activate(NORTH_KNIGHT);
    const before = structuredClone(match.state);
    // A knight has no special attack.
    match.special();
    expect(match.view().message).toMatch(/rule \d+\.\d+/);
    expect(sent).toEqual([]);
    expect(match.waiting).toBe(false);
    expect(match.locked).toBe(false);
    expect(match.state).toEqual(before);
  });

  // Interface: "send?: (command: PlayerCommand, at: number) => void", and the protocol's
  // PlayerCommand: "`surrender` names no side". Decision: "To leave on purpose, a player
  // surrenders (rule 8.7)", on either turn.
  it("match: surrender is sent with no side, on the opponent's turn too, and applied when it comes back", () => {
    const { match, sent } = remote(["south"]);
    expect(match.state.toMove).toBe("north");
    match.surrender();
    expect(sent).toEqual([[{ type: "surrender" }, 0]]);
    expect(match.state.result).toBeNull();

    match.receive({ by: "south", command: { type: "surrender", side: "south" }, rolls: [] }, 0);
    expect(match.state.result).toEqual({ kind: "win", winner: "north", by: "surrender" });
    expect(match.ending).toBe("North wins: South surrendered.");
  });
});

describe("match: remote mode, the opponent and the clock", () => {
  // Decision, Accessibility: "During the opponent's turn input is locked as in the opponent row".
  it("match: the screen is locked on the opponent's turn, and their commands arrive through receive", () => {
    const { match, sent } = remote(["south"]);
    expect(match.locked).toBe(true);
    expect(match.waiting).toBe(false);
    match.activate(SOUTH_KNIGHT);
    match.endTurn();
    expect(sent).toEqual([]);

    match.receive({ by: "north", command: STEP, rolls: [] }, 290_000);
    expect(match.locked).toBe(true);
    match.receive({ by: "north", command: PASS, rolls: [] }, 300_000);
    expect(match.state.toMove).toBe("south");
    expect(match.locked).toBe(false);

    match.endTurn();
    expect(sent).toEqual([[PASS, 2]]);
  });

  // Tests (row 2), match: "`receive` with recorded draws gives the same state and log as the
  // same game played locally." Remote mode: "the log reads the same in both". When it fails: the
  // log says "North ran out of time (rule 3.17)." as in local play.
  it.each<Side>(["north", "south"])(
    "match: receive with the recorded draws gives %s's screen the same state and log as the game played locally",
    (side) => {
      const { record, steps, local } = recordedGame();
      expect(record.filter((entry) => entry.rolls.length > 0).length).toBeGreaterThanOrEqual(2);

      const { match, sent } = remote([side]);
      record.forEach((entry, index) => {
        const returned = match.receive(entry, 60_000);
        expect(returned, `entry ${index}`).toEqual(steps[index]?.state);
        expect(match.state, `entry ${index}`).toEqual(steps[index]?.state);
        expect(match.log, `entry ${index}`).toEqual(steps[index]?.log);
      });
      expect(match.log).toContain("South ran out of time (rule 3.17).");
      expect(match.ending).toBe(local.ending);
      expect(match.state.result).toEqual({ kind: "win", winner: "north", by: "surrender" });
      expect(sent).toEqual([]);
    },
  );

  // Tests (row 2), match: "`tick` never sends `timeout`, and `timeLeft` follows `timeLeftMs`."
  // Decision, turn timer: "Clients count down from the server's `timeLeftMs`, measured on
  // receipt, never from their own clocks."
  it.each<Side>(["north", "south"])(
    "match: at %s's screen tick never sends or applies a timeout, and timeLeft counts down from the last timeLeftMs",
    (side) => {
      const send = vi.fn();
      const match = Match.replay(SETUP, [], { humans: [side], send, timeLeftMs: 42_000 });
      const before = match.state;
      expect(match.timeLeft()).toBe(42);
      vi.setSystemTime(START + 1_500);
      expect(match.timeLeft()).toBe(41);

      vi.setSystemTime(START + 400_000);
      expect(match.timeLeft()).toBe(0);
      match.tick();
      expect(send).not.toHaveBeenCalled();
      expect(match.state).toEqual(before);
      expect(match.state.result).toBeNull();
      expect(match.log).toEqual([]);

      // The server's answer sets the countdown, from the moment it arrives.
      match.receive({ by: "north", command: STEP, rolls: [] }, 17_000);
      expect(match.timeLeft()).toBe(17);
      vi.setSystemTime(START + 405_000);
      expect(match.timeLeft()).toBe(12);
      match.tick();
      expect(send).not.toHaveBeenCalled();
      expect(match.state.result).toBeNull();
    },
  );
});

describe("match: remote mode, a game rebuilt from its record", () => {
  // Tests (row 2), match: "`Match.replay` rebuilds the state and the log." Decision: "On
  // (re)connection the server sends the whole record, and the client rebuilds the game and its
  // log from it."
  it("match: Match.replay of a finished game's record rebuilds its state, its log, and its ending", () => {
    const { record, local } = recordedGame();
    const send = vi.fn();
    const rebuilt = Match.replay(SETUP, record, { humans: ["south"], send, timeLeftMs: 0 });
    expect(rebuilt.state).toEqual(local.state);
    expect(rebuilt.state).toEqual(replay(SETUP, record));
    expect(rebuilt.log).toEqual(local.log);
    expect(rebuilt.ending).toBe(local.ending);
    expect(rebuilt.timeLeft()).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("match: Match.replay of a game in play rebuilds it, and the next command carries the record's length", () => {
    const { record, steps } = recordedGame();
    const send = vi.fn();
    // North's step, strike, and pass, and South's strike back: South is to move.
    const played = record.slice(0, 4);
    const rebuilt = Match.replay(SETUP, played, { humans: ["south"], send, timeLeftMs: 120_000 });
    expect(rebuilt.state).toEqual(steps[3]?.state);
    expect(rebuilt.log).toEqual(steps[3]?.log);
    expect(rebuilt.timeLeft()).toBe(120);
    expect(rebuilt.waiting).toBe(false);
    expect(rebuilt.locked).toBe(false);

    rebuilt.endTurn();
    expect(send.mock.calls).toEqual([[PASS, 4]]);
    expect(rebuilt.waiting).toBe(true);
  });

  it("match: Match.replay of an empty record is the game as it begins", () => {
    const rebuilt = Match.replay({ ...SETUP, first: "south" }, [], {
      humans: ["north"],
      send: vi.fn(),
      timeLeftMs: 300_000,
    });
    expect(rebuilt.state).toEqual(createGame({ ...SETUP, first: "south" }));
    expect(rebuilt.log).toEqual([]);
    expect(rebuilt.locked).toBe(true);
    expect(rebuilt.timeLeft()).toBe(300);
  });
});

// Spectate plan, web/src/match.ts: a watching match plays neither side.
describe("match: spectators", () => {
  it("match: a spectator can choose a unit to see it, and nothing else", () => {
    const { match, sent } = remote([]);
    expect(match.watching).toBe(true);
    match.activate(NORTH_KNIGHT);
    expect(match.view().selected).toBe("n1");
    expect(match.view().commandable).toBe(false);
    match.setMode("move");
    expect(match.view().mode).toBeNull();
    match.endTurn();
    match.activate(BETWEEN);
    expect(sent).toEqual([]);
    expect(match.view().selected).toBeNull();
    match.activate(SOUTH_KNIGHT);
    expect(match.view().selected).toBe("s1");
  });

  // Review: the page tells a spectator that Escape clears, and the game in play locks the match.
  it("match: a spectator's Escape clears the chosen unit", () => {
    const { match } = remote([]);
    match.activate(NORTH_KNIGHT);
    match.cancel();
    expect(match.view().selected).toBeNull();
  });

  it("match: a spectator's unit stays chosen while the side to move plays, with no message", () => {
    const { match } = remote([]);
    match.activate(SOUTH_KNIGHT);
    match.receive({ by: "north", command: STEP, rolls: [] }, 60_000);
    expect(match.view().selected).toBe("s1");
    expect(match.view().message).toBeNull();
    expect(match.played).toBe(1);
    match.receive({ by: "north", command: PASS, rolls: [] }, 60_000);
    expect(match.view().selected).toBeNull();
  });

  it("match: a player's match is not watching", () => {
    const { match } = remote(["north"], "south");
    expect(match.watching).toBe(false);
    expect(new Match({ north: KNIGHT, south: KNIGHT, first: "north", humans: [] }).watching).toBe(
      false,
    );
    match.activate(SOUTH_KNIGHT);
    expect(match.view().selected).toBeNull();
    expect(match.played).toBe(0);
    expect(newMatch(KNIGHT, KNIGHT).match.played).toBe(0);
  });
});

describe("match: remote mode, the game summary", () => {
  /** North steps up and strikes South's knight for 17, then passes. */
  const RECORD: Played[] = [
    { by: "north", command: STEP, rolls: [] },
    { by: "north", command: STRIKE, rolls: [99] },
    { by: "north", command: PASS, rolls: [] },
  ];

  // Game-summary plan, test 17: "play three commands on one remote match, `Match.replay(setup,
  // record, …)` another from the record, and compare `summary` with `toEqual`."
  it("match: a remote match rebuilt from its record has the summary of the match that played it", () => {
    const { match } = remote();
    for (const entry of RECORD) match.receive(entry, 60_000);
    expect(match.summary?.north).toMatchObject({ attacks: 1, damageDealt: 17 });

    const rebuilt = Match.replay(SETUP, RECORD, {
      humans: ["south"],
      send: vi.fn(),
      timeLeftMs: 60_000,
    });
    expect(rebuilt.summary).toEqual(match.summary);
  });

  // Game-summary plan, test 18: "after `adopt(state)`, `summary` is null." When it fails: "no
  // partial summary can ever be shown".
  it("match: a match that takes the server's state has no summary", () => {
    const { match } = remote();
    const [step, ...rest] = RECORD;
    if (!step) throw new Error("the record is empty");
    match.receive(step, 60_000);
    expect(match.summary).not.toBeNull();

    match.adopt(replay(SETUP, RECORD.slice(0, 2)));
    expect(match.summary).toBeNull();
    // What it follows from there is not the whole game's.
    match.receive(rest[1] ?? step, 60_000);
    expect(match.summary).toBeNull();
  });
});
