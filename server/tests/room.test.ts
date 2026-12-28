import { describe, expect, it, vi } from "vitest";
import {
  abilities,
  movableTiles,
  otherSide,
  RULES_VERSION,
  SIDES,
  turnTimeLimit,
  validateTeam,
} from "@spirecrown/engine";
import type { Placement, Side } from "@spirecrown/engine";
import { commitTo, endedCount, GAME_ID, replay, rollAt, startedCount } from "@spirecrown/protocol";
import type {
  ClientMessage,
  Phrase,
  PlayerCommand,
  RatingOutcome,
  ServerMessage,
  TurnTime,
} from "@spirecrown/protocol";
import { DUEL, duelRound, lcg, opening, TEAM } from "../../protocol/tests/helpers";
import { ARRIVAL_MS } from "../src/limits";
import { logging } from "../src/log";
import { Room } from "../src/room";
import type { Account, Reply } from "../src/room";
import type { Table } from "./helpers";
import {
  command,
  constant,
  counting,
  drawToken,
  drive,
  gameOf,
  HOUR,
  ID,
  join,
  heard,
  heardBy,
  heardByWatchers,
  one,
  ofType,
  openRoom,
  OTHER_TEAM,
  refusal,
  SECOND,
  start,
  START,
  toCaller,
  TOURNAMENT,
} from "./helpers";

const DAY = 24 * HOUR;
const NORTH: Account = { id: "a", name: "north" };
const SOUTH: Account = { id: "b", name: "south" };

/**
 * A game begun with `first` to move, North signed in and South too unless a guest, and both at the
 * board.
 */
function begun(first: Side, turnTime: TurnTime = "standard", south: Account | null = SOUTH) {
  for (const byte of [0, 255]) {
    const table = openRoom({ options: { turnTime }, random: constant(byte) });
    join(table.room, TEAM, NORTH);
    table.online.add("north");
    join(table.room, TEAM, south);
    table.online.add("south");
    if (gameOf(table.room).setup.first === first) return table;
  }
  throw new Error(`no game began with ${first} to move`);
}

/** What the browsers are owed now, with the caller in `here`, as the room records that they were. */
function notices(room: Room, here: Side | null = null) {
  return room.nudges(here).flatMap(({ browsers }) => browsers ?? []);
}

describe("seating", () => {
  it("two joins seat North then South and start the game, with the same sync for both", () => {
    const { room } = openRoom();
    const first = join(room, TEAM);
    expect(first.player.side).toBe("north");
    expect(room.record.game).toBeNull();

    const second = join(room, OTHER_TEAM);
    expect(second.player.side).toBe("south");
    expect(second.player.token).not.toBe(first.player.token);

    const game = gameOf(room);
    const north = one(heard(second.reply, "north"), "sync");
    const south = one(heard(second.reply, "south"), "sync");
    expect(north).toEqual(south);
    expect(north.setup).toEqual(game.setup);
    expect(game.setup).toMatchObject({ north: TEAM, south: OTHER_TEAM });
    expect(north).toMatchObject({ commitment: commitTo(game.seed), record: [], state: game.state });
  });

  it("3.1: the first player comes from the injected random", () => {
    const firsts = [0, 255].map(
      (byte) => gameOf(start({ random: constant(byte) }).room).setup.first,
    );
    expect(new Set(firsts).size).toBe(2);
  });

  it("a third join is refused full", () => {
    const { room } = start();
    const before = structuredClone(room.record);
    const reply = room.receive(null, { type: "join", team: TEAM, token: drawToken() });
    expect(refusal(reply)).toMatchObject({ reason: "full" });
    expect(room.record).toEqual(before);
  });

  it("a team that breaks a rule is refused team, with validateTeam's rules", () => {
    const { room } = openRoom();
    const scouts = [
      { type: "scout", x: 1, y: 0 },
      { type: "scout", x: 2, y: 0 },
      { type: "knight", x: 3, y: 0 },
    ] as const;
    const rules = validateTeam([...scouts]);
    expect(rules).not.toEqual([]);
    const reply = room.receive(null, { type: "join", team: [...scouts], token: drawToken() });
    expect(refusal(reply)).toEqual({ type: "refused", reason: "team", rules });
    expect(room.record.seats).toEqual({});
  });

  it("connect with a seat's token reseats it and sends the whole record", () => {
    const { room, players, online } = start();
    const { side, token } = players.north;
    const first = gameOf(room).state.toMove;
    command(room, first, opening(first));
    online.delete(side);
    room.disconnect(side);

    const reply = room.connect(token);
    expect(reply.seat).toBe(side);
    expect(one(toCaller(reply), "room")).toMatchObject({ you: side });
    expect(one(toCaller(reply), "room").seats[side].connected).toBe(true);
    expect(one(toCaller(reply), "sync")).toMatchObject({
      record: gameOf(room).record,
      state: gameOf(room).state,
    });
    expect(one(heard(reply, otherSide(side)), "room").seats[side].connected).toBe(true);
  });

  it("a seated socket's hello with no token leaves the seat, and the other seat hears it", () => {
    const { room, online } = start();
    online.delete("north");
    const reply = room.receive("north", { type: "hello", token: null });
    expect(reply.seat).toBeNull();
    expect(one(heard(reply, "south"), "room").seats.north.connected).toBe(false);
  });

  it("3.17: connect after the deadline and the grace meets the timeout first", () => {
    const { room, clock, players } = start();
    const first = gameOf(room).state.toMove;
    clock.now = room.nextWake() + 1;
    const reply = room.connect(players[first].token);
    const timeout = { by: "clock", command: { type: "timeout" }, rolls: [] };
    expect(one(heard(reply, otherSide(first)), "played").entry).toEqual(timeout);
    expect(one(toCaller(reply), "sync").record).toEqual([timeout]);
  });

  // Review: the timeout reached the caller before its sync, and the page, a game behind, took the
  // two for different rules. The sync has the timeout in it.
  it("3.17: that timeout goes to the other seat only, and to the caller in the sync", () => {
    const { room, clock, players } = start();
    const first = gameOf(room).state.toMove;
    clock.now = room.nextWake() + 1;
    const reply = room.connect(players[first].token);
    expect(ofType(heard(reply, first), "played")).toEqual([]);
    expect(one(heard(reply, otherSide(first)), "played").entry.by).toBe("clock");
  });

  it("connect to a finished game sends the seed after the record", () => {
    const { room, players } = start();
    command(room, gameOf(room).state.toMove, { type: "surrender" });
    const messages = toCaller(room.connect(players.south.token));
    expect(messages.map((message) => message.type)).toEqual(["room", "sync", "reveal"]);
    expect(one(messages, "reveal")).toEqual({ type: "reveal", seed: gameOf(room).seed });
  });

  it.each([null, "not-a-token"])(
    "connect with the token %j leaves the caller unseated",
    (token) => {
      const { room } = start();
      const reply = room.connect(token);
      expect(reply.seat).toBeNull();
      expect(one(toCaller(reply), "room")).toMatchObject({ you: null });
      expect(ofType(toCaller(reply), "sync")).toEqual([]);
    },
  );
});

describe("commands", () => {
  it("3.1: a legal command is recorded with its draws, and both seats get played with the same state", () => {
    const { room } = start({ teams: [DUEL, DUEL] });
    const { seed, setup } = gameOf(room);
    const [step, strike] = duelRound(setup.first);
    if (!step || !strike) throw new Error("no duel round");
    command(room, setup.first, step);
    const reply = command(room, setup.first, strike);

    const game = gameOf(room);
    const entry = game.record[1];
    if (!entry) throw new Error("the attack was not recorded");
    expect(entry.rolls.length).toBeGreaterThan(0);
    expect(entry).toEqual({
      by: setup.first,
      command: strike,
      rolls: entry.rolls.map((_v, index) => rollAt(seed, index)),
    });
    for (const side of SIDES) {
      expect(one(heard(reply, side), "played")).toMatchObject({ entry, state: game.state });
    }
  });

  it.each(["move", "pass"] as const)(
    "a %s from the side not to move is refused not-your-turn and changes nothing",
    (kind) => {
      const { room } = start();
      const waiting = otherSide(gameOf(room).state.toMove);
      const before = structuredClone(room.record);
      const reply = command(room, waiting, kind === "pass" ? { type: "pass" } : opening(waiting));
      expect(refusal(reply)).toMatchObject({ reason: "not-your-turn" });
      expect(room.record).toEqual(before);
    },
  );

  it("a command with a stale `at` is refused stale and changes nothing", () => {
    const { room } = start();
    const first = gameOf(room).state.toMove;
    command(room, first, opening(first));
    const before = structuredClone(room.record);
    const reply = command(room, first, { type: "pass" }, 0);
    expect(refusal(reply)).toMatchObject({ reason: "stale" });
    expect(room.record).toEqual(before);
  });

  // The second unit in one turn breaks rule 3.2.
  it("a command the engine refuses comes back with its rule and changes nothing", () => {
    const { room } = start();
    const first = gameOf(room).state.toMove;
    command(room, first, opening(first));
    const before = structuredClone(room.record);
    const unit = `${first === "north" ? "n" : "s"}8`;
    const reply = command(room, first, { type: "face", unit, direction: "E" });
    expect(refusal(reply)).toEqual({ type: "refused", reason: "rule", rules: ["3.2"] });
    expect(room.record).toEqual(before);
  });

  // Review: the engine threw an ordinary Error on a tile past 32 bits, and the room threw it on,
  // so the socket's handler ended with no answer. The protocol now refuses such a tile, but
  // anything the engine throws on is answered as malformed, and logged.
  it("a command or a join the engine throws on is refused malformed, logged, and changes nothing", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { room } = start();
    const first = gameOf(room).state.toMove;
    const good = opening(first) as Extract<PlayerCommand, { type: "move" }>;
    const before = structuredClone(room.record);
    const far = command(room, first, { ...good, to: { x: good.to.x + 2 ** 32, y: good.to.y } });
    expect(refusal(far)).toEqual({ type: "refused", reason: "malformed" });
    expect(room.record).toEqual(before);

    const { room: waiting } = openRoom();
    const team = TEAM.map((unit, index) => (index === 0 ? { ...unit, x: unit.x + 2 ** 32 } : unit));
    const joined = waiting.receive(null, { type: "join", team, token: drawToken() });
    expect(refusal(joined)).toEqual({ type: "refused", reason: "malformed" });
    expect(joined.seat).toBeNull();
    expect(waiting.record.seats).toEqual({});
    expect(logged).toHaveBeenCalledTimes(2);
    // The engine's own words for a tile that isn't a 32-bit integer.
    const engine = expect.stringContaining("expected i32");
    for (const [line] of logged.mock.calls) {
      expect(line).toMatchObject({ event: "server-error", where: "room", message: engine });
    }
    logged.mockRestore();
  });

  it("logging logs what it throws as a server error and throws it again", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const thrown = new RangeError("deep");
    await expect(
      logging("room", async () => {
        throw thrown;
      }),
    ).rejects.toBe(thrown);
    expect(logged).toHaveBeenCalledExactlyOnceWith({
      event: "server-error",
      where: "room",
      message: "RangeError: deep",
      stack: expect.stringContaining("RangeError: deep"),
    });
    await expect(logging("room", async () => "ran")).resolves.toBe("ran");
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it("8.7: a surrender on the opponent's turn surrenders the sender", () => {
    const { room } = start();
    const first = gameOf(room).state.toMove;
    const sender = otherSide(first);
    const reply = command(room, sender, { type: "surrender" });
    expect(refusal(reply)).toBeUndefined();

    const game = gameOf(room);
    expect(game.state.result).toEqual({ kind: "win", winner: first, by: "surrender" });
    expect(game.record).toEqual([
      { by: sender, command: { type: "surrender", side: sender }, rolls: [] },
    ]);
  });

  it("replaying the record with rollAt reaches the room's state, and no message before the result carries the seed", () => {
    const { room, joins } = start({ teams: [DUEL, DUEL] });
    const replies = drive(room, 150, lcg(7));
    const last = gameOf(room);
    if (!last.state.result) replies.push(command(room, last.state.toMove, { type: "surrender" }));

    const { seed, setup, record, state } = gameOf(room);
    let drawn = 0;
    const redrawn = record.map((entry) => ({
      ...entry,
      rolls: entry.rolls.map(() => rollAt(seed, drawn++)),
    }));
    expect(drawn).toBeGreaterThan(0);
    expect(replay(setup, redrawn)).toEqual(state);

    const final = replies.at(-1);
    if (!final) throw new Error("no replies");
    const before = [...joins, ...replies.slice(0, -1)].flatMap((reply) => reply.out);
    expect(JSON.stringify(before)).not.toContain(seed);
    expect(
      JSON.stringify(final.out.filter((each) => each.message.type !== "reveal")),
    ).not.toContain(seed);
    for (const side of SIDES)
      expect(one(heard(final, side), "reveal")).toEqual({ type: "reveal", seed });
  });
});

