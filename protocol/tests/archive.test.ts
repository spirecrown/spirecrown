import { describe, expect, it, vi } from "vitest";
import { apply, createGame, UNITS } from "@spirecrown/engine";
import type { GameState, Result, UnitState } from "@spirecrown/engine";
import {
  commitTo,
  dayAndTime,
  gameDay,
  gameFacts,
  gameTitle,
  gameTitleParts,
  isGameId,
  pictureAlt,
  playerName,
} from "../src/index";
import type { ArchivedGame, Player } from "../src/index";
import { DUEL, setupOf } from "./helpers";

// The archive's shared words and ids. Each test names the test of the game archive plan it is.

const ID = "k7m2q9xr4t";
const ENDED = Date.UTC(2026, 11, 10, 12);

const KELTZ: Player = { kind: "account", name: "keltz" };
const GUEST: Player = { kind: "guest" };

/** A game of the DUEL that South surrendered at once, with what the tests change laid over it. */
function archived(over: Partial<ArchivedGame> = {}): ArchivedGame {
  const setup = setupOf(DUEL, DUEL);
  const surrender = { type: "surrender", side: "south" } as const;
  const final = apply(createGame(setup), surrender).state;
  if (!final.result) throw new Error("the surrender did not end the game");
  return {
    id: ID,
    endedAt: ENDED,
    keptUntil: null,
    rules: 1,
    turnTime: "standard",
    turns: final.turn,
    players: { north: KELTZ, south: GUEST },
    setup,
    seed: "a".repeat(64),
    commitment: commitTo("a".repeat(64)),
    record: [{ by: "south", command: surrender, rolls: [] }],
    final,
    result: final.result,
    ratings: null,
    tournament: null,
    ...over,
  };
}

/** A state whose units are the DUEL's knight, copied to each side with these hit points. */
function boardWith(units: [UnitState["side"], Partial<UnitState>][]): GameState {
  const state = createGame(setupOf(DUEL, DUEL));
  return {
    ...state,
    units: units.map(([side, over], index) => {
      const knight = state.units.find((unit) => unit.side === side);
      if (!knight) throw new Error(`no ${side} knight`);
      return { ...knight, id: `${side === "north" ? "n" : "s"}${index + 1}`, ...over };
    }),
  };
}

describe("the archive's ids", () => {
  // Plan, test 10.
  it("isGameId: ten characters of the id alphabet", () => {
    expect(isGameId(ID)).toBe(true);
    for (const text of ["K7M2Q9XR4T", "k7m2q9xr4", "k7m2q9xr4ti", "k7m2q9xr4u"]) {
      expect(isGameId(text), text).toBe(false);
    }
  });
});

describe("the archive's words", () => {
  // Plan, test 11.
  it("playerName: a name, Guest, or Deleted player", () => {
    expect(playerName(KELTZ)).toBe("keltz");
    expect(playerName(GUEST)).toBe("Guest");
    expect(playerName({ kind: "deleted" })).toBe("Deleted player");
  });

  // Plan, test 12.
  it("gameTitle: both names, North first", () => {
    expect(gameTitle(archived())).toBe("keltz against Guest");
    expect(gameTitle(archived({ players: { north: { kind: "deleted" }, south: KELTZ } }))).toBe(
      "Deleted player against keltz",
    );
  });

  // The game's page links each name, in the title's words and order.
  it("gameTitleParts: each player as the caller gives them, North first", () => {
    const game = archived({ players: { north: KELTZ, south: { kind: "deleted" } } });
    expect(gameTitleParts(game, (player) => player.kind)).toEqual([
      "account",
      " against ",
      "deleted",
    ]);
  });

  // Plan, test 13.
  it("gameFacts: the result, the day, the turns, and the turn time", () => {
    expect(gameFacts(archived({ turns: 42 }))).toBe(
      "North wins: South surrendered. Played on 10 December 2026 over 42 turns, with Standard turns.",
    );

    const draw: Result = { kind: "draw", by: "passes" };
    const base = archived();
    const drawn = archived({
      turns: 1,
      turnTime: "long",
      result: draw,
      final: { ...base.final, result: draw },
    });
    expect(gameFacts(drawn)).toBe(
      "The game is a draw: both players passed three turns in a row (rule 8.4). Played on 10 December 2026 over 1 turn, with Long turns.",
    );
  });

  // The Worker runs in UTC and a browser in its own zone; both must name one day for a game, so a
  // game that ends just after midnight or just before it is still that day, in any zone. Every
  // other date a page writes is the reader's own day.
  it("gameDay: the day in UTC, wherever it is shown; day: the reader's own day", async () => {
    for (const hour of [0, 23]) {
      expect(gameDay(Date.UTC(2026, 11, 10, hour, 30))).toBe("10 December 2026");
    }
    const zone = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
    try {
      vi.resetModules();
      const words = await import("../src/words");
      // 9 pm on 10 December in Los Angeles.
      const evening = Date.UTC(2026, 11, 11, 5);
      expect(words.day(evening)).toBe("10 December 2026");
      expect(words.gameDay(evening)).toBe("11 December 2026");
      expect(words.dayAndTime(evening)).toBe("11 December 2026 at 05:00 UTC");
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  // Leaderboard plan: the time of a refresh, on a 24-hour clock in UTC, as the zone it names.
  it("dayAndTime: the day and the time in UTC, on a 24-hour clock", () => {
    expect(dayAndTime(Date.UTC(2026, 11, 10, 14, 30))).toBe("10 December 2026 at 14:30 UTC");
    expect(dayAndTime(Date.UTC(2026, 11, 10, 0, 5))).toBe("10 December 2026 at 00:05 UTC");
  });

  // Plan, test 14. A shrub is the type with no hit points.
  it("pictureAlt: counts the units left on each side", () => {
    expect(UNITS.shrub.hp).toBe(0);
    const final = boardWith([
      ["north", {}],
      ["north", { hp: 1 }],
      ["north", { type: "shrub", hp: 0, facing: null }],
      ["north", { hp: 0 }],
      ["south", {}],
      ["south", { hp: 0 }],
    ]);
    expect(pictureAlt(final)).toBe(
      "The board at the end of the game, with 3 North units and 1 South unit left.",
    );
    expect(pictureAlt(boardWith([["north", {}]]))).toBe(
      "The board at the end of the game, with 1 North unit and 0 South units left.",
    );
  });
});

// The tournaments plan's test 43, named by its number.
describe("a tournament game's words", () => {
  // Plan, test 43.
  it("archive words: a tournament game says which tournament", () => {
    const game = archived({ turns: 42, tournament: { id: "k7m2q9xr", name: "Weekly Arena" } });
    expect(gameFacts(game)).toBe(
      "North wins: South surrendered. Played on 10 December 2026 over 42 turns, with Standard turns. Part of Weekly Arena.",
    );
    expect(gameFacts(archived({ turns: 42 }))).not.toContain("Part of");
  });
});
