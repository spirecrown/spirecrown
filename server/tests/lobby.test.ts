import { describe, expect, it } from "vitest";
import type { LobbyServerMessage, RoomOptions, SeekEnd } from "@spirecrown/protocol";
import { HEARTBEAT_MS } from "../src/limits";
import type { Lobby, LobbyReply, Visitor } from "../src/lobby";
import { heardIn, lobbyOf, SECOND, START } from "./helpers";

const STANDARD: RoomOptions = { turnTime: "standard" };
const LONG: RoomOptions = { turnTime: "long" };
const MINUTE = 60 * SECOND;

function seek(lobby: Lobby, visitor: string, options: RoomOptions = STANDARD): LobbyReply {
  return lobby.receive(visitor, { type: "seek", options });
}

/** The id of the seat this visitor opened, from the reply that opened it. */
function opened(reply: LobbyReply, visitor: string): string {
  const [seeking] = heardIn(reply.out, visitor, visitor);
  if (seeking?.type !== "seeking") throw new Error(`${visitor} opened no seat`);
  return seeking.seek.id;
}

function closed(seek: string, why: SeekEnd): LobbyServerMessage {
  return { type: "closed", seek, why };
}

/** A visitor handed to the lobby holding a seat, as its socket's attachment brings it back. */
function holding(id: string, seat: string, options: RoomOptions, opened = START): Visitor {
  return { id, seek: { id: seat, options, opened }, heard: START };
}

describe("seeking", () => {
  it("a seek with no match opens a seat: its owner hears seeking, the others opened", () => {
    const { lobby } = lobbyOf("A", "B");
    const reply = seek(lobby, "A");
    const [mine] = heardIn(reply.out, "A", "A");
    expect(heardIn(reply.out, "A", "A")).toHaveLength(1);
    expect(mine).toMatchObject({ type: "seeking", seek: { options: STANDARD } });
    if (mine?.type !== "seeking") throw new Error("no seeking");
    expect(heardIn(reply.out, "B", "A")).toEqual([{ type: "opened", seek: mine.seek }]);
    expect(reply.pairing).toBeNull();
  });

  it("a seek with matching options takes the oldest open seat", () => {
    // Seeking never leaves two seats with the same options open, since the second pairs with the
    // first, so the lobby is handed them, the newer first.
    const { lobby } = lobbyOf(
      holding("C", "cccccccc", STANDARD, START + SECOND),
      holding("A", "aaaaaaaa", STANDARD),
      "B",
    );
    const reply = seek(lobby, "B");
    expect(reply.pairing).toEqual({ visitors: ["A", "B"], options: STANDARD });
    for (const visitor of ["A", "B", "C"]) {
      expect(heardIn(reply.out, visitor, "B")).toEqual([closed("aaaaaaaa", "taken")]);
    }
    expect(lobby.welcome("B", { players: 3, games: 0 }, [])).toMatchObject({
      seeks: [{ id: "cccccccc", options: STANDARD }],
    });
  });

  it("a seek never matches a seat with other options", () => {
    const { lobby } = lobbyOf("A", "B");
    seek(lobby, "A", LONG);
    expect(seek(lobby, "B", STANDARD).pairing).toBeNull();
    expect(lobby.visitors.filter((visitor) => visitor.seek)).toHaveLength(2);
  });

  it("a seek never matches the socket's own seat, and replaces it", () => {
    const { lobby } = lobbyOf("A", "B");
    const first = opened(seek(lobby, "A"), "A");
    const reply = seek(lobby, "A", LONG);
    expect(reply.pairing).toBeNull();
    const heard = heardIn(reply.out, "B", "A");
    expect(heard[0]).toEqual(closed(first, "cancelled"));
    expect(heard[1]).toMatchObject({ type: "opened", seek: { options: LONG } });
    expect(lobby.visitors.filter((visitor) => visitor.seek)).toHaveLength(1);
  });

  it("the 201st seat is refused busy", () => {
    // Seats can't pile up by seeking, since a second seat with the same options pairs with the
    // first; they pile up while their owners are quiet, and come back so after an eviction.
    const owners = Array.from({ length: 200 }, (_v, index) =>
      holding(`owner-${index}`, `seat${String(index).padStart(4, "0")}`, LONG),
    );
    const { lobby } = lobbyOf(...owners, "A");
    const reply = seek(lobby, "A", STANDARD);
    expect(heardIn(reply.out, "A", "A")).toEqual([{ type: "refused", reason: "busy" }]);
    expect(reply.pairing).toBeNull();
  });
});

