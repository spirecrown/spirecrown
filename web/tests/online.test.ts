// @vitest-environment jsdom
//
// OnlineGame, the controller between the connection and a Match, from the online plan's interface
// (web/src/online.ts, and createRoom in web/src/rooms.ts):
//   new OnlineGame({ room, team, role, storage, connect, now? })
//   screen, match, status: { connection, attempt, opponentConnected }
//   join(), rematch(), onChange(listener)
//   createRoom(options, fetcher?): Promise<string>
// The games here are real and talk to the server's own Room through a stand-in connection (see
// online-helpers.ts), so the messages are the ones the server on main sends, in its order. Where
// the plan leaves a detail open, the tests fix this much:
//   - The game connects as it is made. A host takes the free seat by itself, with its team; a
//     guest takes it when `join()` is called.
//   - The invite link is the page's origin, then /play?room=<id>; the address given to
//     `connect` ends /api/rooms/<id>?v=<PROTOCOL_VERSION>, the protocol's version. Neither carries the seat token.
//   - A room with no free seat shows a visitor `full` from the room's first message, with no join
//     sent; a join the room refuses as `full` shows it too.
//   - On `expired` and `outdated` the game closes its connection for good.
//   - The words for a command the server refuses are the match's message (`view().message`).
//   - `createRoom` rejects when the server answers anything but 201.
import { apply, createGame } from "@spirecrown/engine";
import type { GameState } from "@spirecrown/engine";
import { PROTOCOL_VERSION, replay } from "@spirecrown/protocol";
import type { Played, SeatView, Setup } from "@spirecrown/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DUEL, TEAM } from "../../protocol/tests/helpers";
import type { Game } from "../../server/src/room";
import { inviteLink, OnlineGame, roomSocket, watchLink } from "../src/online";
import type { Screen } from "../src/online";
import { createRoom, outdatedText, roomFromLink } from "../src/rooms";
import { loadToken } from "../src/seats";
import { requestOf } from "./dom-helpers";
import { fakeStorage, ROOM, START, unitOf } from "./helpers";
import {
  home,
  hosted,
  KELTZ,
  loneLink,
  matchOf,
  MIDDLE,
  MIRA,
  openTable,
  OUTCOME,
  playerOn,
  rematch,
  ratedGame,
  started,
  stepUp,
  strike,
  surrender,
} from "./online-helpers";
import type { Player, Table } from "./online-helpers";

const TAKEN: SeatView = { taken: true, connected: true, rematch: false, name: null, rating: null };
const FREE: SeatView = { taken: false, connected: false, rematch: false, name: null, rating: null };
const SECOND = 1000;
const DAY = 24 * 60 * 60 * SECOND;

/** North steps up, strikes, and passes; South strikes back. Four commands, two of them with a draw. */
function opening(table: Table, north: Player, south: Player): void {
  stepUp(matchOf(north), "north");
  table.settle();
  strike(matchOf(north), MIDDLE, home("south"));
  table.settle();
  matchOf(north).endTurn();
  table.settle();
  strike(matchOf(south), home("south"), MIDDLE);
  table.settle();
}

/** A game played at a table to its end: the opening, and then South surrenders. */
function finished() {
  const seats = started();
  opening(seats.table, seats.host, seats.guest);
  matchOf(seats.guest).surrender();
  seats.table.settle();
  return seats;
}

/** The record with one roll changed by a hair, so little that the game it replays to is the same. */
function withChangedRoll(setup: Setup, record: Played[]): Played[] {
  const same = JSON.stringify(replay(setup, record));
  for (const [at, entry] of record.entries()) {
    for (const [index, roll] of entry.rolls.entries()) {
      for (const nudge of [0.25, -0.25]) {
        const rolls = entry.rolls.map((each, place) => (place === index ? roll + nudge : each));
        const changed = record.map((each, place) => (place === at ? { ...entry, rolls } : each));
        if (JSON.stringify(replay(setup, changed)) === same) return changed;
      }
    }
  }
  throw new Error("no roll in the record could be changed without changing the game");
}

/**
 * A player who is shown a whole game by hand, with this record in place of the room's own, and
 * then the seed. `live` is how the record comes: command by command as the game is played, each
 * with the state it leads to, or all at once, as to a page opened after the end.
 */
function shown(game: Game, record: Played[], live: boolean) {
  const link = loneLink();
  const { game: watched } = playerOn(link, { role: "guest" });
  const { setup, commitment } = game;
  const states: GameState[] = [];
  replay(setup, record, (_before, _entry, applied) => states.push(applied.state));

  link.wire.open();
  link.wire.deliver({
    type: "room",
    phase: live ? "playing" : "over",
    options: { turnTime: "standard" },
    you: "south",
    seats: { north: TAKEN, south: TAKEN },
    push: [],
    watchers: 0,
    delayed: false,
    rated: false,
    listed: false,
    tournament: null,
  });
  if (live) {
    const state = createGame(setup);
    link.wire.deliver({ type: "sync", setup, commitment, record: [], state, timeLeftMs: 300_000 });
    record.forEach((entry, index) => {
      const state = states[index];
      if (!state) throw new Error("the record has more entries than states");
      link.wire.deliver({ type: "played", entry, state, timeLeftMs: 0 });
    });
  } else {
    const { state } = game;
    link.wire.deliver({ type: "sync", setup, commitment, record, state, timeLeftMs: 0 });
  }
  const before = watched.screen;
  link.wire.deliver({ type: "reveal", seed: game.seed });
  return { before, after: watched.screen };
}

const HOW_SHOWN = [
  ["played command by command", true],
  ["sent whole, to a page opened after the end", false],
] as const;

// Arenas plan: "A paired player joins at once, as a host does, and while seated without an
// opponent sees `arriving` instead of `waiting`, which has no invite link."
describe("online: a room the lobby made for two strangers", () => {
  it("online: a paired player joins at once, and while alone sees arriving, with no invite link", () => {
    const table = openTable();
    const paired = table.player({ role: "paired" });
    const screens: Screen[] = [paired.game.screen];
    paired.game.onChange(() => screens.push(paired.game.screen));
    paired.wire.open();
    table.settle();
    expect(paired.wire.sent.map(({ type }) => type)).toEqual(["hello", "join"]);
    expect(paired.game.screen).toEqual({ kind: "arriving", turnTime: "standard" });
    expect([...new Set(screens.map(({ kind }) => kind))]).toEqual(["connecting", "arriving"]);
    expect(screens.some((screen) => "link" in screen)).toBe(false);
  });

  it("online: two paired players both join at once and reach playing", () => {
    const table = openTable();
    const both = [table.player({ role: "paired" }), table.player({ role: "paired" })];
    for (const { wire } of both) wire.open();
    table.settle();
    for (const { game } of both) expect(game.screen).toEqual({ kind: "playing" });
    expect(both.map(({ game }) => game.side).sort()).toEqual(["north", "south"]);
  });

  it("online: role and options are known once the room is heard", () => {
    const table = openTable({ turnTime: "long" });
    const { game, wire } = table.player({ role: "paired" });
    expect(game.role).toBe("paired");
    expect(game.options).toBeNull();
    wire.open();
    table.settle();
    expect(game.options).toEqual({ turnTime: "long" });
  });

  // New opponent seeks the same game again: a rated game's next is rated too.
  it("online: the game to seek again is the room's turn time, rated if the room is", () => {
    const table = openTable({ turnTime: "long" });
    const { game, wire } = table.player({ role: "paired" });
    expect(game.seek).toBeNull();
    wire.open();
    table.settle();
    expect(game.seek).toEqual({ turnTime: "long", rated: false });
    expect(ratedGame().north.game.seek).toEqual({ turnTime: "standard", rated: true });
  });

  it("online: a paired room that expires before the game shows expired with no match", () => {
    const link = loneLink();
    const { game } = playerOn(link, { role: "paired" });
    link.wire.open();
    link.wire.deliver({ type: "refused", reason: "no-room" });
    expect(game.screen).toEqual({ kind: "expired" });
    expect(game.match).toBeNull();
  });

  // Review: a daily arena gone before its sitter came showed the live no-show, and the arenas
  // pressed Quick game again by themselves. Daily games plan: "the sitter's page shows 'This game
  // was called off before it began.'"
  it("online: a daily arena gone before its sitter came was called off", () => {
    const link = loneLink();
    const { game } = playerOn(link, { role: "paired", dailyArena: true });
    link.wire.open();
    link.wire.deliver({ type: "refused", reason: "no-room" });
    expect(game.screen).toEqual({ kind: "cancelled" });
    expect(link.wire.closed).toBe(true);
  });
});

