import { describe, expect, it } from "vitest";
import type {
  LobbyServerMessage,
  RatedPlayer,
  SeekEnd,
  SeekOptions,
  SeekView,
} from "@spirecrown/protocol";
import { HEARTBEAT_MS } from "../src/limits";
import { allowed, pairScore } from "../src/lobby";
import type { Lobby, LobbyReply, Visitor } from "../src/lobby";
import { heardIn, lobbyOf, SECOND, START } from "./helpers";

const STANDARD: SeekOptions = { turnTime: "standard", rated: false };
const LONG: SeekOptions = { turnTime: "long", rated: false };
const RATED: SeekOptions = { turnTime: "standard", rated: true };
const MINUTE = 60 * SECOND;

function seek(lobby: Lobby, visitor: string, options: SeekOptions = STANDARD): LobbyReply {
  return lobby.receive(visitor, { type: "seek", options });
}

/** The id of the seat this visitor opened, from the reply that opened it. */
function opened(reply: LobbyReply, visitor: string): string {
  const seeking = heardIn(reply.out, visitor, visitor).find(({ type }) => type === "seeking");
  if (seeking?.type !== "seeking") throw new Error(`${visitor} opened no seat`);
  return seeking.seek.id;
}

function closed(seek: string, why: SeekEnd): LobbyServerMessage {
  return { type: "closed", seek, why };
}

/** A visitor handed to the lobby holding a seat, as its socket's attachment brings it back. */
function holding(id: string, seat: string, options: SeekOptions, opened = START): Visitor {
  return { id, seek: { id: seat, options, opened }, heard: START, account: null };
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
    expect(reply.pairing).toEqual({ visitors: ["A", "B"], options: STANDARD, rated: null });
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
    expect(reply.pairing).toEqual({ visitors: ["A", "B"], options: STANDARD, rated: null });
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
    expect(lobby.sweep()).toEqual({ out: [], quiet: [], pairings: [] });
    clock.now = START + 30 * MINUTE;
    expect(lobby.sweep()).toEqual({
      out: [{ to: "all", message: closed(seat, "expired") }],
      quiet: [],
      pairings: [],
    });
  });

  it("a visitor not heard within the heartbeat limit is quiet", () => {
    const { lobby, clock } = lobbyOf("A", {
      id: "B",
      seek: null,
      heard: START + 60 * SECOND,
      account: null,
    });
    const seat = opened(seek(lobby, "A"), "A");
    clock.now = START + HEARTBEAT_MS - 1;
    expect(lobby.sweep().quiet).toEqual([]);
    clock.now = START + HEARTBEAT_MS + 1;
    expect(lobby.sweep()).toEqual({
      out: [{ to: "all", message: closed(seat, "left") }],
      quiet: ["A"],
      pairings: [],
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
    expect(lobby.sweep()).toEqual({ out: [], quiet: [], pairings: [] });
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
        { id: "aaaaaaaa", options: LONG, player: null },
        { id: "bbbbbbbb", options: LONG, player: null },
        { id: "cccccccc", options: STANDARD, player: null },
      ],
      yours: "bbbbbbbb",
      counts,
      live,
      you: null,
    });
  });
});

