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
