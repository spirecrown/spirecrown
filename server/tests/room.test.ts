import { otherSide } from "@spirecrown/engine";
import { describe, expect, it, vi } from "vitest";
import { turnTimeLimit, validateTeam } from "@spirecrown/engine";
import { commitTo, endedCount, replay, rollAt, startedCount } from "@spirecrown/protocol";
import type { Phrase, PlayerCommand } from "@spirecrown/protocol";
import { DUEL, duelRound, lcg, opening, TEAM } from "../../protocol/tests/helpers";
import { logging } from "../src/log";
import { Room } from "../src/room";
import type { Table } from "./helpers";
import {
  command,
  constant,
  ID,
  drawToken,
  drive,
  gameOf,
  HOUR,
  join,
  heard,
  heardBy,
  one,
  ofType,
  openRoom,
  OTHER_TEAM,
  refusal,
  SECOND,
  start,
  START,
  toCaller,
} from "./helpers";

const SIDES = ["north", "south"] as const;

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
    const { room, clock } = openRoom({ from: "lobby" });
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
      { side: "south", target: FCM, kind: "turn", room: ID, deadline },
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
      { side: "south", target: FCM, kind: "hurry", room: ID, deadline },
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