describe("online: taking a seat", () => {
  // Tests (row 2), online: "The host's screen goes connecting, waiting, playing".
  it("online: the host's screen goes connecting, waiting, playing", () => {
    const table = openTable();
    const host = table.player({ role: "host" });
    const heard = vi.fn();
    host.game.onChange(heard);
    expect(host.game.screen).toEqual({ kind: "connecting" });
    expect(host.game.match).toBeNull();

    host.wire.open();
    table.settle();
    // The host chose its team in the dialog, so it takes the first seat without being asked.
    expect(host.wire.sent).toEqual([
      { type: "hello", token: null },
      // Corrected in review: the join carries the seat token the player drew and kept.
      { type: "join", team: DUEL, token: loadToken(host.storage, ROOM) },
    ]);
    expect(host.game.screen).toMatchObject({ kind: "waiting", turnTime: "standard" });
    expect(host.game.match).toBeNull();
    expect(loadToken(host.storage, ROOM)).toBe(table.room.record.seats.north?.token);
    expect(heard).toHaveBeenCalled();
    heard.mockClear();

    const guest = table.player({ role: "guest" });
    guest.wire.open();
    table.settle();
    expect(host.game.screen).toMatchObject({ kind: "waiting" });
    guest.game.join();
    table.settle();
    expect(host.game.screen).toEqual({ kind: "playing" });
    expect(matchOf(host).state).toEqual(table.game.state);
    expect(heard).toHaveBeenCalled();
  });

  // Decision, invite link: "`/play?room=k7m2q9xr4t`", and "The token goes in the first
  // WebSocket message, never in a URL." The invite shows the turn time (Decision, Long turns).
  it("online: the waiting screen's link is this page with the room in it, and no address carries the seat token", () => {
    const { table, host } = hosted({ turnTime: "long" });
    const { screen } = host.game;
    if (screen.kind !== "waiting") throw new Error(`the host's screen is ${screen.kind}`);
    expect(screen.turnTime).toBe("long");
    expect(screen.link).toBe(`${location.origin}/play?room=${ROOM}`);

    const address = new URL(host.wire.options.url, location.href);
    expect(address.pathname).toBe(`/api/rooms/${ROOM}`);
    // The app-release plan: every API address carries the protocol's version.
    expect(address.search).toBe(`?v=${PROTOCOL_VERSION}`);
    expect(address.hash).toBe("");

    const token = table.room.record.seats.north?.token;
    if (!token) throw new Error("the host has no seat");
    expect(`${screen.link} ${host.wire.options.url}`).not.toContain(token);
  });

  // Tests (row 2), online: "a guest's goes connecting, join, playing, and its token is saved".
  it("online: a guest's screen goes connecting, join, playing, and its token is saved", () => {
    const { table, host } = hosted({ turnTime: "long" });
    const guest = table.player({ role: "guest", team: TEAM });
    expect(guest.game.screen).toEqual({ kind: "connecting" });

    guest.wire.open();
    table.settle();
    expect(guest.game.screen).toEqual({ kind: "join", turnTime: "long" });
    // A guest takes no seat until it asks.
    expect(guest.wire.sent).toEqual([{ type: "hello", token: null }]);
    expect(loadToken(guest.storage, ROOM)).toBeNull();

    guest.game.join();
    table.settle();
    // Corrected in review: the join carries the seat token the player drew and kept.
    expect(guest.wire.sent.at(-1)).toEqual({
      type: "join",
      team: TEAM,
      token: loadToken(guest.storage, ROOM),
    });
    expect(guest.game.screen).toEqual({ kind: "playing" });
    expect(matchOf(guest).state).toEqual(table.game.state);
    const token = table.room.record.seats.south?.token;
    expect(token).toBeTruthy();
    expect(loadToken(guest.storage, ROOM)).toBe(token);

    // The first to join is North and the second South: each screen is locked on the other's turn.
    const { toMove } = table.game.state;
    expect(matchOf(host).locked).toBe(toMove !== "north");
    expect(matchOf(guest).locked).toBe(toMove !== "south");
  });

  // Tests (row 2), online: "`refused no-room` shows `expired`". When it fails: "A link for a
  // room that expired or never existed". Interface: close() "stops for good (room gone, ...)".
  it("online: refused no-room shows expired, and the connection is closed for good", () => {
    const link = loneLink();
    const visitor = playerOn(link, { role: "guest" });
    link.wire.open();
    expect(link.wire.sent).toEqual([{ type: "hello", token: null }]);
    link.wire.deliver({ type: "refused", reason: "no-room" });
    expect(visitor.game.screen).toEqual({ kind: "expired" });
    expect(visitor.game.match).toBeNull();
    expect(link.wire.closed).toBe(true);
  });

  // Tests (row 2), online: "`full` shows `full`".
  it("online: a join the room refuses as full shows full", () => {
    const link = loneLink();
    const visitor = playerOn(link, { role: "guest" });
    link.wire.open();
    link.wire.deliver({
      type: "room",
      phase: "waiting",
      options: { turnTime: "standard" },
      you: null,
      seats: { north: TAKEN, south: FREE },
      push: [],
      watchers: 0,
      delayed: false,
      rated: false,
      listed: false,
      tournament: null,
    });
    expect(visitor.game.screen).toEqual({ kind: "join", turnTime: "standard" });

    // Someone else took the seat first.
    visitor.game.join();
    link.wire.deliver({ type: "refused", reason: "full" });
    expect(visitor.game.screen).toEqual({ kind: "full" });
  });

  // Decision: "A third person opening a full room is told "This game already has two players.""
  it("online: a third visitor to a room in play sees full, and never asks for a seat", () => {
    const { table } = started();
    const third = table.player({ role: "guest" });
    third.wire.open();
    table.settle();
    expect(third.game.screen).toEqual({ kind: "full" });
    expect(third.game.match).toBeNull();
    expect(third.wire.sent).toEqual([{ type: "hello", token: null }]);
  });
});

describe("online: playing", () => {
  // Rust-engine plan, Decisions: "the online client replays every server command through its own
  // engine and compares states", and "States are bit-identical everywhere the engine runs".
  // Online plan, Decision: the client "checks it reached the same state".
  it("online: every state the room sends agrees with the game's own replay, so both screens stay in play and in step", () => {
    const { table, host, guest } = started();
    opening(table, host, guest);

    const { record, state } = table.game;
    expect(record.map((entry) => entry.by)).toEqual(["north", "north", "north", "south"]);
    expect(record.filter((entry) => entry.rolls.length > 0)).toHaveLength(2);
    for (const player of [host, guest]) {
      expect(player.game.screen).toEqual({ kind: "playing" });
      expect(matchOf(player).state).toEqual(state);
      expect(matchOf(player).waiting).toBe(false);
      expect(player.wire.closed).toBe(false);
    }
    expect(matchOf(guest).log).toEqual(matchOf(host).log);
    expect(matchOf(host).log.length).toBeGreaterThan(4);

    // Each command went up with the length of the record its sender had seen.
    const commands = (player: Player) =>
      player.wire.sent.flatMap((message) => (message.type === "command" ? [message.at] : []));
    expect(commands(host)).toEqual([0, 1, 2]);
    expect(commands(guest)).toEqual([3]);
  });

  // Tests (row 2), online: "A `played` state that differs from the replay shows `outdated`."
  // Decision: "on a mismatch it adopts the server's state and asks for a reload".
  it("online: a played state that differs from the replay shows outdated, adopts the server's state, and closes the connection", () => {
    const { table, guest } = started();
    const command = { type: "move", unit: "n1", to: MIDDLE } as const;
    const entry: Played = { by: "north", command, rolls: [] };
    // What a server with other rules would send: the same move, and a unit one hit point down.
    const theirs = structuredClone(apply(table.game.state, command).state);
    unitOf(theirs, "s1").hp -= 1;

    guest.wire.deliver({ type: "played", entry, state: theirs, timeLeftMs: 290 * SECOND });
    expect(guest.game.screen).toEqual({ kind: "outdated" });
    expect(guest.game.match?.state).toEqual(theirs);
    expect(guest.wire.closed).toBe(true);
  });

  // When it fails: "A command the server refuses (a race with the timer): the message names why,
  // for example "Your turn's time ran out before that arrived.""
  it("online: a command that loses the race with the timer is refused, and the message says so", () => {
    const { table, host } = started();
    stepUp(matchOf(host), "north");
    table.settle();

    // The turn's 300 seconds and the 1-second grace pass before the next command arrives.
    table.clock.now += 302 * SECOND;
    strike(matchOf(host), MIDDLE, home("south"));
    expect(matchOf(host).waiting).toBe(true);
    table.settle();

    expect(table.game.record.map((entry) => entry.by)).toEqual(["north", "clock"]);
    expect(matchOf(host).waiting).toBe(false);
    expect(matchOf(host).state).toEqual(table.game.state);
    expect(matchOf(host).state.toMove).toBe("south");
    expect(matchOf(host).view().message).toBe("Your turn's time ran out before that arrived.");
    expect(host.game.screen).toEqual({ kind: "playing" });
  });

  // When it fails: "If their turn runs out, the log says "North ran out of time (rule 3.17)." as
  // in local play." Decision: a player not back when their turn runs out "loses by rule 3.17".
  it("online: a turn that runs out while its player is away is logged as in local play, and ends the game", () => {
    const { table, host, guest } = started();
    host.wire.drop();
    table.clock.now += 301 * SECOND + 1;
    table.wake();

    expect(matchOf(guest).log).toContain("North ran out of time (rule 3.17).");
    expect(matchOf(guest).state.result).toEqual({ kind: "win", winner: "south", by: "surrender" });
    expect(guest.game.screen).toEqual({ kind: "over", diceChecked: true });

    host.wire.open();
    table.settle();
    expect(matchOf(host).log).toEqual(matchOf(guest).log);
    expect(host.game.screen).toEqual({ kind: "over", diceChecked: true });
  });
});