describe("the turn timer", () => {
  // The game's first turn has 300 seconds (rule 3.16), and the grace is 1 second.
  it("3.17: wake past the deadline plus grace times out a side that gave no command, and it surrenders", () => {
    const { room, clock } = start();
    const { deadline, state } = gameOf(room);
    const due = room.nextWake();
    expect(due).toBe(deadline + SECOND);

    clock.now = due - 1;
    expect(room.wake()).toEqual({ out: [], expired: false });
    expect(gameOf(room).record).toEqual([]);

    clock.now = due + 1;
    const { out, expired } = room.wake();
    expect(expired).toBe(false);
    const timeout = { by: "clock", command: { type: "timeout" }, rolls: [] };
    expect(one(heardBy(out, "north"), "played").entry).toEqual(timeout);
    expect(one(heardBy(out, "south"), "played").entry).toEqual(timeout);
    expect(gameOf(room).state.result).toEqual({
      kind: "win",
      winner: otherSide(state.toMove),
      by: "surrender",
    });
  });

  it("3.17: wake past the deadline plus grace passes the turn of a side that gave a command", () => {
    const { room, clock } = start();
    const first = gameOf(room).state.toMove;
    command(room, first, opening(first));
    clock.now = room.nextWake() + 1;
    room.wake();

    const { state, deadline, record } = gameOf(room);
    expect(record.at(-1)).toEqual({ by: "clock", command: { type: "timeout" }, rolls: [] });
    expect(state).toMatchObject({ toMove: otherSide(first), result: null });
    expect(deadline).toBe(clock.now + turnTimeLimit(state) * SECOND);
  });

  it.each([
    ["standard", 1],
    ["long", 3],
  ] as const)("3.14: %s turns make the deadline %i times the rules' limit", (turnTime, factor) => {
    const { room } = start({ options: { turnTime } });
    const { state, deadline } = gameOf(room);
    expect(deadline).toBe(START + factor * turnTimeLimit(state) * SECOND);
    expect(one(toCaller(room.connect(null)), "room").options).toEqual({ turnTime });
  });

  it("a command after the grace but before the alarm meets the timeout first and is refused stale", () => {
    const { room, clock } = start();
    const first = gameOf(room).state.toMove;
    command(room, first, opening(first));
    clock.now = room.nextWake() + 1;

    const reply = command(room, first, { type: "pass" }, 1);
    expect(refusal(reply)).toMatchObject({ reason: "stale" });
    expect(gameOf(room).record.at(-1)).toMatchObject({ by: "clock", command: { type: "timeout" } });
    expect(gameOf(room).state.toMove).toBe(otherSide(first));
  });

  it("8.8: disconnecting a seat tells the other seat, and the deadline does not change", () => {
    const { room, online } = start();
    const { deadline } = gameOf(room);
    const wake = room.nextWake();

    // Another socket still holds the seat, so nothing has changed.
    expect(room.disconnect("north")).toEqual([]);
    online.delete("north");
    const out = room.disconnect("north");
    expect(one(heardBy(out, "south"), "room").seats.north.connected).toBe(false);
    expect(gameOf(room).deadline).toBe(deadline);
    expect(room.nextWake()).toBe(wake);
  });
});

describe("expiry", () => {
  it("a waiting room expires 24 hours after creation", () => {
    const { room, clock } = openRoom();
    expect(room.nextWake()).toBe(START + 24 * HOUR);
    clock.now = START + 24 * HOUR - 1;
    expect(room.wake().expired).toBe(false);
    clock.now = START + 24 * HOUR + 1;
    expect(room.wake().expired).toBe(true);
  });

  it("a lobby room nobody fills expires 60 seconds after it was made", () => {
    const { room, clock } = openRoom({ made: { from: "lobby" } });
    join(room);
    expect(room.record.from).toBe("lobby");
    expect(room.nextWake()).toBe(START + 60 * SECOND);
    clock.now = START + 60 * SECOND - 1;
    expect(room.wake().expired).toBe(false);
    clock.now = START + 60 * SECOND;
    expect(room.wake().expired).toBe(true);
  });

  it("an invite room still waits 24 hours", () => {
    const { room } = openRoom();
    join(room);
    expect(room.record).not.toHaveProperty("from");
    expect(room.nextWake()).toBe(START + 24 * HOUR);
  });

  it("phase is waiting, then playing after two joins, then over after a surrender", () => {
    const { room } = openRoom();
    join(room);
    expect(room.phase).toBe("waiting");
    join(room);
    expect(room.phase).toBe("playing");
    command(room, gameOf(room).state.toMove, { type: "surrender" });
    expect(room.phase).toBe("over");
  });

  it("a finished game's room expires 1 hour after the end", () => {
    const { room, clock } = start();
    clock.now = START + 5 * SECOND;
    command(room, gameOf(room).state.toMove, { type: "surrender" });
    const ended = clock.now;
    expect(gameOf(room).endedAt).toBe(ended);
    expect(room.nextWake()).toBe(ended + HOUR);

    clock.now = ended + HOUR - 1;
    expect(room.wake().expired).toBe(false);
    clock.now = ended + HOUR + 1;
    expect(room.wake().expired).toBe(true);
  });
});

// Review: a join whose answer was lost with the socket took a second seat, so the host played a
// seat no one held and the friend was told the game was full.
describe("a join sent again", () => {
  it("a join sent again with its token, from a new socket, finds the seat it took", () => {
    const { room } = openRoom();
    const token = drawToken();
    expect(room.receive(null, { type: "join", team: TEAM, token }).seat).toBe("north");
    const again = room.receive(null, { type: "join", team: TEAM, token });
    expect(again.seat).toBe("north");
    expect(one(toCaller(again), "room")).toMatchObject({ you: "north" });
    expect(room.record.seats.south).toBeUndefined();
    expect(room.record.game).toBeNull();

    expect(join(room).player.side).toBe("south");
    expect(room.record.game).not.toBeNull();
  });

  it("the guest's join sent again after the game began finds its seat and the whole game", () => {
    const { room, players } = start();
    const reply = room.receive(null, { type: "join", team: TEAM, token: players.south.token });
    expect(reply.seat).toBe("south");
    expect(one(toCaller(reply), "sync").record).toEqual(gameOf(room).record);
    expect(Object.keys(room.record.seats)).toEqual(["north", "south"]);
  });
});

describe("rematch", () => {
  // Review: a rematch could start against a player who had left.
  it("a seat that leaves takes back its ask, so a rematch needs both players there", () => {
    const { room, online } = start();
    command(room, gameOf(room).state.toMove, { type: "surrender" });
    room.receive("north", { type: "rematch" });
    online.delete("north");
    const told = room.disconnect("north");
    expect(room.record.seats.north?.rematch).toBe(false);
    expect(one(heardBy(told, "south"), "room").seats.north).toEqual({
      taken: true,
      connected: false,
      rematch: false,
      name: null,
      rating: null,
    });
    room.receive("south", { type: "rematch" });
    expect(gameOf(room).record).toHaveLength(1);
  });

  it("when both seats ask, a new game starts with sides swapped and a new seed", () => {
    const { room, players } = start({ teams: [TEAM, OTHER_TEAM] });
    const old = structuredClone(gameOf(room));
    command(room, old.setup.first, { type: "surrender" });

    const asked = room.receive("north", { type: "rematch" });
    expect(one(heard(asked, "south"), "room").seats.north.rematch).toBe(true);
    expect(gameOf(room).record).toHaveLength(1);

    const reply = room.receive("south", { type: "rematch" });
    const game = gameOf(room);
    expect(game.seed).not.toBe(old.seed);
    expect(game.commitment).toBe(commitTo(game.seed));
    expect(game.record).toEqual([]);
    expect(game.endedAt).toBeNull();
    expect(game.setup).toMatchObject({ north: OTHER_TEAM, south: TEAM });
    expect(room.record.seats.north).toMatchObject({ token: players.south.token, team: OTHER_TEAM });
    expect(room.record.seats.south).toMatchObject({ token: players.north.token, team: TEAM });
    for (const side of SIDES) {
      expect(one(heard(reply, side), "sync")).toMatchObject({
        commitment: game.commitment,
        setup: game.setup,
        record: [],
      });
    }
  });
});