// The ratings plan's tests 12 to 20, each named by its number: who may open and take a rated seat,
// what a rated seat shows, and lichess's pool score in a lobby that counts waiting in sweeps.
describe("rated seats", () => {
  const COUNTS = { players: 4, games: 0 };
  const SIGNED_OUT: LobbyServerMessage = { type: "refused", reason: "signed-out" };

  /** The account a signed-in visitor's socket carries: its id and name follow the visitor's. */
  function accountOf(visitor: string): string {
    return `account-${visitor}`;
  }

  /** A signed-in visitor with this rating, settled unless `provisional`, heard at START, no seat. */
  function player(id: string, rating: number, provisional = false): Visitor {
    const account = { id: accountOf(id), name: id.toLowerCase(), rating: { rating, provisional } };
    return { id, seek: null, heard: START, account };
  }

  /** The id of the rated seat `waiting` hands this visitor. */
  function seatOf(visitor: string): string {
    return visitor.toLowerCase().repeat(8);
  }

  /** The same player holding a rated seat opened at `since`, as a socket come back holds one. */
  function waiting(id: string, rating: number, since = START, provisional = false): Visitor {
    const seat = { id: seatOf(id), options: RATED, opened: since };
    return { ...player(id, rating, provisional), seek: seat };
  }

  /** The player a rated seat shows. */
  function shown(id: string, rating: number, provisional = false): RatedPlayer {
    return { name: id.toLowerCase(), rating: { rating, provisional } };
  }

  function open(lobby: Lobby): Visitor[] {
    return lobby.visitors.filter((visitor) => visitor.seek);
  }

  // Plan, test 12.
  it("a rated seek or sit from a guest is refused signed-out; a casual one is as before", () => {
    const { lobby } = lobbyOf(player("A", 1500), "G", "H");
    const seat = opened(seek(lobby, "A", RATED), "A");

    const sought = seek(lobby, "G", RATED);
    expect(heardIn(sought.out, "G", "G")).toEqual([SIGNED_OUT]);
    expect(heardIn(sought.out, "A", "G")).toEqual([]);
    expect(sought.pairing).toBeNull();
    const sat = lobby.receive("G", { type: "sit", seek: seat });
    expect(heardIn(sat.out, "G", "G")).toEqual([SIGNED_OUT]);
    expect(sat.pairing).toBeNull();
    expect(open(lobby).map(({ id }) => id)).toEqual(["A"]);

    const casual = seek(lobby, "G", STANDARD);
    const mine: SeekView = { id: opened(casual, "G"), options: STANDARD, player: null };
    expect(heardIn(casual.out, "G", "G")).toEqual([{ type: "seeking", seek: mine }]);
    expect(lobby.receive("H", { type: "sit", seek: mine.id }).pairing).toEqual({
      visitors: ["G", "H"],
      options: STANDARD,
      rated: null,
    });
  });

  // Plan, test 13. A rated seat is an account choosing to be seen; a casual one names no one, its
  // owner signed in or not.
  it("a rated seat shows its player's name and rating; a casual seat shows no one", () => {
    const { lobby } = lobbyOf(player("A", 1612), player("B", 1540, true), "G");
    const reply = seek(lobby, "A", RATED);
    const rated: SeekView = { id: opened(reply, "A"), options: RATED, player: shown("A", 1612) };
    expect(heardIn(reply.out, "A", "A")).toEqual([{ type: "seeking", seek: rated }]);
    expect(heardIn(reply.out, "G", "A")).toEqual([{ type: "opened", seek: rated }]);

    const casual = seek(lobby, "B", STANDARD);
    const plain: SeekView = { id: opened(casual, "B"), options: STANDARD, player: null };
    expect(heardIn(casual.out, "G", "B")).toEqual([{ type: "opened", seek: plain }]);

    expect(lobby.welcome("G", COUNTS, [])).toEqual({
      type: "lobby",
      seeks: [rated, plain],
      yours: null,
      counts: COUNTS,
      live: [],
      you: null,
    });
    expect(lobby.welcome("B", COUNTS, [])).toMatchObject({
      yours: plain.id,
      you: shown("B", 1540, true),
    });
  });

  // Plan, test 14. The 1500 seat has waited ten minutes, but the seeker has waited none, and the
  // score takes the smaller wait bonus of the two: the gaps stand at 80, 20, and 220.
  it("a rated Quick game takes the allowed seat nearest its rating", () => {
    const { lobby } = lobbyOf(
      waiting("A", 1500, START - 10 * MINUTE),
      waiting("B", 1560),
      waiting("C", 1800),
      player("D", 1580),
    );
    const reply = seek(lobby, "D", RATED);
    expect(reply.pairing).toEqual({
      visitors: ["B", "D"],
      options: RATED,
      rated: [accountOf("B"), accountOf("D")],
    });
    expect(heardIn(reply.out, "A", "D")).toEqual([closed(seatOf("B"), "taken")]);
    expect(open(lobby).map(({ id }) => id)).toEqual(["A", "C"]);
  });

  // Plan, test 15. A gap of 200 is past the 100 allowed at 1500.
  it("a rated Quick game with no allowed seat opens its own", () => {
    const { lobby } = lobbyOf(waiting("A", 1700), player("B", 1500));
    const reply = seek(lobby, "B", RATED);
    expect(reply.pairing).toBeNull();
    const mine: SeekView = { id: opened(reply, "B"), options: RATED, player: shown("B", 1500) };
    expect(heardIn(reply.out, "B", "B")).toEqual([{ type: "seeking", seek: mine }]);
    expect(heardIn(reply.out, "A", "B")).toEqual([{ type: "opened", seek: mine }]);
    expect(open(lobby).map(({ id }) => id)).toEqual(["A", "B"]);
  });

  // Plan, test 16. The gap is 150 and the limit at 1500 is 100, so both must have waited five
  // steps of 30 seconds, 60 points: at 149 seconds they have waited four. Both sockets ping, so
  // neither is quiet.
  it("waiting widens the gap: the sweep pairs two rated seats once their wait covers it", () => {
    const { lobby, clock } = lobbyOf(waiting("A", 1500), waiting("B", 1650));
    const sweepAfter = (seconds: number) => {
      clock.now = START + seconds * SECOND;
      for (const visitor of lobby.visitors) visitor.heard = clock.now;
      return lobby.sweep();
    };
    expect(sweepAfter(149)).toEqual({ out: [], quiet: [], pairings: [] });
    expect(open(lobby)).toHaveLength(2);

    const { out, quiet, pairings } = sweepAfter(150);
    expect(quiet).toEqual([]);
    const [pairing, ...more] = pairings;
    if (!pairing) throw new Error("the sweep paired no one");
    expect(more).toEqual([]);
    expect([...pairing.visitors].sort()).toEqual(["A", "B"]);
    // The owner's account first, as its visitor is.
    expect(pairing.rated).toEqual(pairing.visitors.map(accountOf));
    expect(pairing.options).toEqual(RATED);
    expect(out).toHaveLength(2);
    for (const visitor of ["A", "B"]) {
      expect(out).toContainEqual({ to: "all", message: closed(seatOf(visitor), "taken") });
    }
    expect(open(lobby)).toEqual([]);
  });

  // Plan, test 17. A gap of 125 is past the 100 allowed at 1500, and 30 less is within it.
  it("two provisional players are allowed 30 more", () => {
    const unsure = lobbyOf(waiting("A", 1500, START, true), player("B", 1625, true));
    expect(seek(unsure.lobby, "B", RATED).pairing).toMatchObject({ visitors: ["A", "B"] });

    const settled = lobbyOf(waiting("A", 1500), player("B", 1625));
    expect(seek(settled.lobby, "B", RATED).pairing).toBeNull();
    expect(open(settled.lobby)).toHaveLength(2);

    // One provisional rating of the two earns nothing.
    const mixed = lobbyOf(waiting("A", 1500, START, true), player("B", 1625));
    expect(seek(mixed.lobby, "B", RATED).pairing).toBeNull();
  });

  // Plan, test 18. Lila's `MatchMaking.scala`: the rating difference, less the smaller `missBonus`
  // of the two (12 a missed wave, here a step of 30 seconds, up to 400), less 30 when both are
  // provisional; and `ratingToMaxScore` of the lower rating, 130, 100, or a fifteenth. The plan
  // doesn't say what `pairScore` and `allowed` are handed: here, each side's visitor with its seat.
  it("pairScore and allowed follow lichess's pool score", () => {
    /** A player of this id whose rated seat has waited this many seconds at START. */
    const seated =
      (id: string) =>
      (rating: number, waited = 0, provisional = false) =>
        waiting(id, rating, START - waited * SECOND, provisional);
    const [a, b] = [seated("A"), seated("B")];
    const score = (one: Visitor, other: Visitor) => {
      expect(pairScore(other, one, START)).toBe(pairScore(one, other, START));
      return pairScore(one, other, START);
    };

    expect(score(a(1500), b(1580))).toBe(80);
    expect(score(a(1500, 95), b(1580))).toBe(80);
    expect(score(a(1500, 95), b(1580, 95))).toBe(44);
    // 33 steps are 396 points, and 34 would be 408: the bonus stops at 400.
    expect(score(a(1500, 33 * 30), b(2000, 25 * 60))).toBe(104);
    expect(score(a(1500, 34 * 30), b(2000, 25 * 60))).toBe(100);
    expect(score(a(1500, 25 * 60), b(2000, 25 * 60))).toBe(100);
    expect(score(a(1500, 0, true), b(1580, 0, true))).toBe(50);
    expect(score(a(1500, 0, true), b(1580))).toBe(80);

    for (const [lower, limit] of [
      [900, 130],
      [999, 130],
      [1000, 100],
      [1499, 100],
      [1500, 100],
      [1800, 120],
    ] as const) {
      expect(allowed(limit, a(lower), b(2400)), `${limit} at ${lower}`).toBe(true);
      expect(allowed(limit, b(2400), a(lower)), `${limit} at ${lower}, the other way`).toBe(true);
      expect(allowed(limit + 1, a(lower), b(2400)), `${limit + 1} at ${lower}`).toBe(false);
    }
  });

  // Plan, test 19. Two tabs of one player would otherwise sit at each other's arena.
  it("an account never pairs with itself, and holds one rated seat", () => {
    const first = player("A", 1500);
    const second: Visitor = { ...player("B", 1500), account: first.account };
    const { lobby } = lobbyOf(first, second, "G");
    const old = opened(seek(lobby, "A", RATED), "A");

    const reply = seek(lobby, "B", RATED);
    expect(reply.pairing).toBeNull();
    const mine = opened(reply, "B");
    expect(heardIn(reply.out, "G", "B")).toEqual([
      closed(old, "cancelled"),
      { type: "opened", seek: { id: mine, options: RATED, player: shown("A", 1500) } },
    ]);
    expect(open(lobby).map(({ id }) => id)).toEqual(["B"]);

    const sat = lobby.receive("A", { type: "sit", seek: mine });
    expect(heardIn(sat.out, "A", "A")).toEqual([{ type: "refused", reason: "own" }]);
    expect(sat.pairing).toBeNull();
    expect(open(lobby).map(({ id }) => id)).toEqual(["B"]);
  });

  // The review: a rated seek closed the account's casual arenas in other tabs too.
  it("a rated seek leaves the account's casual seat in another socket open", () => {
    const first = player("A", 1500);
    const second: Visitor = { ...player("B", 1500), account: first.account };
    const { lobby } = lobbyOf(first, second, "G");
    opened(seek(lobby, "A", STANDARD), "A");

    const reply = seek(lobby, "B", RATED);
    expect(heardIn(reply.out, "G", "B").map(({ type }) => type)).toEqual(["opened"]);
    expect(open(lobby).map(({ id }) => id)).toEqual(["A", "B"]);
  });

  // Plan, test 20.
  it("rated and casual seats never pair, and a rated pairing names both accounts", () => {
    const { lobby } = lobbyOf(player("A", 1500), player("B", 1500), player("C", 1500), "G");
    opened(seek(lobby, "A", RATED), "A");
    // B is signed in, and still asks for a casual game.
    expect(seek(lobby, "B", STANDARD).pairing).toBeNull();
    expect(open(lobby).map(({ id }) => id)).toEqual(["A", "B"]);

    expect(seek(lobby, "C", RATED).pairing).toEqual({
      visitors: ["A", "C"],
      options: RATED,
      rated: [accountOf("A"), accountOf("C")],
    });
    expect(seek(lobby, "G", STANDARD).pairing).toEqual({
      visitors: ["B", "G"],
      options: STANDARD,
      rated: null,
    });
  });

  // The review: a rated seat whose player signed out in another tab stayed open, and pairing it
  // threw, since a guest has no rating. The sweep closes it before it pairs anyone.
  it("a rated seat whose player has signed out is swept as cancelled, and never paired", () => {
    const { lobby } = lobbyOf({ ...waiting("A", 1500), account: null }, waiting("B", 1500));
    expect(lobby.sweep()).toEqual({
      out: [{ to: "all", message: closed(seatOf("A"), "cancelled") }],
      quiet: [],
      pairings: [],
    });
    expect(open(lobby).map(({ id }) => id)).toEqual(["B"]);
  });
});