describe("online: coming back", () => {
  // Tests (row 2), online: "On reconnection the saved token is sent and `sync` rebuilds the
  // game." When it fails: "the game resumes where the server is, with the log rebuilt".
  it("online: on reconnection the saved token is sent, and sync rebuilds the game and its log", () => {
    const { table, host, guest } = started();
    stepUp(matchOf(host), "north");
    table.settle();

    guest.wire.drop();
    strike(matchOf(host), MIDDLE, home("south"));
    table.settle();
    matchOf(host).endTurn();
    table.settle();
    // The guest missed two commands.
    expect(matchOf(guest).state).not.toEqual(table.game.state);

    guest.wire.open();
    table.settle();
    const token = table.room.record.seats.south?.token;
    expect(token).toBeTruthy();
    expect(guest.wire.sent.filter((message) => message.type === "hello")).toEqual([
      { type: "hello", token: null },
      { type: "hello", token },
    ]);
    expect(guest.game.screen).toEqual({ kind: "playing" });
    expect(matchOf(guest).state).toEqual(table.game.state);
    expect(matchOf(guest).log).toEqual(matchOf(host).log);

    // It is South's turn, and the rebuilt game plays on from the record's length.
    strike(matchOf(guest), home("south"), MIDDLE);
    table.settle();
    expect(guest.wire.sent.at(-1)).toMatchObject({ type: "command", at: 3 });
    expect(table.game.record).toHaveLength(4);
    expect(matchOf(host).state).toEqual(table.game.state);
    expect(matchOf(guest).state).toEqual(table.game.state);
  });

  // When it fails: "A reload mid-game resumes it." Decision: "The seat is reclaimed with a secret
  // seat token kept in `localStorage`, so a reload or a browser restart resumes the game."
  it("online: a reload mid-game resumes it, with no join screen", () => {
    const { table, host, guest } = started();
    opening(table, host, guest);

    // The page is opened again: a new game object, the same storage.
    const again = table.player({ role: "guest", storage: guest.storage });
    again.wire.open();
    table.settle();
    expect(again.wire.sent).toEqual([
      { type: "hello", token: table.room.record.seats.south?.token },
    ]);
    expect(again.game.screen).toEqual({ kind: "playing" });
    expect(matchOf(again).state).toEqual(table.game.state);
    expect(matchOf(again).log).toEqual(matchOf(host).log);
    expect(matchOf(again).locked).toBe(table.game.state.toMove !== "south");
  });

  // Found in the browser walk-through: the room message comes before the sync, so a reload
  // briefly looked like the waiting screen, and the lobby then said "Your opponent joined".
  it("online: a reload mid-game goes from connecting straight to playing, never through waiting or join", () => {
    const { table, guest } = started();
    const again = table.player({ role: "guest", storage: guest.storage });
    const screens = [again.game.screen.kind];
    again.game.onChange(() => void screens.push(again.game.screen.kind));
    again.wire.open();
    table.settle();
    expect(new Set(screens)).toEqual(new Set(["connecting", "playing"]));
  });

  it("online: as the game begins, the host goes from waiting and the guest from join straight to playing", () => {
    const { table, host } = hosted();
    const guest = table.player({ role: "guest" });
    guest.wire.open();
    table.settle();
    const screens = { host: [host.game.screen.kind], guest: [guest.game.screen.kind] };
    host.game.onChange(() => void screens.host.push(host.game.screen.kind));
    guest.game.onChange(() => void screens.guest.push(guest.game.screen.kind));
    guest.game.join();
    table.settle();
    expect(new Set(screens.host)).toEqual(new Set(["waiting", "playing"]));
    expect(new Set(screens.guest)).toEqual(new Set(["join", "playing"]));
  });

  // Tests (row 2), online: "An opponent's disconnection shows in `status`." Decision: "A
  // dropped connection is not leaving."
  it("online: an opponent's disconnection, and their return, show in status", () => {
    const { table, host, guest } = started();
    const heard = vi.fn();
    host.game.onChange(heard);
    expect(host.game.status).toMatchObject({ connection: "open", opponentConnected: true });

    guest.wire.drop(2);
    expect(host.game.status).toMatchObject({ connection: "open", opponentConnected: false });
    expect(heard).toHaveBeenCalled();
    // The game goes on: the seat stays the guest's.
    expect(host.game.screen).toEqual({ kind: "playing" });
    expect(guest.game.status).toMatchObject({ connection: "reconnecting", attempt: 2 });

    guest.wire.open();
    table.settle();
    expect(host.game.status).toMatchObject({ connection: "open", opponentConnected: true });
    expect(guest.game.status).toMatchObject({ connection: "open", opponentConnected: true });
  });
});

