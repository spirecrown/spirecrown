// What a push notification says, from the notice the server sends (protocol/src/notices.ts). Each
// test names the test of the notifications plan it is. The plan writes its example room as
// ABCDEFGHJK, which isRoomId refuses, since room ids are lowercase; the tests use the same letters
// in lowercase, and the plan's spelling as the room that isn't one.
import { describe, expect, it, vi } from "vitest";
import { noticeWords, PUSH_PATH, readNotice, UNREAD } from "../src/notices";
import type { PushNotice } from "../src/notices";

const ROOM = "abcdefghjk";
const DEADLINE = Date.UTC(2026, 11, 10, 14, 32);
const TURN: PushNotice = { kind: "turn", room: ROOM, opponent: "mira", deadline: DEADLINE };
const SAT: PushNotice = { kind: "sat", room: ROOM, opponent: "mira", rated: true };
const GAME = "k7m2q9xr4t";
const HURRY: PushNotice = { kind: "hurry", room: ROOM, opponent: "mira", deadline: DEADLINE };
const BEGUN: PushNotice = { kind: "begun", room: ROOM, opponent: "mira", deadline: DEADLINE };
const OUTCOMES = ["won", "lost", "drew"] as const;

/** The notice that a daily game against mira ended this way. */
function over(outcome: (typeof OUTCOMES)[number]): PushNotice {
  return { kind: "over", room: ROOM, opponent: "mira", game: GAME, outcome };
}

describe("notices", () => {
  // Plan, test 1.
  it("notices: a turn names the opponent and the deadline by the device's clock", () => {
    const clock = vi.fn(() => "14:32");
    expect(noticeWords(TURN, clock)).toEqual({
      title: "Your turn against mira",
      body: "Give a command by 14:32, or you surrender the game.",
    });
    expect(clock.mock.calls).toEqual([[DEADLINE]]);
    expect(noticeWords({ ...TURN, opponent: null }, clock).title).toBe("Your turn against a guest");
  });

  // Plan, test 2.
  it("notices: an arena notice names who sat and the game", () => {
    const clock = () => "14:32";
    expect(noticeWords(SAT, clock)).toEqual({
      title: "mira sat at your arena",
      body: "Your rated game is starting.",
    });
    expect(noticeWords({ ...SAT, opponent: null, rated: false }, clock)).toEqual({
      title: "A guest sat at your arena",
      body: "Your casual game is starting.",
    });
  });

  // Plan, test 3.
  it("notices: readNotice takes exactly a notice", () => {
    for (const notice of [TURN, SAT, { ...TURN, opponent: null }, { ...SAT, opponent: null }]) {
      expect(readNotice(JSON.stringify(notice))).toEqual(notice);
    }

    const refused: [string, unknown][] = [
      ["an unknown kind", { ...TURN, kind: "ended" }],
      ["a room that isn't a room id", { ...TURN, room: "ABCDEFGHJK" }],
      ["a turn with no deadline", { kind: "turn", room: ROOM, opponent: "mira" }],
      ["an arena notice with rated: yes", { ...SAT, rated: "yes" }],
    ];
    for (const [what, notice] of refused) {
      expect(readNotice(JSON.stringify(notice)), what).toBeNull();
    }
    expect(readNotice("not json")).toBeNull();
  });

  // Plan, "Protocol": the route the page and the service worker post a subscription to, and the
  // words for a payload that can't be read.
  it("notices: the push route and the words for an unreadable payload", () => {
    expect(PUSH_PATH).toBe("/api/push");
    expect(UNREAD).toEqual({
      title: "Spirecrown",
      body: "Something happened in one of your games.",
    });
  });
});

// The daily games plan's tests 4 and 5, each named by its number: a daily game's three notices.
describe("a daily game's notices", () => {
  // Plan, test 4. A daily opponent is always an account, so one with no name was deleted.
  it("notices: a reminder, a joined game, and an end each have their words", () => {
    const clock = () => "Fri 14:32";
    expect(noticeWords(HURRY, clock)).toEqual({
      title: "Time is almost up against mira",
      body: "Give a command by Fri 14:32, or you surrender the game.",
    });
    expect(noticeWords(BEGUN, clock)).toEqual({
      title: "mira joined your game",
      body: "mira moves first. You'll be told when it's your turn.",
    });
    const titles = {
      won: "You won against mira",
      lost: "You lost against mira",
      drew: "Your game against mira was a draw",
    };
    for (const outcome of OUTCOMES) {
      expect(noticeWords(over(outcome), clock)).toEqual({
        title: titles[outcome],
        body: "Your daily game is over. Open it to see how it ended.",
      });
    }
    for (const notice of [HURRY, BEGUN, over("won")]) {
      const { title } = noticeWords({ ...notice, opponent: null } as PushNotice, clock);
      expect(title, notice.kind).toMatch(/a deleted player/i);
    }
  });

  // Plan, test 5.
  it("notices: readNotice takes the new kinds exactly", () => {
    const notices = [HURRY, BEGUN, ...OUTCOMES.map(over), { ...HURRY, opponent: null }];
    for (const notice of notices) expect(readNotice(JSON.stringify(notice))).toEqual(notice);

    const refused: [string, unknown][] = [
      ["an end with an outcome that isn't one", { ...over("lost"), outcome: "lost!" }],
      ["an end whose game id has 9 characters", { ...over("won"), game: GAME.slice(1) }],
      ["a reminder with no deadline", { kind: "hurry", room: ROOM, opponent: "mira" }],
      ["a joined game with an extra key", { ...BEGUN, loud: true }],
    ];
    for (const [what, notice] of refused) {
      expect(readNotice(JSON.stringify(notice)), what).toBeNull();
    }
  });
});

// The tournaments plan's test 42, named by its number: a tournament's two notices.
describe("a tournament's notices", () => {
  const TOURNAMENT = "k7m2q9xr";
  const PAIRED: PushNotice = {
    kind: "paired",
    room: ROOM,
    opponent: "mira",
    tournament: TOURNAMENT,
  };
  const STARTED: PushNotice = { kind: "started", tournament: TOURNAMENT, name: "Weekly Arena" };

  // Plan, test 42. Neither notice tells a time, so the clock isn't asked.
  it("notices: a pairing and a start have their words", () => {
    const clock = vi.fn(() => "14:32");
    expect(noticeWords(PAIRED, clock)).toEqual({
      title: "Your tournament game against mira is ready",
      body: "Open it within a minute to play.",
    });
    expect(noticeWords(STARTED, clock)).toEqual({
      title: "Weekly Arena has begun",
      body: "Open it to be paired.",
    });
    expect(clock).not.toHaveBeenCalled();

    const longest = { ...STARTED, name: "n".repeat(40) };
    for (const notice of [PAIRED, STARTED, longest]) {
      expect(readNotice(JSON.stringify(notice))).toEqual(notice);
    }
    const refused: [string, unknown][] = [
      ["a start whose tournament isn't a tournament id", { ...STARTED, tournament: ROOM }],
      ["a start whose name has 41 characters", { ...STARTED, name: "n".repeat(41) }],
      ["a start with a room", { ...STARTED, room: ROOM }],
      ["a pairing whose tournament isn't a tournament id", { ...PAIRED, tournament: "K7M2Q9XR" }],
      ["a pairing with no room", { ...PAIRED, room: undefined }],
    ];
    for (const [what, notice] of refused) {
      expect(readNotice(JSON.stringify(notice)), what).toBeNull();
    }
  });
});
