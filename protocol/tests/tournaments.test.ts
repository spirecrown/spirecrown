// Tournaments' shared parts (protocol/src/tournaments.ts and ids.ts): the request that makes one,
// the socket's messages, the numbers, the ids, and the words. Each test names the line of the
// tournaments plan it checks.
import { describe, expect, it } from "vitest";
import {
  isTournamentId,
  newTournamentId,
  ordinal,
  parseTournamentMessage,
  parseTournamentRequest,
  RESULTS_SHOWN,
  resultsText,
  STANDINGS_PAGE,
  STARTS_IN_MINUTES,
  STARTS_WITHIN_DAYS,
  TOURNAMENT_MINUTES,
  tournamentFacts,
  tournamentName,
  TOURNAMENTS_PER_DAY,
  WEEKLY,
} from "../src/index";
import type { TournamentInfo } from "../src/index";
import { TEAM } from "./helpers";

const ID = "k7m2q9xr";
const SATURDAY = Date.UTC(2026, 11, 12, 17);

/** The Weekly Arena as its page is told of it before it starts. */
const WEEKLY_ARENA: TournamentInfo = {
  id: ID,
  kind: "weekly",
  name: "Weekly Arena",
  startsAt: SATURDAY,
  minutes: 240,
  turnTime: "standard",
  rated: true,
  listed: true,
  status: "created",
  players: 23,
  ratedGames: 5,
  creator: null,
  winner: null,
};

describe("tournaments", () => {
  // Plan, test 39.
  it("tournaments: a request is parsed with its rules", () => {
    const request = {
      startsAt: SATURDAY,
      minutes: 120,
      turnTime: "standard",
      rated: true,
      listed: true,
    };
    const casual = { ...request, turnTime: "long", rated: false, listed: false };
    for (const valid of [request, casual, { ...request, rated: false }]) {
      expect(parseTournamentRequest(JSON.stringify(valid))).toEqual(valid);
    }

    const refused: [string, unknown][] = [
      ["rated with Long turns", { ...request, turnTime: "long" }],
      ["rated and unlisted", { ...request, listed: false }],
      ["minutes: 45", { ...request, minutes: 45 }],
      ["an extra key", { ...request, name: "Mira's arena" }],
      ["a daily turn time", { ...casual, turnTime: "day" }],
      ["a start that isn't a whole number", { ...request, startsAt: SATURDAY + 0.5 }],
      ["no start", { ...request, startsAt: undefined }],
    ];
    for (const [what, body] of refused) {
      expect(parseTournamentRequest(JSON.stringify(body)), what).toBeNull();
    }
    expect(parseTournamentRequest("not json")).toBeNull();
  });

  // Plan, test 40.
  it("tournaments: the socket's messages are exactly these", () => {
    const messages = [
      { type: "join", team: TEAM },
      { type: "team", team: TEAM },
      { type: "pause" },
      { type: "page", page: 2 },
      { type: "away", away: true },
      { type: "away", away: false },
    ];
    for (const message of messages) {
      expect(parseTournamentMessage(JSON.stringify(message)), message.type).toEqual(message);
    }

    const eleven = [...TEAM, { type: "scout", x: 0, y: 2 }];
    const refused: [string, unknown][] = [
      ["page 0", { type: "page", page: 0 }],
      ["page 1.5", { type: "page", page: 1.5 }],
      ["a join with 11 units", { type: "join", team: eleven }],
      ["a team change with 11 units", { type: "team", team: eleven }],
      ["a join with no team", { type: "join" }],
      ["a pause with an extra key", { type: "pause", until: SATURDAY }],
      ["away: yes", { type: "away", away: "yes" }],
      ["a message of the room's", { type: "rematch" }],
    ];
    for (const [what, message] of refused) {
      expect(parseTournamentMessage(JSON.stringify(message)), what).toBeNull();
    }
    expect(parseTournamentMessage("not json")).toBeNull();
  });

  // Plan, test 41.
  it("tournaments: names, ordinals, facts, and results read as written", () => {
    expect(tournamentName("weekly", null)).toBe("Weekly Arena");
    expect(tournamentName("player", "mira")).toBe("Arena by mira");
    expect(tournamentName("player", null)).toBe("Arena by a deleted player");

    const ordinals = {
      1: "1st",
      2: "2nd",
      3: "3rd",
      4: "4th",
      11: "11th",
      12: "12th",
      13: "13th",
      21: "21st",
      22: "22nd",
      101: "101st",
      111: "111th",
    };
    for (const [place, words] of Object.entries(ordinals)) {
      expect(ordinal(Number(place))).toBe(words);
    }

    expect(tournamentFacts(WEEKLY_ARENA)).toBe("4 hours, Standard turns, rated.");
    const mine = { ...WEEKLY_ARENA, minutes: 90, turnTime: "long", rated: false } as const;
    expect(tournamentFacts(mine)).toBe("90 minutes, Long turns, casual.");

    expect(resultsText([2, 2, 4, 0])).toBe("2 2 4 0");
    expect(resultsText([])).toBe("");
  });

  // Plan, "Protocol", protocol/src/tournaments.ts: the numbers, each from the Decisions.
  it("tournaments: the lengths, the starts, the limits, and the Weekly Arena are the plan's", () => {
    expect(TOURNAMENT_MINUTES).toEqual([60, 90, 120, 180, 240]);
    expect(STARTS_IN_MINUTES).toEqual([5, 15, 30, 60]);
    expect(STARTS_WITHIN_DAYS).toBe(7);
    expect(TOURNAMENTS_PER_DAY).toBe(12);
    expect(STANDINGS_PAGE).toBe(10);
    expect(RESULTS_SHOWN).toBe(10);
    expect(WEEKLY).toEqual({
      weekday: 6,
      hour: 17,
      minutes: 240,
      turnTime: "standard",
      rated: true,
      ratedGames: 5,
    });
    // Saturday is day 6 of a week that starts on Sunday, as Date counts.
    expect(new Date(SATURDAY).getUTCDay()).toBe(WEEKLY.weekday);
  });

  // Plan, "Protocol", protocol/src/ids.ts.
  it("tournaments: an id is eight characters of the id alphabet", () => {
    expect(isTournamentId(ID)).toBe(true);
    for (const text of ["K7M2Q9XR", "k7m2q9x", "k7m2q9xr4", "k7m2q9xu", "k7m2q9xr4t"]) {
      expect(isTournamentId(text), text).toBe(false);
    }
    const drawn = newTournamentId((bytes) => crypto.getRandomValues(new Uint8Array(bytes)));
    expect(isTournamentId(drawn)).toBe(true);
  });
});