describe("online: the end of a game", () => {
  // Tests (row 2), online: "`reveal` with the true seed reports the dice checked".
  it("online: at the end, reveal with the true seed reports the dice checked on both screens", () => {
    const { table, host, guest } = finished();
    expect(table.game.record.some((entry) => entry.rolls.length > 0)).toBe(true);
    expect(table.game.state.result).toEqual({ kind: "win", winner: "north", by: "surrender" });
    for (const player of [host, guest]) {
      expect(player.game.screen).toEqual({ kind: "over", diceChecked: true });
      expect(matchOf(player).state).toEqual(table.game.state);
    }
  });

  it.each(HOW_SHOWN)(
    "online: a true record %s is not checked until the seed is revealed, and then it passes",
    (_how, live) => {
      const { table } = finished();
      const { before, after } = shown(table.game, table.game.record, live);
      expect(before).toEqual({ kind: "over", diceChecked: null });
      expect(after).toEqual({ kind: "over", diceChecked: true });
    },
  );

  // Tests (row 2), online: "a changed roll reports them failed".
  it.each(HOW_SHOWN)(
    "online: reveal over a record with one roll changed, %s, reports the dice failed",
    (_how, live) => {
      const { table } = finished();
      const { setup, record } = table.game;
      const changed = withChangedRoll(setup, record);
      // The game it replays to is the same, so only the dice check can tell.
      expect(replay(setup, changed)).toEqual(table.game.state);

      const { after } = shown(table.game, changed, live);
      expect(after).toEqual({ kind: "over", diceChecked: false });
    },
  );

  // Replays plan, test 12: "through the existing fake connection, before `reveal` null; after it
  // `{ seed, commitment }` as sent; after a rematch's `sync`, null."
  it("online: revealed is null until the seed comes, then gives the seed and the commitment, until the next game", () => {
    const { table, host, guest } = started();
    opening(table, host, guest);
    expect(host.game.revealed).toBeNull();
    matchOf(guest).surrender();
    table.settle();
    const ended = table.game;
    for (const player of [host, guest]) {
      expect(player.game.revealed).toEqual({ seed: ended.seed, commitment: ended.commitment });
    }

    // A page opened after the end is sent the game first and the seed after it.
    const link = loneLink();
    const { game: late } = playerOn(link, { role: "guest" });
    const { setup, commitment, record, state, seed } = ended;
    link.wire.open();
    link.wire.deliver({
      type: "room",
      phase: "over",
      options: { turnTime: "standard" },
      you: "south",
      seats: { north: TAKEN, south: TAKEN },
      push: [],
      watchers: 0,
      delayed: false,
      rated: false,
      listed: false,
      tournament: null,
    });
    link.wire.deliver({ type: "sync", setup, commitment, record, state, timeLeftMs: 0 });
    expect(late.screen).toEqual({ kind: "over", diceChecked: null });
    expect(late.revealed).toBeNull();
    link.wire.deliver({ type: "reveal", seed });
    expect(late.revealed).toEqual({ seed, commitment });

    host.game.rematch();
    table.settle();
    guest.game.rematch();
    table.settle();
    expect(table.game.commitment).not.toBe(ended.commitment);
    for (const player of [host, guest]) {
      expect(player.game.screen).toEqual({ kind: "playing" });
      expect(player.game.revealed).toBeNull();
    }
  });

  // Decision, Rematch: "when both players ask, a new game starts with the same teams, sides
  // swapped, a new seed, and a new first player."
  it("online: when both ask for a rematch, a new game starts with the sides swapped", () => {
    const { table, host, guest } = finished();
    const ended = table.game;

    host.game.rematch();
    table.settle();
    expect(host.wire.sent.at(-1)).toEqual({ type: "rematch" });
    expect(host.game.screen).toMatchObject({ kind: "over" });
    expect(guest.game.screen).toMatchObject({ kind: "over" });

    guest.game.rematch();
    table.settle();
    expect(table.game.seed).not.toBe(ended.seed);
    for (const player of [host, guest]) {
      expect(player.game.screen).toEqual({ kind: "playing" });
      expect(matchOf(player).state).toEqual(table.game.state);
      expect(matchOf(player).log).toEqual([]);
    }
    // North moves first again at this table, and North is now the guest.
    expect(table.game.state.toMove).toBe("north");
    expect(matchOf(host).locked).toBe(true);
    expect(matchOf(guest).locked).toBe(false);

    stepUp(matchOf(guest), "north");
    table.settle();
    expect(table.game.record).toHaveLength(1);
    expect(matchOf(host).state).toEqual(table.game.state);
    expect(matchOf(guest).state).toEqual(table.game.state);
  });

  // Game archive plan, test 58: the room says the game is in the archive, at /g/<game>, to the
  // seats and the spectators, and to a page that connects after; the next game has no page yet.
  it("archived sets the game's id, and a rematch clears it", () => {
    const { table, host, guest } = finished();
    const watcher = table.watcher();
    const pages = [host, guest, watcher];
    for (const page of pages) expect(page.game.archived).toBeNull();

    const changed = vi.fn();
    host.game.onChange(changed);
    const { id } = table.game;
    table.archive();
    for (const page of pages) expect(page.game.archived).toBe(id);
    expect(changed).toHaveBeenCalled();
    expect(table.watcher().game.archived).toBe(id);
    expect(host.game.screen).toMatchObject({ kind: "over" });

    host.game.rematch();
    guest.game.rematch();
    table.settle();
    expect(table.game.id).not.toBe(id);
    for (const page of pages) expect(page.game.archived).toBeNull();
  });

  // Ratings plan, test 51: the room says whether the game is rated and each seat's rating, and
  // archived says what the game made of the ratings; the next game has no outcome yet.
  it("the room's rated mark, the seats' ratings, and archived's outcome reach the game, and a rematch clears the outcome", () => {
    const { table, north, south } = ratedGame();
    const pages = [north, south, table.watcher()];
    for (const page of pages) {
      expect(page.game.rated).toBe(true);
      expect(page.game.ratings).toEqual({ north: KELTZ.rating, south: MIRA.rating });
      expect(page.game.ratingOutcome).toBeNull();
    }

    matchOf(south).surrender();
    table.settle();
    for (const page of pages) expect(page.game.ratingOutcome).toBeNull();
    const changed = vi.fn();
    north.game.onChange(changed);
    const { id } = table.game;
    table.archive(OUTCOME);
    for (const page of pages) {
      expect(page.game.archived).toBe(id);
      expect(page.game.ratingOutcome).toEqual(OUTCOME);
    }
    expect(changed).toHaveBeenCalled();
    expect(table.watcher().game.ratingOutcome).toEqual(OUTCOME);

    // The rematch swaps the sides, and is rated too.
    north.game.rematch();
    south.game.rematch();
    table.settle();
    for (const page of pages) {
      expect(page.game.ratingOutcome).toBeNull();
      expect(page.game.rated).toBe(true);
      expect(page.game.ratings).toEqual({ north: MIRA.rating, south: KELTZ.rating });
    }

    // A casual game is not rated, shows no rating, and its archived brings no outcome.
    const casual = finished();
    casual.table.archive();
    for (const page of [casual.host, casual.guest, casual.table.watcher()]) {
      expect(page.game.rated).toBe(false);
      expect(page.game.ratings).toEqual({ north: null, south: null });
      expect(page.game.archived).toBe(casual.table.game.id);
      expect(page.game.ratingOutcome).toBeNull();
    }
    const unmoved = { kind: "unrated", why: "unmoved" } as const;
    const again = ratedGame();
    matchOf(again.north).surrender();
    again.table.settle();
    again.table.archive(unmoved);
    expect(again.south.game.ratingOutcome).toEqual(unmoved);
  });

  // Ratings plan, test 52: someone else who opens a rated room's link and tries to join.
  it("rated-seat has its words", () => {
    const table = openTable({ rated: [KELTZ.id, MIRA.id] });
    for (const account of [null, { id: "c", name: "wren" }]) {
      const stranger = table.player({ role: "guest" });
      stranger.wire.account = account;
      stranger.wire.open();
      table.settle();
      stranger.game.join();
      table.settle();
      expect(stranger.game.problem).toBe(
        "This rated game is only for the two signed-in players the arenas paired.",
      );
      expect(stranger.game.joining).toBe(false);
    }
    expect(table.room.record.seats).toEqual({});
  });
});

describe("online: createRoom", () => {
  type Fetch = (...call: Parameters<typeof fetch>) => Promise<Response>;

  // Interface: "createRoom(options: RoomOptions, fetcher?: typeof fetch): Promise<string>". The
  // server on main: `POST /api/rooms` with a JSON body answers 201 { room }, and refuses a body
  // that isn't sent as application/json.
  it("online: createRoom posts the options as JSON to /api/rooms on this site and gives the room's id", async () => {
    const fetcher = vi.fn<Fetch>(async () => Response.json({ room: ROOM }, { status: 201 }));
    await expect(createRoom({ turnTime: "long" }, fetcher)).resolves.toBe(ROOM);

    expect(fetcher).toHaveBeenCalledOnce();
    const [call] = fetcher.mock.calls;
    if (!call) throw new Error("no request");
    const request = requestOf(call);
    expect(request.method).toBe("POST");
    expect(new URL(request.url).origin).toBe(location.origin);
    expect(new URL(request.url).pathname).toBe("/api/rooms");
    expect(request.headers.get("content-type")).toMatch(/^application\/json\b/);
    expect(JSON.parse(await request.text())).toEqual({ turnTime: "long" });
  });

  it("online: createRoom rejects when the server refuses, as past the creation limit", async () => {
    const fetcher = vi.fn<Fetch>(
      async () => new Response("Too many new rooms; try again in a minute.", { status: 429 }),
    );
    await expect(createRoom({ turnTime: "standard" }, fetcher)).rejects.toThrow();
  });
});

