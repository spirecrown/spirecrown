// @vitest-environment jsdom
//
// Arenas, the controller between the lobby's connection and the arenas view, from the arenas
// plan's interface (web/src/arenas.ts). The controllers here are real and talk to the server's own
// Lobby through stand-in connections (see arenas-helpers.ts), so the messages are the ones the
// lobby sends, in its order. Where the plan leaves a detail open, the tests fix this much:
//   - `onOpened` is a listener added after the controller is made, beside `onChange`, so that the
//     view, made after the controller, can hear it.
//   - Quick game pressed before the first connection has opened says nothing: the connection line
//     is already saying it is connecting.
import { PROTOCOL_VERSION } from "@spirecrown/protocol";
import type { LobbyRefusal, RoomOptions, SeekView } from "@spirecrown/protocol";
import { describe, expect, it, vi } from "vitest";
import { EXPIRED, lobbySocket, OPENS_LATER } from "../src/arenas";
import { NOT_SENT } from "../src/online";
import { lobbyTable, opens, seated, seekOf } from "./arenas-helpers";
import { START } from "./helpers";

const STANDARD: RoomOptions = { turnTime: "standard" };
const LONG: RoomOptions = { turnTime: "long" };
const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** The words for each refusal, from the plan's "When it fails". */
const REFUSED: Record<LobbyRefusal, string> = {
  gone: "Someone else took that arena. Choose another, or press Quick game.",
  own: "That's your own arena. Wait here for an opponent, or close it.",
  busy: "The arenas are too busy to open another. Try again in a minute.",
  unavailable: "The game couldn't be set up. Try again.",
  pairing: "Your game is being set up. One moment.",
  rate: "Too many requests at once. Wait a moment and try again.",
  malformed: "The server couldn't read that. Reload to carry on.",
};

describe("arenas: the list", () => {
  it("arenas: the lobby's address is /api/lobby at the protocol's version, on ws: for an http page", () => {
    const address = new URL(`/api/lobby?v=${PROTOCOL_VERSION}`, location.href);
    expect(lobbySocket()).toBe(address.href.replace(/^http/, "ws"));
  });

  it("arenas: the first message fills the open arenas, oldest first, and the counts", () => {
    const table = lobbyTable();
    const first = opens(table, STANDARD);
    table.clock.now = START + SECOND;
    const second = opens(table, LONG);
    const viewer = seated(table);
    expect(viewer.arenas.seeks).toEqual([
      { id: seekOf(first), options: STANDARD },
      { id: seekOf(second), options: LONG },
    ]);
    expect(viewer.arenas.counts).toEqual({ players: 3, games: 0 });
    expect(viewer.arenas.status).toEqual({ connection: "open", attempt: 0 });
  });

  it("arenas: the counts are null until the lobby is heard, and then follow it", () => {
    const table = lobbyTable();
    const player = table.arenas();
    expect(player.arenas.counts).toBeNull();
    player.wire.open();
    table.settle();
    player.wire.deliver({ type: "counts", counts: { players: 12, games: 3 }, live: [] });
    expect(player.arenas.counts).toEqual({ players: 12, games: 3 });
  });

  // Spectate plan: the live games ride the lobby's first message and its counts.
  it("arenas: the live games come with the lobby's first message and with each counts", () => {
    const table = lobbyTable();
    const game = { room: "k7m2q9xr4t", options: STANDARD };
    table.playing([game]);
    const player = table.arenas();
    expect(player.arenas.live).toEqual([]);
    player.wire.open();
    table.settle();
    expect(player.arenas.live).toEqual([game]);
    const newer = { room: "q9xr4tk7m2", options: LONG };
    table.playing([newer, game]);
    expect(player.arenas.live).toEqual([newer, game]);
    table.playing([]);
    expect(player.arenas.live).toEqual([]);
  });

  it("arenas: Quick game with nobody waiting opens the player's arena, and it is never in their own list", () => {
    const table = lobbyTable();
    const a = seated(table);
    const b = seated(table);
    const heard: SeekView[] = [];
    b.arenas.onOpened((seek) => heard.push(seek));
    a.arenas.quickGame(STANDARD);
    table.settle();
    const id = seekOf(a);
    expect(a.arenas.state).toEqual({ kind: "waiting", options: STANDARD, seek: id });
    expect(a.arenas.seeks).toEqual([]);
    expect(b.arenas.seeks).toEqual([{ id, options: STANDARD }]);
    expect(heard).toEqual([{ id, options: STANDARD }]);
  });

  it("arenas: Close sends cancel and the arena leaves every list", () => {
    const table = lobbyTable();
    const a = opens(table, STANDARD);
    const b = seated(table);
    expect(b.arenas.seeks).toHaveLength(1);
    a.arenas.close();
    table.settle();
    expect(a.wire.sent.at(-1)).toEqual({ type: "cancel" });
    expect(a.arenas.state).toEqual({ kind: "idle" });
    expect(b.arenas.seeks).toEqual([]);
  });
});