describe("sitting", () => {
  it("sit takes the named seat and closes the sitter's own", () => {
    const { lobby } = lobbyOf("A", "B");
    const theirs = opened(seek(lobby, "A", STANDARD), "A");
    const mine = opened(seek(lobby, "B", LONG), "B");
    const reply = lobby.receive("B", { type: "sit", seek: theirs });
    expect(reply.pairing).toEqual({ visitors: ["A", "B"], options: STANDARD });
    expect(heardIn(reply.out, "A", "B")).toEqual([
      closed(mine, "cancelled"),
      closed(theirs, "taken"),
    ]);
    expect(lobby.visitors.filter((visitor) => visitor.seek)).toEqual([]);
  });

  it("sit at a seat that is gone is refused gone", () => {
    const { lobby } = lobbyOf("A", "B");
    const never = lobby.receive("B", { type: "sit", seek: "00000000" });
    expect(heardIn(never.out, "B", "B")).toEqual([{ type: "refused", reason: "gone" }]);

    const left = opened(seek(lobby, "A"), "A");
    lobby.leave("A");
    const after = lobby.receive("B", { type: "sit", seek: left });
    expect(heardIn(after.out, "B", "B")).toEqual([{ type: "refused", reason: "gone" }]);
    expect(after.pairing).toBeNull();
  });

  it("sit at a quiet owner's seat, once swept, is refused gone", () => {
    const { lobby, clock } = lobbyOf("A", "B");
    const seat = opened(seek(lobby, "A"), "A");
    clock.now = START + HEARTBEAT_MS + 1;
    lobby.sweep();
    const reply = lobby.receive("B", { type: "sit", seek: seat });
    expect(heardIn(reply.out, "B", "B")).toEqual([{ type: "refused", reason: "gone" }]);
  });

  it("sit at your own seat is refused own", () => {
    const { lobby } = lobbyOf("A");
    const seat = opened(seek(lobby, "A"), "A");
    const reply = lobby.receive("A", { type: "sit", seek: seat });
    expect(heardIn(reply.out, "A", "A")).toEqual([{ type: "refused", reason: "own" }]);
    expect(lobby.welcome("A", { players: 1, games: 0 }, [])).toMatchObject({ yours: seat });
  });
});