describe("turn notifications", () => {
  const FCM = { service: "fcm", token: "abc:DEF_1-2" } as const;
  const HURRY = 30 * SECOND;

  /** A game with South to move, whose seat has a target and no socket. */
  function awaySouth(push: ("apns" | "fcm")[] = ["fcm"]) {
    const table = start({ random: constant(255), push });
    expect(gameOf(table.room).state.toMove).toBe("south");
    table.room.receive("south", { type: "push", target: FCM });
    table.online.delete("south");
    return table;
  }

  it("an away seat gets one turn notification per turn", () => {
    const { room, clock } = awaySouth();
    clock.now += 15 * SECOND;
    const { deadline } = gameOf(room);
    expect(room.nudges()).toEqual([
      { side: "south", target: FCM, browsers: null, kind: "turn", room: ID, deadline },
    ]);
    expect(deadline - clock.now).toBe(turnTimeLimit(gameOf(room).state) * SECOND - 15 * SECOND);
    expect(room.nudges()).toEqual([]);

    command(room, "south", { type: "pass" });
    expect(room.nudges()).toEqual([]);
    command(room, "north", { type: "pass" });
    expect(room.nudges()).toMatchObject([{ side: "south", kind: "turn" }]);
  });

  it("a seat that is there, or has no target, gets none", () => {
    const { room, online } = awaySouth();
    online.add("south");
    expect(room.nudges()).toEqual([]);
    online.delete("south");
    room.receive("south", { type: "push", target: null });
    expect(room.nudges()).toEqual([]);
  });

  it("no notification without the service", () => {
    expect(awaySouth(["apns"]).room.nudges()).toEqual([]);
    const { room } = awaySouth(["apns"]);
    room.receive("south", { type: "push", target: { service: "apns-sandbox", token: "a1b2" } });
    expect(room.nudges()).toMatchObject([{ side: "south", kind: "turn" }]);
  });

  it("30 seconds before the deadline, an away seat that hasn't moved is hurried", () => {
    const { room, clock } = awaySouth();
    const { deadline } = gameOf(room);
    expect(room.nextWake()).toBe(deadline - HURRY);
    room.nudges();
    clock.now = deadline - HURRY - 1;
    expect(room.nudges()).toEqual([]);
    clock.now = deadline - HURRY;
    expect(room.nudges()).toEqual([
      { side: "south", target: FCM, browsers: null, kind: "hurry", room: ID, deadline },
    ]);
    expect(room.nudges()).toEqual([]);
    expect(room.nextWake()).toBe(deadline + SECOND);

    const moved = awaySouth();
    command(moved.room, "south", opening("south"));
    expect(moved.room.nextWake()).toBe(gameOf(moved.room).deadline + SECOND);
    moved.clock.now = gameOf(moved.room).deadline - HURRY;
    expect(moved.room.nudges()).toMatchObject([{ kind: "turn" }]);
    expect(moved.room.nudges()).toEqual([]);
  });

  it("a seat that leaves in the last 30 seconds is hurried, which says the turn has come too", () => {
    const { room, clock } = awaySouth();
    clock.now = gameOf(room).deadline - HURRY / 2;
    expect(room.nudges()).toMatchObject([{ kind: "hurry" }]);
    expect(room.nudges()).toEqual([]);
  });

  it("push targets are kept per seat and only from a seat", () => {
    const { room } = start({ push: ["fcm"] });
    expect(room.receive("south", { type: "push", target: FCM })).toEqual({
      seat: "south",
      out: [],
    });
    expect(room.record.seats.south?.push).toEqual(FCM);
    expect(room.record.seats.north?.push).toBeNull();
    room.receive("south", { type: "push", target: null });
    expect(room.record.seats.south?.push).toBeNull();

    const refused = room.receive(null, { type: "push", target: FCM });
    expect(refusal(refused)).toMatchObject({ reason: "not-seated" });

    room.receive("south", { type: "push", target: FCM });
    room.forget("south", { ...FCM, token: "another" });
    expect(room.record.seats.south?.push).toEqual(FCM);
    room.forget("north", FCM);
    expect(room.record.seats.south?.push).toEqual(FCM);
    room.forget("south", FCM);
    expect(room.record.seats.south?.push).toBeNull();
  });

  it("the room message lists the services the server sends to", () => {
    const { room, joins } = start({ push: ["fcm"] });
    const rooms = [...joins, room.connect(null)].flatMap((reply) =>
      ofType(
        reply.out.map(({ message }) => message),
        "room",
      ),
    );
    expect(rooms.length).toBeGreaterThan(2);
    for (const message of rooms) expect(message.push).toEqual(["fcm"]);
  });

  it("a room stored before notifications has no targets and sends none", () => {
    const { room, context, online } = start({ push: ["fcm"] });
    const record = JSON.parse(JSON.stringify(room.record));
    for (const seat of Object.values(record.seats)) delete (seat as { push?: unknown }).push;
    delete record.game.nudged;
    online.clear();
    const old = new Room(record, context);
    expect(old.nudges()).toEqual([]);
    expect(old.nextWake()).toBe(gameOf(old).deadline + SECOND);
  });
});

describe("storage", () => {
  it("the record survives a JSON round trip mid-game, and play continues the same", () => {
    const { room, context } = start({ teams: [DUEL, DUEL] });
    drive(room, 12, lcg(3));
    expect(gameOf(room).state.result).toBeNull();

    const copy = new Room(JSON.parse(JSON.stringify(room.record)), context);
    expect(copy.record).toEqual(room.record);
    for (const side of SIDES) expect(copy.record.seats[side]?.language).toBe("en-US");
    expect(drive(copy, 30, lcg(4))).toEqual(drive(room, 30, lcg(4)));
    expect(copy.record).toEqual(room.record);
  });
});

describe("phrases", () => {
  /** The seat says the phrase at START plus `seconds`. */
  function say(table: Table, side: "north" | "south", seconds = 0, phrase: Phrase = "good-luck") {
    table.clock.now = START + seconds * SECOND;
    return table.room.receive(side, { type: "phrase", phrase });
  }

  function said(side: "north" | "south", phrase: Phrase = "good-luck") {
    return [{ type: "phrase", side, phrase }];
  }

  it("a phrase from a seat reaches both seats with the sender's side, and leaves the game alone", () => {
    const table = start();
    const before = structuredClone(gameOf(table.room));
    const reply = say(table, "north");
    expect(heard(reply, "north")).toEqual(said("north"));
    expect(heard(reply, "south")).toEqual(said("north"));
    expect(gameOf(table.room)).toEqual(before);
  });

  it("a phrase after the game ends still reaches both seats", () => {
    const table = start();
    command(table.room, "south", { type: "surrender" });
    const reply = say(table, "north", 0, "good-game");
    for (const side of SIDES) expect(heard(reply, side)).toEqual(said("north", "good-game"));
  });

  it("a fourth phrase within 10 seconds is refused phrase-rate and reaches no one", () => {
    const table = start();
    for (const seconds of [0, 1, 2]) {
      expect(heard(say(table, "north", seconds), "south")).toEqual(said("north"));
    }
    const reply = say(table, "north", 3);
    expect(toCaller(reply)).toEqual([{ type: "refused", reason: "phrase-rate" }]);
    expect(heard(reply, "south")).toEqual([]);
  });

  it("the phrase window slides: once the first is 10 seconds old, one more goes", () => {
    const table = start();
    for (const seconds of [0, 1, 2]) say(table, "north", seconds);
    const reply = say(table, "north", 10);
    for (const side of SIDES) expect(heard(reply, side)).toEqual(said("north"));
    expect(refusal(say(table, "north", 10.5))).toEqual({ type: "refused", reason: "phrase-rate" });
  });

  it("each seat has its own phrase window", () => {
    const table = start();
    for (const seconds of [0, 1, 2]) say(table, "north", seconds);
    expect(heard(say(table, "south", 2), "north")).toEqual(said("south"));
  });

  it("a refused phrase doesn't count against the window", () => {
    const table = start();
    for (const seconds of [0, 1, 2]) say(table, "north", seconds);
    for (const seconds of [3, 4]) expect(refusal(say(table, "north", seconds))).toBeDefined();
    expect(heard(say(table, "north", 10), "south")).toEqual(said("north"));
  });

  it("a phrase before the game began is refused stale, and from no seat not-seated", () => {
    const { room } = openRoom();
    join(room);
    const phrase = { type: "phrase", phrase: "good-luck" } as const;
    expect(refusal(room.receive("north", phrase))).toEqual({ type: "refused", reason: "stale" });
    expect(refusal(room.receive(null, phrase))).toEqual({ type: "refused", reason: "not-seated" });
  });

  it("the phrase window survives a JSON round trip and follows the player through a rematch's swap", () => {
    const table = start();
    for (const seconds of [0, 1, 2]) say(table, "north", seconds);
    const copy = {
      ...table,
      room: new Room(JSON.parse(JSON.stringify(table.room.record)), table.context),
    };
    expect(refusal(say(copy, "north", 3))).toEqual({ type: "refused", reason: "phrase-rate" });

    command(copy.room, "south", { type: "surrender" });
    copy.room.receive("north", { type: "rematch" });
    copy.room.receive("south", { type: "rematch" });
    // The player who was North now sits South.
    expect(copy.room.seatOf(table.players.north.token)).toBe("south");
    expect(refusal(say(copy, "south", 9.9))).toEqual({ type: "refused", reason: "phrase-rate" });
    expect(heard(say(copy, "south", 10), "north")).toEqual(said("south"));
  });
});

describe("counts", () => {
  /** A room whose North joins with one browser language and South with another. */
  function seated(north: string | null, south: string | null) {
    const table = openRoom();
    table.context.language = north;
    join(table.room);
    table.context.language = south;
    join(table.room);
    return table;
  }

  const STARTED = startedCount("online", "");

  it("the game's start is counted once for each seat, with each seat's language", () => {
    const { counts } = seated("en-US", "es");
    expect(counts).toEqual([
      { ...STARTED, language: "en-US" },
      { ...STARTED, language: "es" },
    ]);
  });

  it("a seat whose browser objects is not counted", () => {
    const { room, counts } = seated("en-US", null);
    expect(room.record.seats.south?.language).toBeNull();
    expect(counts).toEqual([{ ...STARTED, language: "en-US" }]);
    command(room, gameOf(room).state.toMove, { type: "surrender" });
    expect(counts.map(({ event, language }) => [event, language])).toEqual([
      ["game-started", "en-US"],
      ["game-ended", "en-US"],
    ]);
  });

  it("the end is counted for both seats, and a timeout as timeout", () => {
    const { room, clock, counts } = seated("en-US", "es");
    clock.now = room.nextWake() + 1;
    room.wake();
    const { state } = gameOf(room);
    const timeout = endedCount("online", "", state, true, null);
    expect(timeout).toMatchObject({ ending: "timeout", winner: "", turns: state.turn });
    expect(counts.slice(2)).toEqual([
      { ...timeout, language: "en-US" },
      { ...timeout, language: "es" },
    ]);

    const surrendered = seated("en-US", "es");
    command(surrendered.room, gameOf(surrendered.room).state.toMove, { type: "surrender" });
    expect(surrendered.counts.slice(2).map(({ ending }) => ending)).toEqual([
      "surrender",
      "surrender",
    ]);
  });

  it("a seat taken back by a browser that objects is no longer counted, the end of its game included", () => {
    const { room, clock, context, counts } = seated("en-US", "es");
    const south = room.record.seats.south?.token ?? null;
    context.language = null;
    room.connect(south);
    expect(room.record.seats.south?.language).toBeNull();
    clock.now = room.nextWake() + 1;
    room.wake();
    expect(counts.slice(2).map(({ event, language }) => [event, language])).toEqual([
      ["game-ended", "en-US"],
    ]);
  });

  it("a rematch counts a new start for both seats, each keeping its language", () => {
    const { room, counts } = seated("en-US", "es");
    command(room, gameOf(room).state.toMove, { type: "surrender" });
    room.receive("north", { type: "rematch" });
    expect(counts).toHaveLength(4);
    room.receive("south", { type: "rematch" });
    expect(room.record.seats.north?.language).toBe("es");
    expect(room.record.seats.south?.language).toBe("en-US");
    expect(counts.slice(4)).toEqual([
      { ...STARTED, language: "es" },
      { ...STARTED, language: "en-US" },
    ]);
  });

  it("nothing is counted before the game begins, after it ends, or for a phrase", () => {
    const { room, counts } = openRoom();
    join(room);
    expect(counts).toEqual([]);
    join(room);
    expect(counts).toHaveLength(2);
    expect(
      refusal(room.receive(null, { type: "join", team: TEAM, token: drawToken() })),
    ).toMatchObject({ reason: "full" });
    const first = gameOf(room).state.toMove;
    const unit = `${first === "north" ? "n" : "s"}8`;
    command(room, first, opening(first));
    expect(refusal(command(room, first, { type: "face", unit, direction: "E" }))).toMatchObject({
      reason: "rule",
    });
    expect(refusal(command(room, first, { type: "pass" }, 0))).toMatchObject({ reason: "stale" });
    room.receive(first, { type: "phrase", phrase: "good-luck" });
    expect(counts).toHaveLength(2);
    command(room, first, { type: "surrender" });
    expect(counts).toHaveLength(4);
    expect(refusal(command(room, first, { type: "pass" }))).toMatchObject({ reason: "over" });
    room.receive(first, { type: "phrase", phrase: "good-game" });
    expect(counts).toHaveLength(4);
  });
});