describe("arenas: pairing", () => {
  it("arenas: Quick game with a matching arena open pairs the two, and both hear the same room", () => {
    const table = lobbyTable();
    const a = opens(table, STANDARD);
    const b = seated(table);
    const c = seated(table);
    expect(c.arenas.seeks).toHaveLength(1);
    b.arenas.quickGame(STANDARD);
    table.settle();
    const [[room, options] = []] = a.paired;
    expect(room).toBeTypeOf("string");
    expect(options).toEqual({ turnTime: "standard" });
    expect(b.paired).toEqual(a.paired);
    expect(a.arenas.state).toEqual({ kind: "pairing" });
    expect(a.wire.closed).toBe(true);
    expect(b.wire.closed).toBe(true);
    expect(c.arenas.seeks).toEqual([]);
  });

  it("arenas: Quick game never pairs across turn times", () => {
    const table = lobbyTable();
    const a = opens(table, LONG);
    const b = opens(table, STANDARD);
    const c = seated(table);
    expect(a.paired).toEqual([]);
    expect(b.paired).toEqual([]);
    expect(c.arenas.seeks.map(({ options }) => options)).toEqual([LONG, STANDARD]);
  });

  it("arenas: Sit pairs with that arena, at its turn time", () => {
    const table = lobbyTable();
    const a = opens(table, LONG);
    const b = seated(table);
    expect(b.arenas.sit(seekOf(a))).toBe(true);
    expect(b.arenas.state).toEqual({ kind: "pairing" });
    table.settle();
    expect(a.paired.map(([, options]) => options)).toEqual([LONG]);
    expect(b.paired).toEqual(a.paired);
  });

  it("arenas: Sit at an arena taken a moment ago says someone else took it", () => {
    const table = lobbyTable();
    const a = opens(table, STANDARD);
    const b = seated(table);
    const c = seated(table);
    const id = seekOf(a);
    expect(b.arenas.seeks.map((seek) => seek.id)).toEqual([id]);
    c.arenas.sit(id);
    b.arenas.sit(id);
    table.settle();
    expect(c.paired).toHaveLength(1);
    expect(b.paired).toEqual([]);
    expect(b.arenas.problem).toBe(REFUSED.gone);
    expect(b.arenas.state).toEqual({ kind: "idle" });
  });

  it("arenas: a pairing whose room can't be made sends both back to the start", () => {
    const table = lobbyTable();
    table.failNextRoom();
    const a = opens(table, STANDARD);
    const b = seated(table);
    b.arenas.quickGame(STANDARD);
    table.settle();
    for (const { arenas, paired } of [a, b]) {
      expect(paired).toEqual([]);
      expect(arenas.state).toEqual({ kind: "idle" });
      expect(arenas.problem).toBe(REFUSED.unavailable);
    }
  });

  it("arenas: a sit whose socket dropped before its answer is forgotten when the socket is back", () => {
    const table = lobbyTable();
    const a = opens(table, STANDARD);
    const b = seated(table);
    b.arenas.sit(seekOf(a));
    b.wire.drop();
    b.wire.open();
    expect(b.arenas.state).toEqual({ kind: "idle" });
  });
});