// The desktop app serves the pages from its own origin, which no friend can open and the game
// server doesn't run on, so online play and the invite link go through the site.
describe("online: in the desktop app", () => {
  type Fetch = (...call: Parameters<typeof fetch>) => Promise<Response>;

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(["tauri://localhost/play.html", "http://tauri.localhost/play.html"])(
    "online: from %s the invite link, the socket, and new rooms are on spirecrown.com, and a watch link stays in the app",
    async (address) => {
      vi.stubGlobal("location", new URL(address));
      expect(inviteLink(ROOM)).toBe(`https://spirecrown.com/play?room=${ROOM}`);
      expect(watchLink(ROOM)).toBe(`/play?watch=${ROOM}`);
      expect(roomSocket(ROOM)).toBe(`wss://spirecrown.com/api/rooms/${ROOM}?v=${PROTOCOL_VERSION}`);

      const fetcher = vi.fn<Fetch>(async () => Response.json({ room: ROOM }, { status: 201 }));
      await expect(createRoom({ turnTime: "standard" }, fetcher)).resolves.toBe(ROOM);
      const [call] = fetcher.mock.calls;
      if (!call) throw new Error("no request");
      expect(requestOf(call).url).toBe(`https://spirecrown.com/api/rooms?v=${PROTOCOL_VERSION}`);
    },
  );
});

describe("online: what the build decided where the plan left a gap", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The guest picks their team on the join screen, so join() takes it.
  it("online: a guest joins with the team they chose on the join screen", () => {
    const { table } = hosted();
    const guest = table.player({ role: "guest", team: DUEL });
    guest.wire.open();
    table.settle();
    guest.game.join(TEAM);
    table.settle();
    // Corrected in review: the join carries the seat token the player drew and kept.
    expect(guest.wire.sent.at(-1)).toEqual({
      type: "join",
      team: TEAM,
      token: loadToken(guest.storage, ROOM),
    });
    expect(table.room.record.seats.south?.team).toEqual(TEAM);
    expect(table.game.setup.south).toEqual(TEAM);
  });

  // The lobby says "You are North. South moves first.", so the game exposes both.
  it("online: each player's side, and the side drawn to move first, are known once the game begins", () => {
    const { table, host } = hosted({ first: "south" });
    expect(host.game.side).toBe("north");
    expect(host.game.first).toBeNull();

    const guest = table.player({ role: "guest" });
    guest.wire.open();
    table.settle();
    expect(guest.game.side).toBeNull();
    guest.game.join();
    table.settle();
    expect([host.game.side, guest.game.side]).toEqual(["north", "south"]);
    expect([host.game.first, guest.game.first]).toEqual(["south", "south"]);
  });

  // The result dialog says "Waiting for North to accept", so the game exposes who has asked.
  it("online: who has asked for a rematch shows on both screens", () => {
    const { table, host, guest } = started();
    matchOf(guest).surrender();
    table.settle();
    expect(host.game.rematches).toEqual({ you: false, opponent: false });

    host.game.rematch();
    table.settle();
    expect(host.game.rematches).toEqual({ you: true, opponent: false });
    expect(guest.game.rematches).toEqual({ you: false, opponent: true });
  });

  // A newer connection took the seat (close code 4000): the game says so and stops.
  it("online: when another tab takes the seat, the screen says replaced and later messages are ignored", () => {
    const { table, host, guest } = started({ first: "south" });
    host.wire.status("replaced");
    expect(host.game.screen).toEqual({ kind: "replaced" });
    const before = matchOf(host).state;

    stepUp(matchOf(guest), "south");
    table.settle();
    expect(table.game.record).toHaveLength(1);
    expect(host.game.screen).toEqual({ kind: "replaced" });
    expect(matchOf(host).state).toBe(before);
  });

  // Found in the browser walk-through: a replaced tab still offered Move, Face, and Surrender.
  it("online: once the seat is taken elsewhere, the match here takes no input, even on its own turn", () => {
    const { host } = started();
    expect(matchOf(host).locked).toBe(false);
    host.wire.status("replaced");
    expect(matchOf(host).locked).toBe(true);
    matchOf(host).surrender();
    expect(host.wire.sent.filter((message) => message.type === "command")).toEqual([]);
  });

  it.each([
    ["https:", `wss://spirecrown.com/api/rooms/k7m2q9xr4t?v=${PROTOCOL_VERSION}`],
    ["http:", `ws://spirecrown.com/api/rooms/k7m2q9xr4t?v=${PROTOCOL_VERSION}`],
  ])("online: on an %s page the room's socket is %s", (protocol, address) => {
    vi.stubGlobal("location", new URL(`${protocol}//spirecrown.com/play.html?room=${ROOM}`));
    expect(roomSocket(ROOM)).toBe(address);
  });
});

// The reviews of the build: each test is a case a reviewer reproduced.
describe("online: what the reviews found", () => {
  it("online: a host whose join was answered on a socket that dropped keeps the one seat it took", () => {
    const table = openTable();
    const host = table.player({ role: "host" });
    host.wire.open();
    // Only the answer to the hello arrives; the join's is lost with the socket.
    const deliver = host.wire.deliver.bind(host.wire);
    host.wire.deliver = (message) => {
      if (message.type === "room" && !message.you) deliver(message);
    };
    table.settle();
    host.wire.deliver = deliver;
    host.wire.drop();
    host.wire.open();
    table.settle();
    expect(Object.keys(table.room.record.seats)).toEqual(["north"]);
    expect(host.game.side).toBe("north");
    expect(host.game.screen.kind).toBe("waiting");

    const guest = table.player({ role: "guest" });
    guest.wire.open();
    table.settle();
    guest.game.join();
    table.settle();
    expect(guest.game.screen.kind).toBe("playing");
  });

  it("online: a guest whose join was answered on a socket that dropped plays the seat it took", () => {
    const { table, host } = hosted();
    const guest = table.player({ role: "guest" });
    guest.wire.open();
    table.settle();
    const deliver = guest.wire.deliver.bind(guest.wire);
    guest.wire.deliver = () => undefined;
    guest.game.join();
    table.settle();
    guest.wire.deliver = deliver;
    guest.wire.drop();
    guest.wire.open();
    table.settle();
    expect(guest.game.screen.kind).toBe("playing");
    expect(guest.game.side).toBe("south");
    expect(host.game.status.opponentConnected).toBe(true);
  });

  it("online: a join asked for while offline is sent once the room is heard again", () => {
    const { table } = hosted();
    const guest = table.player({ role: "guest" });
    guest.wire.open();
    table.settle();
    guest.wire.drop();
    guest.game.join();
    expect(guest.game.joining).toBe(true);
    expect(guest.wire.sent.filter((message) => message.type === "join")).toEqual([]);
    guest.wire.open();
    table.settle();
    expect(guest.game.joining).toBe(false);
    expect(guest.game.screen.kind).toBe("playing");
  });

  it("online: a timeout played as the player comes back, before the game is sent, doesn't put the page out of date", () => {
    const { table, host, guest } = started();
    guest.wire.drop();
    stepUp(matchOf(host), "north");
    table.settle();
    table.clock.now = table.game.deadline + SECOND + 1;
    // The room's own timeout, sent as the room hears the hello, and before the sync it is in.
    guest.wire.open();
    guest.wire.deliver({
      type: "played",
      entry: { by: "clock", command: { type: "timeout" }, rolls: [] },
      state: table.game.state,
      timeLeftMs: 0,
    });
    table.settle();
    expect(guest.game.screen.kind).toBe("playing");
    expect(guest.wire.closed).toBe(false);
    expect(matchOf(guest).state).toEqual(table.game.state);
    expect(host.game.screen.kind).toBe("playing");
  });

  it("online: Rematch counts as asked at once, sends once, and goes when the connection is back", () => {
    const { table, host, guest } = started();
    matchOf(guest).surrender();
    table.settle();
    host.wire.drop();
    host.game.rematch();
    host.game.rematch();
    expect(host.game.rematches.you).toBe(true);
    expect(host.wire.sent.filter((message) => message.type === "rematch")).toEqual([]);
    host.wire.open();
    table.settle();
    expect(host.wire.sent.filter((message) => message.type === "rematch")).toHaveLength(1);
    expect(guest.game.rematches.opponent).toBe(true);
    guest.game.rematch();
    table.settle();
    expect(host.game.screen.kind).toBe("playing");
    expect(host.game.rematches).toEqual({ you: false, opponent: false });
  });

  it("online: a rematch overtaken by the new game it asked for is dropped without a word", () => {
    const { table, host, guest } = started();
    matchOf(guest).surrender();
    table.settle();
    host.game.rematch();
    table.settle();
    // Sent twice, as a reconnection might: the second reaches the room after the game began.
    guest.wire.say({ type: "rematch" });
    guest.game.rematch();
    table.settle();
    expect(guest.game.screen.kind).toBe("playing");
    expect(matchOf(guest).view().message).toBeNull();
  });

  it("online: a surrender overtaken by the opponent's command is sent again, and ends the game", () => {
    const { table, host, guest } = started();
    stepUp(matchOf(host), "north");
    matchOf(guest).surrender();
    table.settle();
    expect(table.game.state.result).toMatchObject({ kind: "win", winner: "north" });
    expect(matchOf(guest).state.result).toMatchObject({ kind: "win", winner: "north" });
    expect(matchOf(guest).waiting).toBe(false);
  });

  it("online: a join refused for its team says so on the join screen, and Join can be pressed again", () => {
    const { table } = hosted();
    const guest = table.player({ role: "guest" });
    guest.wire.open();
    table.settle();
    guest.game.join([]);
    table.settle();
    expect(guest.game.screen.kind).toBe("join");
    expect(guest.game.joining).toBe(false);
    expect(guest.game.problem).toMatch(
      /^Your team breaks rules? [\d., ]+, so the server refused it\. Choose another\.$/,
    );
    guest.game.join(TEAM);
    expect(guest.game.problem).toBeNull();
    table.settle();
    expect(guest.game.screen.kind).toBe("playing");
  });
});