describe("spectators", () => {
  const HELLO: ClientMessage = { type: "hello", token: null };

  /** One whole turn: the side to move steps a unit that can move, then passes. */
  function playTurn(table: Table): Reply[] {
    const { state } = gameOf(table.room);
    const side = state.toMove;
    const unit = state.units.find((each) => each.side === side && abilities(state, each.id).move);
    const [to] = unit ? movableTiles(state, unit.id) : [];
    const moved =
      unit && to ? [command(table.room, side, { type: "move", unit: unit.id, to })] : [];
    return [...moved, command(table.room, side, { type: "pass" })];
  }

  /** Plays whole turns until the given turn is the one in play, and gives every reply. */
  function playUntil(table: Table, turn: number): Reply[] {
    const replies: Reply[] = [];
    while (gameOf(table.room).state.turn < turn) replies.push(...playTurn(table));
    return replies;
  }

  /** What the spectators heard in these replies. */
  function watched(replies: Reply[]): ServerMessage[] {
    return replies.flatMap((reply) => heardByWatchers(reply.out));
  }

  /** Where each turn began in the record so far, by playing it again with nothing sent. */
  function turnStarts(table: Table): number[] {
    const { setup, record } = gameOf(table.room);
    const starts = [0];
    let length = 0;
    replay(setup, record, (before, _entry, applied) => {
      length += 1;
      for (let turn = before.turn; turn < applied.state.turn; turn++) starts.push(length);
    });
    return starts;
  }

  /** The entries of turn `turn` (from 1), by where the turns began. */
  function entriesOf(table: Table, starts: number[], turn: number) {
    return gameOf(table.room).record.slice(starts[turn - 1], starts[turn]);
  }

  it("a spectator's hello before the game gets the room with no seat, and nothing else", () => {
    const { room } = openRoom();
    join(room);
    const before = JSON.stringify(room.record);
    const reply = room.watch(HELLO, true);
    expect(toCaller(reply)).toEqual([
      expect.objectContaining({
        type: "room",
        you: null,
        phase: "waiting",
        watchers: 1,
        delayed: false,
      }),
    ]);
    expect(JSON.stringify(room.record)).toBe(before);
    expect(one(heardBy(reply.out, "north"), "room").watchers).toBe(1);
  });

  it("a spectator's hello mid-game gets the room and the players' whole game, and no seed", () => {
    const table = start({ teams: [DUEL, DUEL] });
    drive(table.room, 6, lcg(5));
    const reply = table.room.watch(HELLO, true);
    const messages = toCaller(reply);
    expect(messages.map((message) => message.type)).toEqual(["room", "sync"]);
    expect(one(messages, "room").you).toBeNull();
    const seat = one(toCaller(table.room.connect(table.players.north.token)), "sync");
    expect(one(messages, "sync")).toEqual(seat);
    expect(JSON.stringify(reply.out)).not.toContain(gameOf(table.room).seed);
  });

  it("a spectator's hello after the end gets the game and then the seed", () => {
    const { room } = start();
    command(room, "south", { type: "surrender" });
    const messages = toCaller(room.watch(HELLO, true));
    expect(messages.map((message) => message.type)).toEqual(["room", "sync", "reveal"]);
    expect(one(messages, "reveal").seed).toBe(gameOf(room).seed);
  });

  it("in a live game each played, phrase, and reveal reaches the spectators as it reaches the seats", () => {
    const { room } = start();
    const first = gameOf(room).state.toMove;
    const replies = [
      command(room, first, opening(first)),
      room.receive("north", { type: "phrase", phrase: "good-luck" }),
      command(room, "south", { type: "surrender" }),
    ];
    for (const reply of replies) expect(heardByWatchers(reply.out)).toEqual(heard(reply, "north"));
    expect(ofType(heardByWatchers(replies[2]?.out ?? []), "reveal")).toHaveLength(1);
  });

  it("a spectator hears the room change when a seat leaves, comes back, or asks for a rematch", () => {
    const { room, online, players } = start();
    online.delete("south");
    const left = one(heardByWatchers(room.disconnect("south")), "room");
    expect(left).toMatchObject({ you: null });
    expect(left.seats.south.connected).toBe(false);
    const back = one(heardByWatchers(room.connect(players.south.token).out), "room");
    expect(back.seats.south.connected).toBe(true);
    online.add("south");

    command(room, "south", { type: "surrender" });
    const asked = room.receive("north", { type: "rematch" });
    expect(one(heardByWatchers(asked.out), "room").seats.north.rematch).toBe(true);
  });

  it("a rematch's new game reaches the spectators", () => {
    const { room } = start({ teams: [TEAM, OTHER_TEAM] });
    const old = structuredClone(gameOf(room));
    command(room, "south", { type: "surrender" });
    room.receive("north", { type: "rematch" });
    const reply = room.receive("south", { type: "rematch" });
    const sync = one(heardByWatchers(reply.out), "sync");
    expect(sync.commitment).not.toBe(old.commitment);
    expect(sync.setup).toMatchObject({ north: OTHER_TEAM, south: TEAM });
    expect(sync).toEqual(one(heard(reply, "north"), "sync"));
  });

  it("everyone hears the count of spectators as one comes and goes", () => {
    const { room, watching } = start();
    watching.count = 2;
    const reply = room.watch(HELLO, true);
    expect(one(toCaller(reply), "room").watchers).toBe(3);
    for (const side of SIDES) expect(one(heardBy(reply.out, side), "room").watchers).toBe(3);
    expect(one(heardByWatchers(reply.out), "room").watchers).toBe(3);

    const out = room.unwatch();
    for (const side of SIDES) expect(one(heardBy(out, side), "room").watchers).toBe(2);
    expect(one(heardByWatchers(out), "room").watchers).toBe(2);
  });

  it("a spectator's socket can't command, join, ask for a rematch, or say a phrase, and can say hello only once", () => {
    const refused = [{ to: "caller", message: { type: "refused", reason: "watching" } }];
    const { room } = start();
    const first = gameOf(room).state.toMove;
    const { room: waiting } = openRoom();
    join(waiting);
    const { room: over } = start();
    command(over, "south", { type: "surrender" });

    const asked: [Room, ClientMessage, boolean][] = [
      [room, { type: "command", command: opening(first), at: 0 }, true],
      [waiting, { type: "join", team: TEAM, token: drawToken() }, true],
      [over, { type: "rematch" }, true],
      [room, { type: "phrase", phrase: "good-luck" }, true],
      [room, HELLO, false],
    ];
    for (const [each, message, isFirst] of asked) {
      const before = JSON.stringify(each.record);
      expect(each.watch(message, isFirst)).toEqual({ seat: null, out: refused });
      expect(JSON.stringify(each.record)).toBe(before);
    }
  });

  it("spectators change no game count", () => {
    const { room, counts, context } = start();
    context.language = "fr";
    room.watch(HELLO, true);
    room.watch({ type: "phrase", phrase: "good-luck" }, false);
    room.unwatch();
    command(room, gameOf(room).state.toMove, { type: "surrender" });
    room.watch(HELLO, true);
    expect(counts.map(({ event, language }) => [event, language])).toEqual([
      ["game-started", "en-US"],
      ["game-started", "en-US"],
      ["game-ended", "en-US"],
      ["game-ended", "en-US"],
    ]);
  });

  it("a delayed game shows spectators nothing during the first three turns", () => {
    const table = start({ delayed: true });
    const replies = playUntil(table, 3);
    const { state } = gameOf(table.room);
    replies.push(command(table.room, state.toMove, { type: "pass" }));
    expect(gameOf(table.room).state.turn).toBe(4);
    // The pass that ends turn 3 begins turn 4, which is the first to show anything.
    expect(ofType(watched(replies.slice(0, -1)), "played")).toEqual([]);

    const during = start({ delayed: true });
    playUntil(during, 3);
    const sync = one(toCaller(during.room.watch(HELLO, true)), "sync");
    expect(sync).toMatchObject({ record: [], timeLeftMs: 0 });
    expect(sync.state).toEqual(replay(gameOf(during.room).setup, []));
    expect(one(toCaller(during.room.watch(HELLO, true)), "room").delayed).toBe(true);
  });

  it("as each turn begins in a delayed game, the spectators get the turn three before it, entry by entry, with the state after each", () => {
    const table = start({ delayed: true });
    const live = start();
    playUntil(table, 3);
    const fourth = playTurn(table);
    const starts = turnStarts(table);
    const { setup, record } = gameOf(table.room);
    const firstTurn = entriesOf(table, starts, 1);
    expect(firstTurn.length).toBeGreaterThan(0);
    expect(watched(fourth)).toEqual(
      firstTurn.map((entry, index) => ({
        type: "played",
        entry,
        state: replay(setup, record.slice(0, index + 1)),
        timeLeftMs: 0,
      })),
    );

    const fifth = playTurn(table);
    const second = entriesOf(table, turnStarts(table), 2);
    expect(ofType(watched(fifth), "played").map(({ entry }) => entry)).toEqual(second);

    // The seats hear what a live game's seats hear.
    const liveFifth = playUntil(live, 5);
    for (const side of SIDES) {
      expect(fifth.flatMap((reply) => heard(reply, side)).map(({ type }) => type)).toEqual(
        liveFifth
          .slice(-fifth.length)
          .flatMap((reply) => heard(reply, side))
          .map(({ type }) => type),
      );
      expect(fifth.flatMap((reply) => heard(reply, side))).not.toContainEqual(
        expect.objectContaining({ timeLeftMs: 0 }),
      );
    }
  });

  it("a turn timed out in a delayed game moves the spectators' cut like any other", () => {
    const table = start({ delayed: true });
    playUntil(table, 4);
    const { state } = gameOf(table.room);
    const unit = state.units.find(
      (each) => each.side === state.toMove && abilities(state, each.id).move,
    );
    const [to] = unit ? movableTiles(state, unit.id) : [];
    if (!unit || !to) throw new Error("no unit to move");
    command(table.room, state.toMove, { type: "move", unit: unit.id, to });
    table.clock.now = table.room.nextWake() + 1;
    const woken = table.room.wake().out;
    expect(gameOf(table.room).state.turn).toBe(5);
    expect(gameOf(table.room).record.at(-1)).toMatchObject({ by: "clock" });
    const starts = turnStarts(table);
    expect(ofType(heardByWatchers(woken), "played").map(({ entry }) => entry)).toEqual(
      entriesOf(table, starts, 2),
    );

    const later = playUntil(table, 7);
    const fourth = entriesOf(table, turnStarts(table), 4);
    const shown = ofType(watched(later), "played").map(({ entry }) => entry);
    expect(shown.slice(-fourth.length)).toEqual(fourth);
    expect(shown.at(-1)).toMatchObject({ by: "clock", command: { type: "timeout" } });
  });

  it("a spectator arriving mid-way through a delayed game gets the game cut at the start of the turn two before", () => {
    const table = start({ delayed: true });
    playUntil(table, 5);
    const { state } = gameOf(table.room);
    const unit = state.units.find(
      (each) => each.side === state.toMove && abilities(state, each.id).move,
    );
    const [to] = unit ? movableTiles(state, unit.id) : [];
    if (unit && to) command(table.room, state.toMove, { type: "move", unit: unit.id, to });

    const starts = turnStarts(table);
    const sync = one(toCaller(table.room.watch(HELLO, true)), "sync");
    const shown = gameOf(table.room).record.slice(0, starts[2]);
    expect(sync.record).toEqual(shown);
    expect(sync.state).toEqual(replay(gameOf(table.room).setup, shown));
    expect(sync.timeLeftMs).toBe(0);
  });

  it("a delayed game's phrases reach the seats only", () => {
    const { room } = start({ delayed: true });
    const reply = room.receive("north", { type: "phrase", phrase: "good-luck" });
    expect(heard(reply, "south")).toHaveLength(1);
    expect(heardByWatchers(reply.out)).toEqual([]);
  });

  it("when a delayed game ends, the spectators get every entry not yet shown and then the seed", () => {
    const table = start({ delayed: true });
    const before = playUntil(table, 5);
    const { state } = gameOf(table.room);
    const surrender = command(table.room, state.toMove, { type: "surrender" });
    const { record, seed } = gameOf(table.room);
    const starts = turnStarts(table);

    const heardAtEnd = heardByWatchers(surrender.out);
    expect(heardAtEnd.at(-1)).toEqual({ type: "reveal", seed });
    const entries = ofType(heardAtEnd, "played").map(({ entry }) => entry);
    expect(entries).toEqual(record.slice(starts[2]));
    expect(entries.at(-1)?.command.type).toBe("surrender");
    const earlier = ofType(watched(before), "played").map(({ entry }) => entry);
    expect([...earlier, ...entries]).toEqual(record);
  });

  it("a delayed game's spectators' view survives a JSON round trip", () => {
    const table = start({ delayed: true });
    playUntil(table, 4);
    const copy = {
      ...table,
      room: new Room(JSON.parse(JSON.stringify(table.room.record)), table.context),
    };
    expect(watched(playTurn(copy))).toEqual(watched(playTurn(table)));
    expect(copy.room.record).toEqual(table.room.record);
  });

  it("a live game keeps no spectators' view", () => {
    const table = start();
    playUntil(table, 4);
    expect(gameOf(table.room).behind).toBeUndefined();
    expect(table.room.record).not.toHaveProperty("delayed");
  });
});