describe("arenas: the connection", () => {
  it("arenas: a dropped socket opens the arena again on reconnect", () => {
    const table = lobbyTable();
    const a = opens(table, STANDARD);
    const b = seated(table);
    const first = seekOf(a);
    a.wire.drop();
    expect(b.arenas.seeks).toEqual([]);
    expect(a.arenas.state).toEqual({ kind: "waiting", options: STANDARD, seek: null });
    const before = a.wire.sent.length;
    a.wire.open();
    expect(a.wire.sent[before]).toEqual({ type: "seek", options: STANDARD });
    table.settle();
    const [again] = b.arenas.seeks;
    expect(again?.options).toEqual(STANDARD);
    expect(again?.id).not.toBe(first);
    expect(seekOf(a)).toBe(again?.id);
  });

  it("arenas: Quick game while not connected goes when the connection opens", () => {
    const table = lobbyTable();
    const a = seated(table);
    a.wire.drop();
    const before = a.wire.sent.length;
    a.arenas.quickGame(STANDARD);
    expect(a.wire.sent).toHaveLength(before);
    expect(a.arenas.problem).toBe(OPENS_LATER);
    a.wire.open();
    expect(a.wire.sent[before]).toEqual({ type: "seek", options: STANDARD });
    table.settle();
    expect(a.arenas.problem).toBeNull();
    expect(seekOf(a)).toBeTypeOf("string");
  });

  it("arenas: Quick game before the first connection says nothing and goes when it opens", () => {
    const table = lobbyTable();
    const a = table.arenas();
    a.arenas.quickGame(LONG);
    expect(a.arenas.problem).toBeNull();
    a.wire.open();
    table.settle();
    expect(a.arenas.state).toMatchObject({ kind: "waiting", options: LONG });
    expect(seekOf(a)).toBeTypeOf("string");
  });

  it("arenas: Sit while not connected sends nothing and says so", () => {
    const table = lobbyTable();
    const a = opens(table, STANDARD);
    const b = seated(table);
    b.wire.drop();
    expect(b.arenas.sit(seekOf(a))).toBe(false);
    expect(b.arenas.state).toEqual({ kind: "idle" });
    expect(b.arenas.problem).toBe(NOT_SENT);
    expect(NOT_SENT).toBe("Not connected, so that wasn't sent. Try again once connected.");
  });

  it("arenas: leave closes the socket for good and the arena with it", () => {
    const table = lobbyTable();
    const a = opens(table, STANDARD);
    const b = seated(table);
    a.arenas.leave();
    expect(a.wire.closed).toBe(true);
    expect(b.arenas.seeks).toEqual([]);
    expect(a.wire.say({ type: "cancel" })).toBe(false);
  });
});