// The app-release plan: every online request carries the protocol's version, and a server that no
// longer serves it says so, which the page turns into words for the site or the app.
describe("online: the protocol's version", () => {
  type Fetch = (...call: Parameters<typeof fetch>) => Promise<Response>;

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("online: every API address carries the protocol version", async () => {
    for (const page of ["https://spirecrown.com/play.html", "tauri://localhost/play.html"]) {
      vi.stubGlobal("location", new URL(page));
      expect(roomSocket(ROOM).endsWith(`/api/rooms/${ROOM}?v=${PROTOCOL_VERSION}`), page).toBe(
        true,
      );
      const fetcher = vi.fn<Fetch>(async () => Response.json({ room: ROOM }, { status: 201 }));
      await createRoom({ turnTime: "standard" }, fetcher);
      const [call] = fetcher.mock.calls;
      if (!call) throw new Error("no request");
      expect(requestOf(call).url).toBe(`https://spirecrown.com/api/rooms?v=${PROTOCOL_VERSION}`);
      expect(new URL(inviteLink(ROOM)).searchParams.has("v")).toBe(false);
    }
  });

  it("online: a 410 on creation says to update", async () => {
    const gone = vi.fn<Fetch>(async () => new Response("out of date", { status: 410 }));
    vi.stubGlobal("location", new URL("https://spirecrown.com/play.html"));
    await expect(createRoom({ turnTime: "standard" }, gone)).rejects.toThrow(
      "Spirecrown has been updated. Reload the page to play online.",
    );
    vi.stubGlobal("location", new URL("tauri://localhost/play.html"));
    await expect(createRoom({ turnTime: "standard" }, gone)).rejects.toThrow(
      "This copy of Spirecrown is too old to play online. Quit Spirecrown and open it again to install the update.",
    );
    expect(outdatedText("desktop")).toBe(
      "This copy of Spirecrown is too old to play online. Quit Spirecrown and open it again to install the update.",
    );
  });

  it("online: a socket closed as out of date shows outdated, and the match takes no input", () => {
    const { host } = started();
    host.wire.status("outdated");
    expect(host.game.screen).toEqual({ kind: "outdated" });
    expect(matchOf(host).locked).toBe(true);
  });
});

describe("online: in the phone apps", () => {
  const TARGET = { service: "fcm", token: "abc:DEF_1-2" } as const;
  const ANDROID = { userAgent: "Mozilla/5.0 (Linux; Android 16; wv)", maxTouchPoints: 5 };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("online: a seated phone sends its push target after every hello", () => {
    const { table, host } = started();
    host.game.setPush(TARGET);
    expect(host.wire.sent.at(-1)).toEqual({ type: "push", target: TARGET });
    table.settle();
    expect(table.room.record.seats.north?.push).toEqual(TARGET);

    host.wire.drop();
    const before = host.wire.sent.length;
    host.wire.open();
    table.settle();
    expect(host.wire.sent.slice(before).map(({ type }) => type)).toEqual(["hello", "push"]);
    expect(host.wire.sent.at(-1)).toEqual({ type: "push", target: TARGET });
  });

  it("online: a target chosen before the seat goes once the room seats the player", () => {
    const { table, host } = hosted();
    const guest = table.player({ role: "guest" });
    guest.game.setPush(TARGET);
    guest.wire.open();
    table.settle();
    expect(guest.wire.sent.map(({ type }) => type)).toEqual(["hello"]);
    guest.game.join();
    table.settle();
    expect(guest.wire.sent.map(({ type }) => type)).toEqual(["hello", "join", "push"]);
    expect(table.room.record.seats.south?.push).toEqual(TARGET);
    expect(host.wire.sent.some(({ type }) => type === "push")).toBe(false);
  });

  it("online: turning notifications off sends null", () => {
    const { table, host } = started();
    host.game.setPush(TARGET);
    host.game.setPush(null);
    expect(host.wire.sent.at(-1)).toEqual({ type: "push", target: null });
    table.settle();
    expect(table.room.record.seats.north?.push).toBeNull();
  });

  it("online: the room's notification services are the game's", () => {
    const { host } = started({ push: ["fcm"] });
    expect(host.game.notifies).toEqual(["fcm"]);
    expect(playerOn(loneLink(), { role: "guest" }).game.notifies).toEqual([]);
  });

  it("online: the phone apps let the connection go in the background, and only they", () => {
    vi.stubGlobal("location", new URL("http://tauri.localhost/play.html"));
    vi.stubGlobal("navigator", ANDROID);
    expect(hosted().host.wire.options.pauseWhenHidden).toBe(true);
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0)", maxTouchPoints: 0 });
    expect(hosted().host.wire.options.pauseWhenHidden).toBe(false);
    vi.stubGlobal("location", new URL("https://spirecrown.com/play.html"));
    vi.stubGlobal("navigator", ANDROID);
    expect(hosted().host.wire.options.pauseWhenHidden).toBe(false);
  });

  it("online: phones are told to update from their store", () => {
    expect(outdatedText("ios")).toBe(
      "This copy of Spirecrown is too old to play online. Update Spirecrown in the App Store, then open it again.",
    );
    expect(outdatedText("android")).toBe(
      "This copy of Spirecrown is too old to play online. Update Spirecrown in Google Play, then open it again.",
    );
    expect(outdatedText("desktop")).toBe(
      "This copy of Spirecrown is too old to play online. Quit Spirecrown and open it again to install the update.",
    );
    expect(outdatedText("site")).toBe(
      "Spirecrown has been updated. Reload the page to play online.",
    );
  });

  it("online: roomFromLink reads invite links and bare ids", () => {
    const here = new URL("http://tauri.localhost/play.html");
    for (const text of [
      `https://spirecrown.com/play?room=${ROOM}`,
      // An invite sent before the site linked its clean addresses.
      `https://spirecrown.com/play.html?room=${ROOM}`,
      `  https://spirecrown.com/play?room=${ROOM}\n`,
      `http://tauri.localhost/play.html?room=${ROOM}`,
      `https://spirecrown.com/play.html?speed=2&room=${ROOM}#t=ABC`,
      ROOM,
    ]) {
      expect(roomFromLink(text, here), text).toBe(ROOM);
    }
    for (const text of [
      `https://example.com/play.html?room=${ROOM}`,
      `https://spirecrown.com/team?room=${ROOM}`,
      `https://spirecrown.com/player?room=${ROOM}`,
      `https://spirecrown.com/play.html?room=${ROOM.toUpperCase()}`,
      `https://spirecrown.com/play.html`,
      ROOM.slice(1),
      "not a link",
      "",
    ]) {
      expect(roomFromLink(text, here), text).toBeNull();
    }
  });
});