describe("accounts", () => {
  const KELTZ = { id: "a", name: "keltz" };

  it("a join from a signed-in socket puts the account on the seat, and its name reaches everyone", () => {
    const { room } = openRoom();
    const north = room.receive(null, { type: "join", team: TEAM, token: drawToken() }, KELTZ);
    expect(room.record.seats.north?.account).toEqual(KELTZ);
    expect(one(toCaller(north), "room").seats.north.name).toBe("keltz");
    const south = join(room, OTHER_TEAM);
    expect(one(heard(south.reply, "north"), "room").seats.north.name).toBe("keltz");
    expect(one(heardByWatchers(south.reply.out), "room").seats.north.name).toBe("keltz");
  });

  it("a guest's seat has no name", () => {
    const { room } = openRoom();
    const { reply } = join(room);
    expect(one(toCaller(reply), "room").seats.north).toMatchObject({ taken: true, name: null });
  });

  it("a hello or a join that finds its seat keeps the seat's account", () => {
    const { room } = openRoom();
    const token = drawToken();
    room.receive(null, { type: "join", team: TEAM, token }, KELTZ);
    room.receive(null, { type: "hello", token });
    room.receive(null, { type: "join", team: TEAM, token }, { id: "b", name: "other" });
    expect(room.record.seats.north?.account).toEqual(KELTZ);
  });

  it("claim puts the account on a guest's seat and tells everyone", () => {
    const { room, players } = start();
    const out = room.claim(players.north.token, KELTZ);
    expect(room.record.seats.north?.account).toEqual(KELTZ);
    for (const side of SIDES) {
      expect(one(heardBy(out, side), "room").seats.north.name).toBe("keltz");
    }
    expect(one(heardByWatchers(out), "room").seats).toMatchObject({
      north: { name: "keltz" },
      south: { name: null },
    });
  });

  it("claim leaves a seat that has an account, and does nothing for an unknown token", () => {
    const { room, players } = start();
    room.claim(players.north.token, KELTZ);
    const before = JSON.stringify(room.record);
    expect(room.claim(players.north.token, { id: "b", name: "other" })).toEqual([]);
    expect(room.claim(drawToken(), KELTZ)).toEqual([]);
    expect(JSON.stringify(room.record)).toBe(before);
  });

  it("a record stored before accounts reads its seats as guests", () => {
    const { room, context } = start();
    const stored = new Room(JSON.parse(JSON.stringify(room.record)), context);
    expect(stored.record.seats.north).not.toHaveProperty("account");
    const { seats } = one(toCaller(stored.connect(null)), "room");
    expect(seats.north.name).toBeNull();
    expect(seats.south.name).toBeNull();
  });
});

describe("moderation", () => {
  const KELTZ = { id: "a", name: "keltz" };
  const ANN = { id: "b", name: "ann" };

  /** A room whose North is keltz and South ann, signed in, with the game begun. */
  function signedIn(north: Account = KELTZ) {
    const table = openRoom();
    const tokens = { north: drawToken(), south: drawToken() };
    table.room.receive(null, { type: "join", team: TEAM, token: tokens.north }, north);
    table.room.receive(null, { type: "join", team: OTHER_TEAM, token: tokens.south }, ANN);
    return { ...table, tokens };
  }

  it("report gives the opponent's account and the game as it stands", () => {
    const { room, tokens } = signedIn();
    command(room, "north", { type: "surrender" });
    const reported = room.report(tokens.south, ANN);
    if (typeof reported === "string") throw new Error(`refused ${reported}`);
    expect(reported.reporter).toBe("south");
    expect(reported.reported).toEqual(KELTZ);
    const { game } = reported;
    expect(game.result).toEqual(gameOf(room).state.result);
    expect(replay(game.setup, game.record)).toEqual(gameOf(room).state);
    expect(game).toMatchObject({
      options: { turnTime: "standard" },
      names: { north: "keltz", south: "ann" },
      reporter: "south",
    });
  });

  it("report refuses a token with no seat, a guest opponent, and a game not over", () => {
    const { room, tokens } = signedIn();
    expect(room.report(drawToken(), ANN)).toBe("no-seat");
    // Only a daily seat is found by its account.
    expect(room.report(null, ANN)).toBe("no-seat");
    expect(room.report(tokens.south, ANN)).toBe("not-over");
    command(room, "north", { type: "surrender" });
    expect(room.report(tokens.north, KELTZ)).not.toBe("guest");
    // A rematch replaces the game the players saw end.
    room.receive("north", { type: "rematch" });
    room.receive("south", { type: "rematch" });
    expect(gameOf(room).state.result).toBeNull();
    expect(room.report(tokens.south, ANN)).toBe("not-over");

    const guests = start();
    command(guests.room, gameOf(guests.room).state.toMove, { type: "surrender" });
    expect(guests.room.report(guests.players.north.token, KELTZ)).toBe("guest");

    const waiting = openRoom();
    const token = drawToken();
    waiting.room.receive(null, { type: "join", team: TEAM, token }, KELTZ);
    expect(waiting.room.report(token, KELTZ)).toBe("not-over");
  });

  it("a muted seat's phrase is refused muted, and the mute ends on time", () => {
    const { room, clock } = signedIn({ ...KELTZ, mutedUntil: START + HOUR });
    const refused = room.receive("north", { type: "phrase", phrase: "good-game" });
    expect(toCaller(refused)).toEqual([{ type: "refused", reason: "muted" }]);
    expect(heardBy(refused.out, "south")).toEqual([]);
    expect(heardByWatchers(refused.out)).toEqual([]);

    clock.now = START + HOUR;
    const said = room.receive("north", { type: "phrase", phrase: "good-game" });
    expect(one(heardBy(said.out, "south"), "phrase")).toEqual({
      type: "phrase",
      side: "north",
      phrase: "good-game",
    });
  });
});

// The game archive plan's tests 16 to 21, each named by its number: the room queues each finished
// game for the archive, and says so once the Durable Object has written it.
describe("the archive's outbox", () => {
  const KELTZ = { id: "a", name: "keltz" };
  const HELLO: ClientMessage = { type: "hello", token: null };

  /** Ends the game in play by the surrender of the side to move, and gives the reply. */
  function end(room: Room): Reply {
    return command(room, gameOf(room).state.toMove, { type: "surrender" });
  }

  /** Both seats ask for a rematch, which begins the room's next game. */
  function rematch(room: Room): void {
    room.receive("north", { type: "rematch" });
    room.receive("south", { type: "rematch" });
  }

  /** The id the game in the room was given. */
  function idOf(room: Room): string {
    const { id } = gameOf(room);
    if (!id) throw new Error("the game has no id");
    return id;
  }

  // Plan, test 16.
  it("each game gets an id when it begins, and a rematch draws a new one", () => {
    const waiting = openRoom();
    join(waiting.room);
    expect(waiting.room.record.game).toBeNull();

    const { room } = start();
    const first = idOf(room);
    expect(first).toMatch(GAME_ID);

    end(room);
    expect(idOf(room)).toBe(first);
    rematch(room);
    const second = idOf(room);
    expect(second).toMatch(GAME_ID);
    expect(second).not.toBe(first);
    expect(second).not.toBe(room.record.id);
  });

  // Plan, test 17.
  it("a finished game enters the outbox with its seats, record, and final state", () => {
    const { room, clock, players } = start({ teams: [DUEL, DUEL] });
    const { setup } = gameOf(room);
    for (const step of duelRound(setup.first)) command(room, setup.first, step);
    clock.now = START + 5 * SECOND;
    end(room);

    const game = gameOf(room);
    expect(game.id).toMatch(GAME_ID);
    expect(game.record.length).toBeGreaterThan(1);
    expect(game.state.result).not.toBeNull();
    expect(room.record.unarchived).toEqual([
      {
        id: game.id,
        room: ID,
        endedAt: clock.now,
        rules: RULES_VERSION,
        turnTime: "standard",
        turns: game.state.turn,
        result: game.state.result,
        rated: false,
        seats: {
          north: { account: null, token: players.north.token },
          south: { account: null, token: players.south.token },
        },
        setup: game.setup,
        seed: game.seed,
        commitment: game.commitment,
        record: game.record,
        final: game.state,
      },
    ]);
    expect(game.endedAt).toBe(clock.now);
  });

  // Plan, test 18. A seat claimed during the game is an account seat by the time the game ends.
  it("a guest seat is queued with its token, a signed-in seat with its account and no token", () => {
    const { room } = openRoom();
    room.receive(null, { type: "join", team: TEAM, token: drawToken() }, KELTZ);
    const guest = join(room, OTHER_TEAM);
    end(room);
    expect(room.record.unarchived?.map((row) => row.seats)).toEqual([
      {
        north: { account: KELTZ.id, token: null },
        south: { account: null, token: guest.player.token },
      },
    ]);

    const claimed = start();
    claimed.room.claim(claimed.players.south.token, KELTZ);
    end(claimed.room);
    expect(claimed.room.record.unarchived?.map((row) => row.seats)).toEqual([
      {
        north: { account: null, token: claimed.players.north.token },
        south: { account: KELTZ.id, token: null },
      },
    ]);
  });

  // A sign-up while the room's write is failing: the queued games go to the archive with the
  // account, as one already written is claimed there.
  it("a claim after the end puts the account on the seat of each game still in the outbox", () => {
    const { room, players } = start();
    end(room);
    rematch(room);
    end(room);
    const [first, second] = room.record.unarchived ?? [];
    expect(first?.seats.north).toEqual({ account: null, token: players.north.token });
    expect(second?.seats.south).toEqual({ account: null, token: players.north.token });

    expect(room.claim(players.north.token, KELTZ)).not.toEqual([]);
    expect(room.record.unarchived?.map((row) => row.seats)).toEqual([
      {
        north: { account: KELTZ.id, token: null },
        south: { account: null, token: players.south.token },
      },
      {
        north: { account: null, token: players.south.token },
        south: { account: KELTZ.id, token: null },
      },
    ]);
  });

  // Plan, test 19.
  it("a game in play, or one that never began, is not queued", () => {
    const { room } = start();
    const first = gameOf(room).state.toMove;
    command(room, first, opening(first));
    expect(room.record.unarchived ?? []).toEqual([]);

    const waiting = openRoom();
    join(waiting.room);
    waiting.clock.now = START + 25 * HOUR;
    expect(waiting.room.wake().expired).toBe(true);
    expect(waiting.room.record.unarchived ?? []).toEqual([]);
  });

  // Plan, test 20.
  it("archived tells both seats and the spectators once, for the game in the room", () => {
    const { room } = start();
    end(room);
    const id = idOf(room);

    const out = room.archived(id);
    const message = { type: "archived", game: id, ratings: null };
    for (const side of SIDES) expect(heardBy(out, side)).toEqual([message]);
    expect(heardByWatchers(out)).toEqual([message]);
    expect(out.map((each) => each.to).sort()).toEqual(["both", "watchers"]);
    expect(room.record.unarchived ?? []).toEqual([]);
    expect(gameOf(room).archived).toBe(true);
    expect(room.archived(id)).toEqual([]);

    const replaced = start();
    end(replaced.room);
    const old = idOf(replaced.room);
    rematch(replaced.room);
    expect(replaced.room.record.unarchived?.map((row) => row.id)).toEqual([old]);
    expect(replaced.room.archived(old)).toEqual([]);
    expect(replaced.room.record.unarchived ?? []).toEqual([]);
    expect(gameOf(replaced.room)).not.toHaveProperty("archived");
  });

  // Plan, test 21. The mark is in the stored record, so a room read back from storage says it too.
  it("a hello to a finished, archived game hears archived after reveal", () => {
    const { room, players, context } = start();
    end(room);
    const heardOn = (reply: Reply) => toCaller(reply).map((message) => message.type);
    expect(heardOn(room.connect(players.north.token))).toEqual(["room", "sync", "reveal"]);
    expect(heardOn(room.watch(HELLO, true))).toEqual(["room", "sync", "reveal"]);

    const id = idOf(room);
    room.archived(id);
    const stored = new Room(JSON.parse(JSON.stringify(room.record)), context);
    for (const reply of [
      room.connect(players.north.token),
      room.watch(HELLO, true),
      stored.connect(players.south.token),
    ]) {
      expect(heardOn(reply)).toEqual(["room", "sync", "reveal", "archived"]);
      expect(one(toCaller(reply), "archived")).toEqual({
        type: "archived",
        game: id,
        ratings: null,
      });
    }
  });
});