describe("arenas: what goes wrong", () => {
  // Merge with the version check: a stopped socket still took Quick game and Sit as waits.
  it("arenas: a server that no longer serves this version closes the arena and takes nothing more", () => {
    const table = lobbyTable();
    const a = opens(table, STANDARD);
    a.wire.status("outdated");
    const outdated = "Spirecrown has been updated. Reload the page to play online.";
    expect(a.arenas.state).toEqual({ kind: "idle" });
    expect(a.arenas.problem).toBe(outdated);
    const before = a.wire.sent.length;
    a.arenas.quickGame(STANDARD);
    expect(a.arenas.sit("anything")).toBe(false);
    expect(a.wire.sent).toHaveLength(before);
    expect(a.arenas.state).toEqual({ kind: "idle" });
    expect(a.arenas.problem).toBe(outdated);
  });

  it("arenas: the phone apps let the lobby's connection go in the background, and only they", () => {
    const android = { userAgent: "Mozilla/5.0 (Linux; Android 16; wv)", maxTouchPoints: 5 };
    vi.stubGlobal("location", new URL("http://tauri.localhost/play.html"));
    vi.stubGlobal("navigator", android);
    expect(lobbyTable().arenas().wire.options.pauseWhenHidden).toBe(true);
    vi.stubGlobal("location", new URL("https://spirecrown.com/play.html"));
    expect(lobbyTable().arenas().wire.options.pauseWhenHidden).toBe(false);
    vi.unstubAllGlobals();
  });

  it("arenas: an arena past 30 minutes closes and says so", () => {
    const table = lobbyTable();
    const a = opens(table, STANDARD);
    table.clock.now = START + 30 * MINUTE;
    table.sweep();
    expect(a.arenas.state).toEqual({ kind: "idle" });
    expect(a.arenas.problem).toBe(EXPIRED);
    expect(EXPIRED).toBe(
      "Your arena closed after 30 minutes with nobody sitting. Press Quick game to open it again.",
    );
  });

  it("arenas: each refusal has its words", () => {
    for (const reason of Object.keys(REFUSED) as LobbyRefusal[]) {
      const table = lobbyTable();
      const { arenas, wire } = seated(table);
      wire.deliver({ type: "refused", reason });
      expect(arenas.problem, reason).toBe(REFUSED[reason]);
      expect(arenas.problem, reason).not.toBe("");
    }
  });

  it("arenas: a refusal while the room is made leaves the player pairing; busy leaves no arena", () => {
    const table = lobbyTable();
    const a = opens(table, STANDARD);
    const b = seated(table);
    b.arenas.sit(seekOf(a));
    b.wire.deliver({ type: "refused", reason: "pairing" });
    expect(b.arenas.state).toEqual({ kind: "pairing" });

    // The lobby refuses a seek as busy before the arena opens.
    const c = seated(table);
    c.arenas.quickGame(LONG);
    c.wire.deliver({ type: "refused", reason: "busy" });
    expect(c.arenas.state).toEqual({ kind: "idle" });
  });

  it("arenas: tell shows why the player is back, and every change is heard", () => {
    const table = lobbyTable();
    const { arenas } = seated(table);
    const changed = vi.fn();
    arenas.onChange(changed);
    arenas.tell("Your opponent didn't arrive.");
    expect(arenas.problem).toBe("Your opponent didn't arrive.");
    expect(changed).toHaveBeenCalledOnce();
  });
});

// The review of the build.
describe("arenas: what the review found", () => {
  // A refused seek left the arena wanted, so the page said "Your arena is open" with none open.
  it("arenas: a seek refused as too many or unreadable leaves no arena", () => {
    for (const reason of ["rate", "malformed"] as const) {
      const table = lobbyTable();
      const { arenas, wire } = seated(table);
      arenas.quickGame(STANDARD);
      wire.deliver({ type: "refused", reason });
      expect(arenas.state, reason).toEqual({ kind: "idle" });
      expect(arenas.problem, reason).toBe(REFUSED[reason]);
    }
  });

  it("arenas: a refusal while the player's open arena waits keeps it open", () => {
    const table = lobbyTable();
    const a = opens(table, STANDARD);
    a.wire.deliver({ type: "refused", reason: "rate" });
    expect(a.arenas.state).toEqual({ kind: "waiting", options: STANDARD, seek: seekOf(a) });
  });

  // A refusal while the lobby made the room made Sit and Quick game pressable again.
  it("arenas: a refusal while the player's taken arena becomes a room leaves the player pairing", () => {
    const table = lobbyTable();
    const a = opens(table, STANDARD);
    a.wire.deliver({ type: "closed", seek: seekOf(a), why: "taken" });
    a.wire.deliver({ type: "refused", reason: "rate" });
    expect(a.arenas.state).toEqual({ kind: "pairing" });
  });
});