describe("online: own side down", () => {
  // Own-side-down plan, test 16. Decision: the board's seat "is the player's side in an online
  // game". What the player sees, online: "The board doesn't turn when the turn passes." The flow
  // is the guest's of "a guest's screen goes connecting, join, playing", with North drawn first.
  it("online: a guest seated South plays from South's seat, on North's turn too", () => {
    const { table, host, guest } = started({ first: "north" });
    expect(table.game.state.toMove).toBe("north");
    expect(matchOf(guest).seat).toBe("south");
    expect(matchOf(host).seat).toBe("north");

    matchOf(host).endTurn();
    table.settle();
    expect(table.game.state.toMove).toBe("south");
    expect(matchOf(guest).seat).toBe("south");
    expect(matchOf(host).seat).toBe("north");
  });

  // Own-side-down plan, test 17. The seat is the player's side, and a rematch swaps the sides
  // (online plan: "a new game starts with the same teams, sides swapped").
  it("online: after a rematch with sides swapped, the seat follows the new side", () => {
    const { table, host, guest } = finished();
    expect(matchOf(host).seat).toBe("north");

    host.game.rematch();
    table.settle();
    guest.game.rematch();
    table.settle();
    expect([host.game.side, guest.game.side]).toEqual(["south", "north"]);
    expect(matchOf(host).seat).toBe("south");
    expect(matchOf(guest).seat).toBe("north");
  });
});

// Quick-phrases plan: each player can say one of six fixed phrases, which the room sends back to
// both seats, and can mute the opponent's for the room.
describe("online: phrases", () => {
  it("online: a phrase said by one player arrives on both pages, as said by that side", () => {
    const { table, host, guest } = started();
    expect(host.game.say("good-luck")).toBe(true);
    table.settle();
    for (const { game } of [host, guest]) {
      expect(game.said).toEqual({ north: { phrase: "good-luck", n: 1 }, south: null });
    }
  });

  it("online: the same phrase twice is heard twice", () => {
    const { table, host, guest } = started();
    host.game.say("oops");
    table.settle();
    expect(guest.game.said.north?.n).toBe(1);
    table.clock.now += SECOND;
    host.game.say("oops");
    table.settle();
    expect(guest.game.said.north).toEqual({ phrase: "oops", n: 2 });
  });

  it("online: a muted opponent's phrases are dropped, the player's own still show, and nothing is sent to say so", () => {
    const { table, host, guest } = started();
    host.game.say("well-played");
    table.settle();
    const sent = guest.wire.sent.length;
    guest.game.mute(true);
    expect(guest.game.muted).toBe(true);
    // The opponent's last phrase goes with the mute.
    expect(guest.game.said.north).toBeNull();
    host.game.say("thanks");
    table.settle();
    expect(guest.game.said.north).toBeNull();
    expect(host.game.said.north?.phrase).toBe("thanks");
    guest.game.say("oops");
    table.settle();
    expect(guest.game.said.south?.phrase).toBe("oops");
    expect(guest.wire.sent.slice(sent)).toEqual([{ type: "phrase", phrase: "oops" }]);
  });

  it("online: the mute holds through a rematch with the sides swapped", () => {
    const { table, host, guest } = started();
    guest.game.mute(true);
    surrender(table, guest);
    rematch(table, host, guest);
    expect(guest.game.side).toBe("north");
    host.game.say("thanks");
    table.settle();
    expect(host.game.said.south?.phrase).toBe("thanks");
    expect(guest.game.said.south).toBeNull();
    expect(guest.game.muted).toBe(true);
  });

  it("online: the mute holds through a reload of the same room, and not into another room", () => {
    const { table, guest } = started();
    expect(guest.game.muted).toBe(false);
    guest.game.mute(true);
    const again = table.player({ role: "guest", storage: guest.storage });
    expect(again.game.muted).toBe(true);
    const elsewhere = new OnlineGame({
      room: "0123456789",
      team: DUEL,
      role: "guest",
      storage: guest.storage,
      connect: loneLink().connect,
    });
    expect(elsewhere.muted).toBe(false);
  });

  it("online: a mute the browser won't keep holds for the page", () => {
    const { table, host } = hosted();
    const blocked = fakeStorage();
    blocked.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    const guest = table.player({ role: "guest", storage: blocked });
    guest.wire.open();
    table.settle();
    guest.game.join();
    table.settle();
    guest.game.mute(true);
    host.game.say("thanks");
    table.settle();
    expect(guest.game.muted).toBe(true);
    expect(guest.game.said.north).toBeNull();
  });

  it("online: what each side said is cleared when a rematch begins", () => {
    const { table, host, guest } = started();
    host.game.say("good-luck");
    guest.game.say("thanks");
    table.settle();
    expect(guest.game.said.north).not.toBeNull();
    surrender(table, guest);
    rematch(table, host, guest);
    for (const { game } of [host, guest]) expect(game.said).toEqual({ north: null, south: null });
  });

  it("online: what each side said stays through a reconnection to the same game", () => {
    const { table, host, guest } = started();
    host.game.say("one-moment");
    table.settle();
    guest.wire.drop();
    guest.wire.open();
    table.settle();
    expect(guest.game.said.north?.phrase).toBe("one-moment");
  });

  it("online: a phrase while not connected is not sent and says so", () => {
    const { table, host } = started();
    host.wire.drop();
    const sent = host.wire.sent.length;
    expect(host.game.say("thanks")).toBe(false);
    expect(host.game.phraseProblem?.words).toBe(
      "Not connected, so that wasn't sent. Try again once connected.",
    );
    host.wire.open();
    table.settle();
    expect(host.wire.sent.slice(sent).map(({ type }) => type)).toEqual(["hello"]);
    expect(host.game.phraseProblem).toBeNull();
  });

  it("online: a phrase refused phrase-rate says to wait, and the game's own message is untouched", () => {
    const { table, host } = started();
    const message = matchOf(host).view().message;
    for (let said = 0; said < 4; said++) host.game.say("good-luck");
    table.settle();
    expect(host.game.phraseProblem?.words).toBe(
      "Too many phrases at once. Wait a few seconds and try again.",
    );
    expect(matchOf(host).view().message).toBe(message);
    table.clock.now += 10 * SECOND;
    host.game.say("thanks");
    table.settle();
    expect(host.game.phraseProblem).toBeNull();
  });

  // Review: a second refusal in a row had the same words as the first, so nothing told it apart.
  it("online: each phrase that doesn't go is a new problem, though its words are the last one's", () => {
    const { table, host } = started();
    for (let said = 0; said < 4; said++) host.game.say("good-luck");
    table.settle();
    const first = host.game.phraseProblem;
    host.game.say("good-luck");
    table.settle();
    expect(host.game.phraseProblem?.words).toBe(first?.words);
    expect(host.game.phraseProblem?.n).toBeGreaterThan(first?.n ?? Infinity);
  });

  // Review: a phrase-rate refusal stayed for the rest of the room, through every rematch.
  it("online: a phrase that didn't go is forgotten when the next game begins", () => {
    const { table, host, guest } = started();
    surrender(table, guest);
    for (let said = 0; said < 4; said++) host.game.say("good-game");
    table.settle();
    expect(host.game.phraseProblem).not.toBeNull();
    rematch(table, host, guest);
    expect(host.game.screen.kind).toBe("playing");
    expect(host.game.phraseProblem).toBeNull();
  });

  it("online: a muted refusal reads the moderator's words", () => {
    const table = openTable();
    const host = table.player({ role: "host" });
    host.wire.account = { id: "a", name: "keltz", mutedUntil: START + DAY };
    host.wire.open();
    table.settle();
    const guest = table.player({ role: "guest" });
    guest.wire.open();
    table.settle();
    guest.game.join();
    table.settle();
    const message = matchOf(host).view().message;
    host.game.say("good-luck");
    table.settle();
    expect(host.game.phraseProblem?.words).toBe(
      "A moderator has muted your phrases. Your account page says why and until when.",
    );
    expect(matchOf(host).view().message).toBe(message);
  });
});