// The ratings plan's tests 24 to 27, each named by its number: a rated room is bound to the two
// accounts the lobby paired, and carries what the archive's write made of their ratings.
describe("rated rooms", () => {
  const KELTZ: Account = { id: "a", name: "keltz", rating: { rating: 1612, provisional: false } };
  const MIRA: Account = { id: "b", name: "mira", rating: { rating: 1540, provisional: true } };
  const WREN: Account = { id: "c", name: "wren", rating: { rating: 1500, provisional: true } };
  const PAIRED: [string, string] = [KELTZ.id, MIRA.id];
  /** A room as the lobby makes one for the two accounts it paired. */
  const made = { from: "lobby", rated: PAIRED } as const;
  const HELLO: ClientMessage = { type: "hello", token: null };
  const OUTCOME: RatingOutcome = {
    kind: "rated",
    changes: {
      north: {
        before: { rating: 1612, provisional: false },
        after: { rating: 1601, provisional: false },
      },
      south: {
        before: { rating: 1540, provisional: true },
        after: { rating: 1605, provisional: true },
      },
    },
  };

  /** Ends the game in play by the surrender of the side to move, and gives the game's id. */
  function end(room: Room): string {
    command(room, gameOf(room).state.toMove, { type: "surrender" });
    const { id } = gameOf(room);
    if (!id) throw new Error("the game has no id");
    return id;
  }

  // Plan, test 24. Without the binding, either player could pass the room's link to someone else
  // to play for them.
  it("a rated room seats only its two accounts, each once", () => {
    const { room } = openRoom({ made });
    /** What a join from a new socket of this player, or of a guest, is refused for. */
    const refused = (account: Account | null) => {
      const reply = room.receive(null, { type: "join", team: TEAM, token: drawToken() }, account);
      expect(reply.seat).toBeNull();
      return refusal(reply)?.reason;
    };
    for (const stranger of [null, WREN]) expect(refused(stranger)).toBe("rated-seat");
    expect(room.record.seats).toEqual({});

    expect(join(room, TEAM, MIRA).player.side).toBe("north");
    for (const second of [MIRA, WREN, null]) expect(refused(second)).toBe("rated-seat");
    expect(room.record.seats.south).toBeUndefined();
    expect(room.record.game).toBeNull();

    expect(join(room, OTHER_TEAM, KELTZ).player.side).toBe("south");
    expect(room.phase).toBe("playing");
    expect(room.record.seats.north?.account).toEqual(MIRA);
    expect(room.record.seats.south?.account).toEqual(KELTZ);
  });

  // Plan, test 25. Row 32 built the delay for rated games; the seats' ratings are as they were
  // when the seats were taken.
  it("a rated room is delayed and says so, and shows the seats' ratings; a casual room shows neither", () => {
    const rated = openRoom({ made });
    expect(rated.room.record).toMatchObject({ rated: PAIRED, delayed: true, from: "lobby" });
    expect(one(toCaller(rated.room.watch(HELLO, true)), "room")).toMatchObject({
      rated: true,
      delayed: true,
      seats: { north: { taken: false, rating: null }, south: { taken: false, rating: null } },
    });
    const first = join(rated.room, TEAM, KELTZ);
    expect(one(toCaller(first.reply), "room").seats.north).toMatchObject({
      name: "keltz",
      rating: KELTZ.rating,
    });
    const second = join(rated.room, OTHER_TEAM, MIRA);
    for (const messages of [
      heard(second.reply, "north"),
      toCaller(second.reply),
      heardByWatchers(second.reply.out),
    ]) {
      expect(one(messages, "room")).toMatchObject({
        rated: true,
        delayed: true,
        seats: {
          north: { name: "keltz", rating: KELTZ.rating },
          south: { name: "mira", rating: MIRA.rating },
        },
      });
    }

    const casual = start({ accounts: [KELTZ, MIRA] });
    expect(casual.room.record).not.toHaveProperty("rated");
    expect(casual.room.record).not.toHaveProperty("delayed");
    expect(one(toCaller(casual.room.watch(HELLO, true)), "room")).toMatchObject({
      rated: false,
      delayed: false,
      seats: { north: { name: "keltz", rating: null }, south: { name: "mira", rating: null } },
    });
    // The review: a casual room kept both ratings, which it never shows.
    expect(casual.room.record.seats.north?.account).toEqual({ id: "a", name: "keltz" });
    expect(casual.room.record.seats.south?.account).toEqual({ id: "b", name: "mira" });
  });

  // Plan, test 26. The outcome is in the stored game, so a room read back from storage says it too.
  it("archived carries the rating outcome to both seats and the spectators, and to a socket that comes later", () => {
    const { room, players, context } = start({ made, accounts: [KELTZ, MIRA] });
    const id = end(room);

    const out = room.archived(id, true, OUTCOME);
    const message = { type: "archived", game: id, ratings: OUTCOME };
    for (const side of SIDES) expect(heardBy(out, side)).toEqual([message]);
    expect(heardByWatchers(out)).toEqual([message]);
    expect(gameOf(room).ratings).toEqual(OUTCOME);

    const stored = new Room(JSON.parse(JSON.stringify(room.record)), context);
    for (const reply of [
      room.connect(players.north.token),
      room.watch(HELLO, true),
      stored.connect(players.south.token),
    ]) {
      expect(one(toCaller(reply), "archived")).toEqual(message);
    }

    // A casual game's archived says there are no ratings to tell.
    const casual = start();
    const other = end(casual.room);
    const plain = { type: "archived", game: other, ratings: null };
    expect(heardBy(casual.room.archived(other), "north")).toEqual([plain]);
    expect(one(toCaller(casual.room.connect(casual.players.south.token)), "archived")).toEqual(
      plain,
    );
  });

  // Plan, test 27. The rematch swaps the seats, and the room's two accounts are the same.
  it("a rematch in a rated room is rated, and the outbox row says so", () => {
    const { room } = start({ made, accounts: [KELTZ, MIRA] });
    const first = end(room);
    room.archived(first, true, OUTCOME);
    room.receive("north", { type: "rematch" });
    const again = room.receive("south", { type: "rematch" });
    expect(one(heard(again, "north"), "room")).toMatchObject({ rated: true, delayed: true });
    // The new game has no outcome until it too is archived.
    expect(gameOf(room)).not.toHaveProperty("ratings");
    expect(ofType(toCaller(room.watch(HELLO, true)), "archived")).toEqual([]);
    const second = end(room);

    const rated = start({ made, accounts: [KELTZ, MIRA] });
    end(rated.room);
    rated.room.receive("north", { type: "rematch" });
    rated.room.receive("south", { type: "rematch" });
    end(rated.room);
    expect(rated.room.record.unarchived?.map((row) => row.rated)).toEqual([true, true]);
    expect(room.record.unarchived).toMatchObject([
      {
        id: second,
        rated: true,
        seats: {
          north: { account: MIRA.id, token: null },
          south: { account: KELTZ.id, token: null },
        },
      },
    ]);

    const casual = start({ accounts: [KELTZ, MIRA] });
    end(casual.room);
    expect(casual.room.record.unarchived?.map((row) => row.rated)).toEqual([false]);
  });
});