describe("closing", () => {
  it("cancel closes the seat and is harmless with none", () => {
    const { lobby } = lobbyOf("A", "B");
    const seat = opened(seek(lobby, "A"), "A");
    const reply = lobby.receive("A", { type: "cancel" });
    expect(heardIn(reply.out, "B", "A")).toEqual([closed(seat, "cancelled")]);
    expect(lobby.receive("A", { type: "cancel" })).toEqual({ out: [], pairing: null });
  });

  it("leave closes the socket's seat", () => {
    const { lobby } = lobbyOf("A", "B");
    const seat = opened(seek(lobby, "A"), "A");
    expect(lobby.leave("A")).toEqual([{ to: "all", message: closed(seat, "left") }]);
  });

  it("a seat past its life is swept as expired", () => {
    const { lobby, clock } = lobbyOf("A");
    const seat = opened(seek(lobby, "A"), "A");
    const owner = lobby.visitors[0];
    if (!owner) throw new Error("no owner");
    clock.now = START + 30 * MINUTE - 1;
    owner.heard = clock.now;
    expect(lobby.sweep()).toEqual({ out: [], quiet: [] });
    clock.now = START + 30 * MINUTE;
    expect(lobby.sweep()).toEqual({
      out: [{ to: "all", message: closed(seat, "expired") }],
      quiet: [],
    });
  });

  it("a visitor not heard within the heartbeat limit is quiet", () => {
    const { lobby, clock } = lobbyOf("A", { id: "B", seek: null, heard: START + 60 * SECOND });
    const seat = opened(seek(lobby, "A"), "A");
    clock.now = START + HEARTBEAT_MS - 1;
    expect(lobby.sweep().quiet).toEqual([]);
    clock.now = START + HEARTBEAT_MS + 1;
    expect(lobby.sweep()).toEqual({
      out: [{ to: "all", message: closed(seat, "left") }],
      quiet: ["A"],
    });
  });

  // Review: a quiet owner's seat was hidden until the sweep, and came back when the owner was
  // heard again, unknown to sockets that arrived meanwhile and beside a second seat like it.
  it("a quiet owner's seat is listed until the sweep closes it", () => {
    const { lobby, clock } = lobbyOf("A", "B");
    const seat = opened(seek(lobby, "A"), "A");
    clock.now = START + HEARTBEAT_MS + 1;
    const counts = { players: 2, games: 0 };
    expect(lobby.welcome("B", counts, [])).toMatchObject({ seeks: [{ id: seat }] });
    expect(lobby.sweep().out).toEqual([{ to: "all", message: closed(seat, "left") }]);
    expect(lobby.welcome("B", counts, [])).toMatchObject({ seeks: [] });
  });

  // A background tab, whose timers the browser wakes only once a minute.
  it("a visitor heard once a minute is never quiet", () => {
    const { lobby, clock } = lobbyOf("A");
    opened(seek(lobby, "A"), "A");
    const [owner] = lobby.visitors;
    if (!owner) throw new Error("no owner");
    for (const minutes of [1, 2]) {
      clock.now = START + minutes * MINUTE;
      expect(lobby.sweep().quiet).toEqual([]);
      owner.heard = clock.now;
    }
    clock.now = START + 150 * SECOND;
    expect(lobby.sweep()).toEqual({ out: [], quiet: [] });
  });
});

describe("pairing and welcome", () => {
  it("paired sends both visitors the room, and failed refuses both unavailable", () => {
    const { lobby } = lobbyOf("A", "B");
    seek(lobby, "A");
    const { pairing } = seek(lobby, "B");
    if (!pairing) throw new Error("no pairing");
    const room = "k7m2q9xr4t";
    const paired = lobby.paired(pairing, room);
    const failed = lobby.failed(pairing);
    for (const visitor of ["A", "B"]) {
      expect(heardIn(paired, visitor)).toEqual([{ type: "paired", room, options: STANDARD }]);
      expect(heardIn(failed, visitor)).toEqual([{ type: "refused", reason: "unavailable" }]);
    }
  });

  it("welcome lists the live seats, the visitor's own, the counts, and the live games", () => {
    // Three seats are open at once only as the lobby is handed them: with two turn times, a third
    // seek pairs. They are handed over out of order, as the sockets may come back.
    const { lobby } = lobbyOf(
      holding("C", "cccccccc", STANDARD, START + 2 * SECOND),
      holding("A", "aaaaaaaa", LONG),
      holding("B", "bbbbbbbb", LONG, START + SECOND),
    );
    const counts = { players: 3, games: 2 };
    const live = [{ room: "k7m2q9xr4t", options: STANDARD }];
    expect(lobby.welcome("B", counts, live)).toEqual({
      type: "lobby",
      seeks: [
        { id: "aaaaaaaa", options: LONG },
        { id: "bbbbbbbb", options: LONG },
        { id: "cccccccc", options: STANDARD },
      ],
      yours: "bbbbbbbb",
      counts,
      live,
    });
  });
});