// Spectate plan: a third page watches the game, holds no seat, and sends nothing but its hello.
describe("online: spectators", () => {
  /** The side to move ends its turn, by its player's End turn. */
  function pass(table: Table, players: Player[]): void {
    const mover = players.find((player) => player.game.side === table.game.state.toMove);
    if (!mover) throw new Error("no player to move");
    matchOf(mover).endTurn();
    table.settle();
  }

  it("online: a spectator's socket is the room's with ?watch, its hello has no token, and nothing is stored", () => {
    const { table } = started();
    const storage = fakeStorage();
    const watcher = table.player({ role: "watcher", team: [], storage });
    watcher.wire.open();
    table.settle();
    const address = new URL(watcher.wire.options.url);
    expect(address.pathname).toBe(`/api/rooms/${ROOM}`);
    expect(address.searchParams.has("watch")).toBe(true);
    expect(address.searchParams.get("v")).toBe(String(PROTOCOL_VERSION));
    expect(watcher.wire.sent).toEqual([{ type: "hello", token: null }]);
    expect(storage.getItem("spirecrown.seats")).toBeNull();
    expect(watchLink(ROOM)).toBe(`/play?watch=${ROOM}`);
  });

  it("online: a spectator sees the game in play and its match plays neither side", () => {
    const { table, host } = started();
    const watcher = table.player({ role: "watcher", team: [] });
    const screens: string[] = [];
    watcher.game.onChange(() => screens.push(watcher.game.screen.kind));
    watcher.wire.open();
    table.settle();
    // The room comes before the game: the screen waits for it, never saying the game hasn't begun.
    expect(screens).not.toContain("watch-waiting");
    expect(watcher.game.screen).toEqual({ kind: "playing" });
    expect(watcher.game.side).toBeNull();
    expect(watcher.game.role).toBe("watcher");
    const match = matchOf(watcher);
    expect(match.watching).toBe(true);
    expect(match.locked).toBe(true);
    expect(match.state).toEqual(matchOf(host).state);

    match.surrender();
    table.settle();
    expect(watcher.wire.sent).toHaveLength(1);
    expect(table.game.state.result).toBeNull();
  });

  it("online: a spectator follows each move as it is played, with its log", () => {
    const { table, host } = started();
    const watcher = table.watcher();
    stepUp(matchOf(host), "north");
    table.settle();
    expect(matchOf(watcher).state).toEqual(matchOf(host).state);
    expect(matchOf(watcher).log).toEqual(matchOf(host).log);
    expect(matchOf(watcher).log).toHaveLength(1);
  });

  it("online: a spectator who arrives before the game waits, and sees it begin", () => {
    const { table } = hosted({ turnTime: "long" });
    const watcher = table.watcher();
    expect(watcher.game.screen).toEqual({ kind: "watch-waiting", turnTime: "long" });
    const guest = table.player({ role: "guest" });
    guest.wire.open();
    table.settle();
    guest.game.join();
    table.settle();
    expect(watcher.game.screen).toEqual({ kind: "playing" });
    expect(matchOf(watcher).state).toEqual(table.game.state);
  });

  it("online: a spectator sees the end, checks the dice, and follows a rematch", () => {
    const { table, host, guest } = started();
    const watcher = table.watcher();
    opening(table, host, guest);
    host.game.say("good-game");
    table.settle();
    expect(watcher.game.said.north?.phrase).toBe("good-game");
    matchOf(guest).surrender();
    table.settle();
    expect(watcher.game.screen).toEqual({ kind: "over", diceChecked: true });

    host.game.rematch();
    table.settle();
    expect(watcher.game.asking).toEqual(["north"]);
    guest.game.rematch();
    table.settle();
    expect(watcher.game.screen).toEqual({ kind: "playing" });
    expect(watcher.game.first).toBe(table.game.setup.first);
    expect(matchOf(watcher).state).toEqual(table.game.state);
    expect(watcher.game.said).toEqual({ north: null, south: null });
    expect(watcher.game.asking).toEqual([]);
  });

  // Review: each sync built a new match, which turned a flipped board back to South's side.
  it("online: a spectator's flipped board stays flipped through a reconnection and a rematch", () => {
    const { table, host, guest } = started();
    const watcher = table.watcher();
    matchOf(watcher).flip();
    watcher.wire.drop();
    watcher.wire.open();
    table.settle();
    expect(matchOf(watcher).seat).toBe("north");
    matchOf(guest).surrender();
    table.settle();
    host.game.rematch();
    guest.game.rematch();
    table.settle();
    expect(watcher.game.screen).toEqual({ kind: "playing" });
    expect(matchOf(watcher).seat).toBe("north");
  });

  it("online: a spectator hears both sides' phrases and can't say one", () => {
    const { table, host, guest } = started();
    const watcher = table.watcher();
    host.game.say("thanks");
    guest.game.say("oops");
    table.settle();
    expect(watcher.game.said.north?.phrase).toBe("thanks");
    expect(watcher.game.said.south?.phrase).toBe("oops");
    expect(watcher.game.say("thanks")).toBe(false);
    expect(watcher.game.phraseProblem).toBeNull();
    expect(watcher.wire.sent).toEqual([{ type: "hello", token: null }]);
  });

  it("online: a spectator knows who is away and how many watch", () => {
    const { table, host, guest } = started();
    const watcher = table.watcher();
    expect(watcher.game.away).toEqual([]);
    expect(host.game.away).toEqual([]);
    guest.wire.drop();
    expect(watcher.game.away).toEqual(["south"]);
    expect(host.game.away).toEqual(["south"]);

    const second = table.watcher();
    for (const each of [watcher, second, host]) expect(each.game.watchers).toBe(2);
    second.game.leave();
    for (const each of [watcher, host]) expect(each.game.watchers).toBe(1);
  });

  it("online: the watchers, the delay, and who is away are empty before the room is heard", () => {
    const watcher = playerOn(loneLink(), { role: "watcher", team: [] });
    expect(watcher.game.watchers).toBe(0);
    expect(watcher.game.delayed).toBe(false);
    expect(watcher.game.away).toEqual([]);
    expect(watcher.game.asking).toEqual([]);
    expect(watcher.game.room).toBe(ROOM);
  });

  it("online: a crowded room's spectator is told so and stops", () => {
    const link = loneLink();
    const watcher = playerOn(link, { role: "watcher", team: [] });
    link.wire.open();
    link.wire.deliver({ type: "refused", reason: "crowded" });
    expect(watcher.game.screen).toEqual({ kind: "crowded" });
    expect(link.wire.closed).toBe(true);
  });

  it("online: a spectator refused watching is told that spectators only watch", () => {
    const { table } = started();
    const watcher = table.watcher();
    watcher.wire.deliver({ type: "refused", reason: "watching" });
    expect(matchOf(watcher).view().message).toBe("Spectators can only watch.");
  });

  it("online: a delayed game's spectator sees it a round behind, and then whole at the end", () => {
    const { table, host, guest } = started({ delayed: true });
    const watcher = table.watcher();
    expect(watcher.game.delayed).toBe(true);
    expect(host.game.delayed).toBe(true);
    stepUp(matchOf(host), "north");
    table.settle();
    const firstTurn = table.game.record.length + 1;
    for (let turn = 1; turn <= 3; turn++) pass(table, [host, guest]);
    expect(table.game.state.turn).toBe(4);
    const { setup, record } = table.game;
    expect(matchOf(watcher).state).toEqual(replay(setup, record.slice(0, firstTurn)));
    expect(matchOf(watcher).state).not.toEqual(matchOf(host).state);
    expect(matchOf(watcher).timeLeft()).toBe(0);

    matchOf(guest).surrender();
    table.settle();
    expect(matchOf(watcher).state).toEqual(matchOf(host).state);
    expect(watcher.game.screen).toEqual({ kind: "over", diceChecked: true });
  });
});

describe("online: names", () => {
  it("online: names come from the room message, and a claim updates them", () => {
    const table = openTable();
    const host = table.player({ role: "host" });
    expect(host.game.names).toEqual({ north: null, south: null });
    host.wire.account = { id: "a", name: "keltz" };
    host.wire.open();
    table.settle();
    const guest = table.player({ role: "guest" });
    guest.wire.open();
    table.settle();
    guest.game.join();
    table.settle();
    expect(guest.game.names).toEqual({ north: "keltz", south: null });
    table.claim(guest.wire.token ?? "", { id: "b", name: "wren" });
    expect(guest.game.names).toEqual({ north: "keltz", south: "wren" });
    expect(host.game.names).toEqual({ north: "keltz", south: "wren" });
  });
});