// The notifications plan's tests 24 to 26, each named by its number: the room decides once a turn
// whether the player to move is away, whatever began the turn, and owes that player's browsers a
// notice only then. The Durable Object asks after each event, as the tests do here.
describe("turn notices in the browser", () => {
  /** The notice that South's turn began, against North. */
  function southsTurn(room: Room) {
    return {
      account: SOUTH.id,
      notice: { kind: "turn", room: ID, opponent: "north", deadline: gameOf(room).deadline },
    };
  }

  // Plan, test 24.
  it("a turn that begins for an away seat names its account, the opponent, and the deadline, once", () => {
    const { room, online, context } = begun("north");
    // The first turn began for North, who is there.
    expect(notices(room)).toEqual([]);
    online.delete("south");
    command(room, "north", { type: "pass" });
    expect(gameOf(room).state.toMove).toBe("south");

    expect(room.nudges()).toEqual([
      {
        side: "south",
        target: null,
        kind: "turn",
        deadline: gameOf(room).deadline,
        room: ID,
        browsers: southsTurn(room),
      },
    ]);
    expect(notices(room)).toEqual([]);
    // The turn decided is kept in the record, so a room read back from storage doesn't ask again.
    expect(gameOf(room).nudged).toEqual({ turn: gameOf(room).state.turn, sent: ["turn"] });
    const stored = new Room(JSON.parse(JSON.stringify(room.record)), context);
    expect(notices(stored)).toEqual([]);
  });

  // Plan, test 25.
  it("nothing for a seat that is there, a guest, or a game over", () => {
    const there = begun("north");
    expect(notices(there.room)).toEqual([]);
    command(there.room, "north", { type: "pass" });
    expect(notices(there.room)).toEqual([]);
    // South was there when the turn began, so leaving during it brings no notice.
    there.online.delete("south");
    expect(notices(there.room)).toEqual([]);

    const guest = begun("north", "standard", null);
    expect(notices(guest.room)).toEqual([]);
    guest.online.delete("south");
    command(guest.room, "north", { type: "pass" });
    expect(gameOf(guest.room).state.toMove).toBe("south");
    expect(notices(guest.room)).toEqual([]);

    const over = begun("north");
    expect(notices(over.room)).toEqual([]);
    over.online.delete("south");
    command(over.room, "north", { type: "surrender" });
    expect(over.room.phase).toBe("over");
    expect(notices(over.room)).toEqual([]);
  });

  // Plan, test 26.
  it("the first turn, and a turn the timer begins, notify an away mover", () => {
    const first = begun("south");
    first.online.delete("south");
    expect(notices(first.room)).toEqual([southsTurn(first.room)]);
    expect(notices(first.room)).toEqual([]);

    // Rule 3.17: a side that gave a command and ran out of time passes its turn.
    const timed = begun("north");
    expect(notices(timed.room)).toEqual([]);
    command(timed.room, "north", opening("north"));
    expect(notices(timed.room)).toEqual([]);
    timed.online.delete("south");
    timed.clock.now = timed.room.nextWake() + 1;
    timed.room.wake();
    expect(gameOf(timed.room).state.toMove).toBe("south");
    expect(notices(timed.room)).toEqual([southsTurn(timed.room)]);
    expect(notices(timed.room)).toEqual([]);
  });

  it("an away seat with both a phone app and an account is told once in each, and hurried only in the app", () => {
    const table = start({ random: constant(255), push: ["fcm"], accounts: [NORTH, SOUTH] });
    const { room, online, clock } = table;
    expect(gameOf(room).state.toMove).toBe("south");
    room.receive("south", { type: "push", target: { service: "fcm", token: "abc" } });
    online.delete("south");
    expect(room.nudges()).toMatchObject([
      { kind: "turn", target: { service: "fcm" }, browsers: southsTurn(room) },
    ]);
    clock.now = gameOf(room).deadline - 30 * SECOND;
    expect(room.nudges()).toMatchObject([{ kind: "hurry", browsers: null }]);
  });
});

// The daily games plan's tests 8 to 18, each named by its number. A daily room seats two accounts,
// and its turn lasts one day or three.
describe("daily rooms", () => {
  /** A daily game begun between the two accounts, both at the board. */
  function daily(turnTime: TurnTime = "day"): Table {
    return start({ options: { turnTime }, accounts: [NORTH, SOUTH] });
  }

  /** A daily room with North's account seated and no game. */
  function waiting() {
    const table = openRoom({ options: { turnTime: "day" } });
    join(table.room, TEAM, NORTH);
    return table;
  }

  /** What a seat's account is told about the turn in play, against the other's. */
  function told(room: Room, kind: "turn" | "begun" | "hurry", to: Account) {
    const opponent = to === NORTH ? SOUTH : NORTH;
    return {
      account: to.id,
      notice: { kind, room: ID, opponent: opponent.name, deadline: gameOf(room).deadline },
    };
  }

  // Plan, test 8. The rules' limit counts the units (rules 3.14 to 3.16); a daily turn doesn't.
  it("a daily turn lasts one day or three days, whatever the units, under the time scale", () => {
    const { room, clock } = daily();
    expect(gameOf(room).deadline).toBe(START + DAY);
    const first = gameOf(room).state.toMove;
    clock.now = START + 5 * HOUR;
    command(room, first, opening(first));
    command(room, first, { type: "pass" });
    expect(gameOf(room).state.toMove).toBe(otherSide(first));
    expect(gameOf(room).deadline).toBe(clock.now + DAY);

    const long = start({
      options: { turnTime: "three-days" },
      teams: [DUEL, DUEL],
      accounts: [NORTH, SOUTH],
    });
    expect(gameOf(long.room).deadline).toBe(START + 3 * DAY);

    const { room: unscaled, context } = openRoom({ options: { turnTime: "day" } });
    const scaled = new Room(unscaled.record, { ...context, timeScale: 30 });
    join(scaled, TEAM, NORTH);
    join(scaled, TEAM, SOUTH);
    expect(gameOf(scaled).deadline).toBe(START + DAY / 30);

    const live = start({ accounts: [NORTH, SOUTH] });
    const { state, deadline } = gameOf(live.room);
    expect(deadline).toBe(START + turnTimeLimit(state) * SECOND);
  });

  // Plan, test 9. The grace is 1 second, as in a live game.
  it("rule 3.17 in a daily game: a turn with a command ends at the deadline, one without surrenders", () => {
    const { room, clock } = begun("north", "day");
    command(room, "north", opening("north"));
    clock.now = gameOf(room).deadline + SECOND;
    room.wake();
    expect(gameOf(room).state).toMatchObject({ toMove: "south", result: null });

    clock.now = gameOf(room).deadline + SECOND;
    room.wake();
    expect(room.phase).toBe("over");
    expect(gameOf(room).state.result).toEqual({ kind: "win", winner: "north", by: "surrender" });
    expect(room.record.unarchived?.map((row) => row.turnTime)).toEqual(["day"]);
  });

  // Plan, test 10.
  it("a daily room seats accounts only, each once", () => {
    const { room } = openRoom({ options: { turnTime: "day" } });
    const guest = room.receive(null, { type: "join", team: TEAM, token: drawToken() });
    expect(refusal(guest)).toMatchObject({ reason: "daily-seat" });
    expect(room.record.seats.north).toBeUndefined();

    expect(join(room, TEAM, NORTH).player.side).toBe("north");
    const before = structuredClone(room.record);
    const again = room.receive(null, { type: "join", team: OTHER_TEAM, token: drawToken() }, NORTH);
    expect(refusal(again)).toBeUndefined();
    expect(again.seat).toBe("north");
    expect(one(toCaller(again), "room")).toMatchObject({ you: "north" });
    expect(room.record).toEqual(before);

    expect(join(room, TEAM, SOUTH).player.side).toBe("south");
    expect(room.record.game).not.toBeNull();
  });

  // Plan, test 11.
  it("a daily seat is taken back by its account from any device, and a live one is not", () => {
    const { room } = daily();
    const back = room.connect(null, null, NORTH);
    expect(back.seat).toBe("north");
    expect(one(toCaller(back), "room").you).toBe("north");
    expect(one(toCaller(back), "sync").record).toEqual(gameOf(room).record);

    const live = start({ accounts: [NORTH, SOUTH] });
    const stranger = live.room.connect(null, null, NORTH);
    expect(stranger.seat).toBeNull();
    expect(one(toCaller(stranger), "room").you).toBeNull();
    expect(ofType(toCaller(stranger), "sync")).toEqual([]);
  });

  // Plan, test 12. The first call settles the game's first turn, which is test 13's.
  it("a daily game tells the mover at every turn, even with a page open", () => {
    const { room, online } = begun("north", "day");
    notices(room, "south");
    expect(SIDES.every((side) => online.has(side))).toBe(true);

    command(room, "north", { type: "pass" });
    expect(notices(room, "north")).toEqual([told(room, "turn", SOUTH)]);
    expect(notices(room, "north")).toEqual([]);

    command(room, "south", { type: "pass" });
    expect(notices(room, "south")).toEqual([told(room, "turn", NORTH)]);
  });

  // Plan, test 13. South joined last, so its socket is the one that began the game.
  it("a daily game's first turn tells the host that it began, or that it is their turn", () => {
    const theirs = begun("south", "day");
    theirs.online.delete("north");
    expect(notices(theirs.room, "south")).toEqual([told(theirs.room, "begun", NORTH)]);
    expect(notices(theirs.room, "south")).toEqual([]);

    const hosts = begun("north", "day");
    hosts.online.delete("north");
    expect(notices(hosts.room, "south")).toEqual([told(hosts.room, "turn", NORTH)]);

    const there = begun("south", "day");
    expect(notices(there.room, "south")).toEqual([]);
  });

  // Plan, test 14. Four fifths of a one-day turn have passed a fifth of a day before its deadline.
  it("a daily turn's reminder goes once, at four fifths, and not after a command", () => {
    const idle = begun("south", "day");
    notices(idle.room, "south");
    const { deadline } = gameOf(idle.room);
    expect(idle.room.nextWake()).toBe(deadline - DAY / 5);
    idle.clock.now = deadline - DAY / 5;
    expect(idle.room.wake()).toEqual({ out: [], expired: false });
    expect(notices(idle.room)).toEqual([told(idle.room, "hurry", SOUTH)]);
    expect(notices(idle.room)).toEqual([]);
    expect(idle.room.nextWake()).toBe(deadline + SECOND);

    const busy = begun("south", "day");
    notices(busy.room, "south");
    busy.clock.now = START + HOUR;
    command(busy.room, "south", opening("south"));
    const due = gameOf(busy.room).deadline;
    expect(busy.room.nextWake()).toBe(due + SECOND);
    busy.clock.now = due - DAY / 5;
    busy.room.wake();
    expect(notices(busy.room)).toEqual([]);
  });

  // Plan, test 15. Rule 8.4 draws a game after three passes by each player.
  it("a daily game's end is told to the players away, once", () => {
    const won = begun("north", "day");
    won.online.delete("north");
    command(won.room, "south", { type: "surrender" });
    const { id } = gameOf(won.room);
    if (!id) throw new Error("the game has no id");
    const over = { kind: "over", room: ID, game: id };
    expect(won.room.overNotices(id)).toEqual([
      { account: NORTH.id, notice: { ...over, opponent: "south", outcome: "won" } },
    ]);
    expect(won.room.overNotices(id)).toEqual([]);

    const drawn = begun("north", "day");
    for (let passes = 0; passes < 6; passes++) {
      command(drawn.room, gameOf(drawn.room).state.toMove, { type: "pass" });
    }
    const game = gameOf(drawn.room);
    expect(game.state.result).toMatchObject({ kind: "draw" });
    if (!game.id) throw new Error("the game has no id");
    drawn.online.clear();
    const notices = drawn.room.overNotices(game.id);
    const drew = { kind: "over", room: ID, game: game.id, outcome: "drew" };
    expect(notices).toHaveLength(2);
    expect(notices).toEqual(
      expect.arrayContaining([
        { account: NORTH.id, notice: { ...drew, opponent: "south" } },
        { account: SOUTH.id, notice: { ...drew, opponent: "north" } },
      ]),
    );
  });

  // Plan, test 16.
  it("a waiting daily room can be called off by its player, and nothing else can", () => {
    const { room, clock } = waiting();
    const stranger = room.receive(null, { type: "cancel" });
    expect(refusal(stranger)).toMatchObject({ reason: "not-seated" });
    expect(room.wake().expired).toBe(false);

    clock.now = START + HOUR;
    const reply = room.receive("north", { type: "cancel" }, NORTH);
    expect(heard(reply, "north")).toEqual([{ type: "cancelled" }]);
    expect(heardByWatchers(reply.out)).toEqual([{ type: "cancelled" }]);
    expect(room.wake().expired).toBe(true);
    expect(room.nextWake()).toBe(clock.now);

    const playing = daily();
    const late = playing.room.receive("north", { type: "cancel" }, NORTH);
    expect(refusal(late)).toMatchObject({ reason: "stale" });
    expect(playing.room.phase).toBe("playing");

    const live = openRoom();
    join(live.room, TEAM, NORTH);
    const wrong = live.room.receive("north", { type: "cancel" }, NORTH);
    expect(refusal(wrong)).toMatchObject({ reason: "stale" });
    expect(live.room.wake().expired).toBe(false);
  });

  // Plan, test 17.
  it("a daily room waits 14 days, keeps no rematch, and says nothing when a player leaves", () => {
    const { room, clock } = waiting();
    expect(room.nextWake()).toBe(START + 14 * DAY);
    clock.now = START + 14 * DAY - 1;
    expect(room.wake().expired).toBe(false);
    clock.now = START + 14 * DAY;
    expect(room.wake().expired).toBe(true);

    const played = daily();
    const before = structuredClone(played.room.record);
    played.online.delete("south");
    expect(played.room.disconnect("south")).toEqual([]);
    expect(played.room.record).toEqual(before);
    played.online.add("south");

    command(played.room, gameOf(played.room).state.toMove, { type: "surrender" });
    const ended = gameOf(played.room).id;
    for (const side of SIDES) {
      const asked = played.room.receive(side, { type: "rematch" });
      expect(refusal(asked), side).toMatchObject({ reason: "stale" });
    }
    expect(gameOf(played.room).id).toBe(ended);
  });

  // Plan, test 18.
  it("the index rows name each account's opponent, whose turn it is, and until when", () => {
    expect(waiting().room.index).toEqual([
      {
        account: NORTH.id,
        opponent: null,
        arena: false,
        begun: false,
        toMove: false,
        deadline: null,
      },
    ]);
    const listed = openRoom({ options: { turnTime: "day" }, made: { listed: true } });
    join(listed.room, TEAM, NORTH);
    expect(listed.room.index).toMatchObject([{ account: NORTH.id, arena: true }]);

    const { room } = begun("south", "day");
    const { deadline } = gameOf(room);
    const rows = room.index ?? [];
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          account: NORTH.id,
          opponent: SOUTH.id,
          arena: false,
          begun: true,
          toMove: false,
          deadline,
        },
        {
          account: SOUTH.id,
          opponent: NORTH.id,
          arena: false,
          begun: true,
          toMove: true,
          deadline,
        },
      ]),
    );

    command(room, "north", { type: "surrender" });
    expect(room.index).toBeNull();

    expect(start({ accounts: [NORTH, SOUTH] }).room.index).toBeNull();
  });

  // Review: a daily seat comes back by its account from any device, with no token.
  it("a daily seat's account reports by its account, and comes back as it is now", () => {
    const { room } = begun("south", "day");
    // A moderator muted North, and North renamed, after the game began.
    const now = { ...NORTH, name: "renamed", mutedUntil: START + DAY };
    const back = room.receive(null, { type: "hello", token: null }, now);
    expect(back.seat).toBe("north");
    expect(room.record.seats.north?.account).toEqual(now);
    expect(one(toCaller(back), "room").seats.north.name).toBe("renamed");
    const said = room.receive("north", { type: "phrase", phrase: "good-game" });
    expect(refusal(said)).toMatchObject({ reason: "muted" });

    // A report waits for the game's end, as every report does.
    expect(room.report(null, SOUTH)).toBe("not-over");
    command(room, "south", { type: "surrender" });
    const reported = room.report(null, SOUTH);
    if (typeof reported === "string") throw new Error(`refused ${reported}`);
    expect(reported).toMatchObject({ reporter: "south", reported: { id: NORTH.id } });
    expect(room.report(null, { id: "nobody", name: "nobody" })).toBe("no-seat");
  });
});

// The tournaments plan's tests 23 to 26, each named by its number: a tournament makes a room with
// both seats taken, the game begins when both players have opened it, and the room keeps how it
// went for its tournament. A player opens the room by their account, with no token of it.
describe("tournament rooms", () => {
  const KELTZ: Account = { id: "a", name: "keltz", rating: { rating: 1612, provisional: false } };
  const MIRA: Account = { id: "b", name: "mira", rating: { rating: 1540, provisional: true } };
  const WREN: Account = { id: "c", name: "wren", rating: { rating: 1500, provisional: true } };
  const PAIRED: [string, string] = [KELTZ.id, MIRA.id];
  const NAMED = { id: TOURNAMENT, name: "Weekly Arena" };
  const HELLO: ClientMessage = { type: "hello", token: null };
  const OUTCOME: RatingOutcome = {
    kind: "rated",
    changes: {
      north: {
        before: { rating: 1612, provisional: false },
        after: { rating: 1623, provisional: false },
      },
      south: {
        before: { rating: 1540, provisional: true },
        after: { rating: 1475, provisional: true },
      },
    },
  };

  /**
   * A room as a tournament's wave makes one, with nobody in it yet: North is keltz with TEAM and
   * South mira with OTHER_TEAM, in a rated tournament if `rated`.
   */
  function paired({ rated = false, random = counting() } = {}) {
    const seat = (account: Account, team: Placement[]) => ({
      token: drawToken(),
      team,
      rematch: false,
      account,
    });
    const seats = { north: seat(KELTZ, TEAM), south: seat(MIRA, OTHER_TEAM) };
    return openRoom({
      random,
      made: {
        from: "tournament",
        tournament: { ...NAMED, seats },
        ...(rated && { rated: PAIRED }),
      },
    });
  }

  /** The player opens the room. */
  function arrive(table: ReturnType<typeof paired>, account: Account): Reply {
    const reply = table.room.receive(null, HELLO, account);
    if (reply.seat) table.online.add(reply.seat);
    return reply;
  }

  /** A tournament room where both have arrived and `first` is to move. */
  function playing(first: Side, rated = false) {
    for (const byte of [0, 255]) {
      const table = paired({ rated, random: constant(byte) });
      arrive(table, KELTZ);
      arrive(table, MIRA);
      if (gameOf(table.room).setup.first === first) return table;
    }
    throw new Error(`no game began with ${first} to move`);
  }

  // Plan, test 23.
  it("a tournament room is made with both seats and begins when both arrive", () => {
    const table = paired();
    const { room } = table;
    expect(room.record).toMatchObject({
      from: "tournament",
      tournament: NAMED,
      seats: {
        north: { team: TEAM, account: KELTZ },
        south: { team: OTHER_TEAM, account: MIRA },
      },
      game: null,
    });
    // The seats are the record's own, and not the tournament's twice.
    expect(room.record.tournament).toEqual(NAMED);

    const first = arrive(table, KELTZ);
    expect(first.seat).toBe("north");
    expect(one(toCaller(first), "room")).toMatchObject({
      tournament: NAMED,
      seats: { north: { taken: true, name: "keltz" }, south: { taken: true, name: "mira" } },
    });
    // The same player on a second device is not the other player.
    expect(arrive(table, KELTZ).seat).toBe("north");
    expect(room.record.game).toBeNull();
    expect(room.phase).toBe("waiting");

    const second = arrive(table, MIRA);
    expect(second.seat).toBe("south");
    expect(room.phase).toBe("playing");
    const game = gameOf(room);
    expect(game.setup).toMatchObject({ north: TEAM, south: OTHER_TEAM });
    for (const side of SIDES) {
      expect(ofType(heard(second, side), "sync")[0]).toMatchObject({
        setup: game.setup,
        record: [],
      });
    }
    expect(one(toCaller(second), "room").tournament).toEqual(NAMED);

    // A room no tournament made names none.
    expect(one(toCaller(openRoom().room.connect(null)), "room").tournament).toBeNull();
  });

  // Review: the seats were taken at the pairing, so a player opening the room brings their
  // account as it is now, and a moderator's mute holds in a tournament game too.
  it("a tournament seat takes its account as it is when its player arrives", () => {
    const table = paired();
    const now = { ...KELTZ, name: "renamed", mutedUntil: START + HOUR };
    arrive(table, now);
    arrive(table, MIRA);
    // An unrated room keeps no rating, as a daily room doesn't.
    expect(table.room.record.seats.north?.account).toEqual({
      id: KELTZ.id,
      name: "renamed",
      mutedUntil: START + HOUR,
    });
    const said = table.room.receive("north", { type: "phrase", phrase: "good-game" });
    expect(refusal(said)).toMatchObject({ reason: "muted" });
  });

  // Plan, test 24.
  it("a tournament room nobody completes ends in a minute with who arrived", () => {
    const table = paired();
    const { room, clock } = table;
    arrive(table, KELTZ);
    expect(room.nextWake()).toBe(START + ARRIVAL_MS);
    clock.now = START + ARRIVAL_MS - 1;
    expect(room.wake().expired).toBe(false);
    // The room isn't being deleted yet, so there is nothing to tell.
    expect(room.outcome(false)).toBeNull();

    clock.now = START + ARRIVAL_MS;
    expect(room.wake().expired).toBe(true);
    expect(room.outcome(true)).toMatchObject({ kind: "void", arrived: ["north"] });

    const empty = paired();
    expect(empty.room.nextWake()).toBe(START + ARRIVAL_MS);
    expect(empty.room.outcome(true)).toMatchObject({ kind: "void", arrived: [] });
  });

  // Plan, test 25.
  it("a tournament game's outcome waits for the archive", () => {
    const { room, clock } = playing("south", true);
    expect(room.outcome(false)).toBeNull();
    clock.now = START + 5 * SECOND;
    command(room, "south", { type: "surrender" });
    expect(room.outcome(false)).toBeNull();

    const { id, state } = gameOf(room);
    if (!id) throw new Error("the game has no id");
    room.archived(id, true, OUTCOME);
    const played = {
      kind: "played",
      game: id,
      result: { kind: "win", winner: "north", by: "surrender" },
      turns: state.turn,
      ratings: { north: OUTCOME.changes.north?.after, south: OUTCOME.changes.south?.after },
    };
    expect(room.outcome(false)).toMatchObject(played);
    // The same when the room is deleted an hour later.
    expect(room.outcome(true)).toMatchObject(played);

    const plain = start();
    expect(plain.room.outcome(false)).toBeNull();
    command(plain.room, gameOf(plain.room).state.toMove, { type: "surrender" });
    expect(plain.room.outcome(false)).toBeNull();
    plain.room.archived(gameOf(plain.room).id ?? "");
    expect(plain.room.outcome(false)).toBeNull();
    expect(plain.room.outcome(true)).toBeNull();
    expect(openRoom().room.outcome(true)).toBeNull();
  });

  // Plan, test 26.
  it("a tournament room refuses a stranger and a rematch", () => {
    const waiting = paired();
    const reply = waiting.room.receive(
      null,
      { type: "join", team: TEAM, token: drawToken() },
      WREN,
    );
    expect(reply.seat).toBeNull();
    expect(refusal(reply)).toMatchObject({ reason: "full" });
    // Nor does opening the room seat them, or count as an arrival.
    expect(arrive(waiting, WREN).seat).toBeNull();
    arrive(waiting, KELTZ);
    expect(waiting.room.record.game).toBeNull();
    expect(waiting.room.record.seats).toMatchObject({
      north: { account: { id: KELTZ.id, name: KELTZ.name } },
      south: { account: MIRA },
    });

    const { room } = playing("north");
    command(room, "north", { type: "surrender" });
    const over = structuredClone(gameOf(room));
    for (const side of SIDES) {
      expect(refusal(room.receive(side, { type: "rematch" }))).toMatchObject({ reason: "stale" });
    }
    expect(gameOf(room)).toEqual(over);
  });
});
