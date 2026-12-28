// One tournament (server/src/tournament.ts), with no Durable Object: its players, its waves, its
// scoring, and its standings, on a clock the test moves. Each test names the test of the
// tournaments plan it is.
//
// Where the plan leaves a detail open, the tests fix this much:
// - `new Tournament(record, entrants, pairings, context)`, as helpers.ts's `tournamentOf` builds it;
// - a refused `join` answers the `refused` message's fields, `{ reason, rules?, have? }`, and the
//   time a paused player may resume is read from their entry's `resumeAt`;
// - a game's outcome names no account: the tournament knows both seats from the pairing;
// - `written()` tells a finished tournament that D1 holds its results, at the context's `now`;
// - a wave is made at exactly 2 minutes before the end and not after.
import { describe, expect, it } from "vitest";
import { SIDES, validateTeam } from "@spirecrown/engine";
import type { Placement, Result, Side } from "@spirecrown/engine";
import { isRoomId, STANDINGS_PAGE } from "@spirecrown/protocol";
import type { RatingView } from "@spirecrown/protocol";
import { TEAM } from "../../protocol/tests/helpers";
import type { Scored } from "../src/sheet";
import type { GameOutcome, NewRoom, Tournament } from "../src/tournament";
import { HOUR, MINUTE, OTHER_TEAM, SECOND, START, TOURNAMENT, tournamentOf } from "./helpers";
import type { TournamentPlayer } from "./helpers";

const RATING: RatingView = { rating: 1500, provisional: false };
const NORTH_WINS: Result = { kind: "win", winner: "north", by: "surrender" };
const WON: Scored = { outcome: "won", points: 2, turns: 30 };
/** A draw on a streak, at turn 40. */
const DREW: Scored = { outcome: "drew", points: 2, turns: 40 };
/** When tournamentOf's tournament ends. */
const END = START + HOUR;

/** The account id tournamentOf gives the player of this name. */
function accountOf(name: string): string {
  return name.toUpperCase();
}

/** A join by the player of this name, rated 1500, with the default team and no rated games. */
function join(
  tournament: Tournament,
  name: string,
  { team = TEAM, ratedGames = 0 }: { team?: Placement[]; ratedGames?: number } = {},
) {
  return tournament.join(accountOf(name), name, RATING, team, ratedGames);
}

/** The one room of a wave. */
function onlyRoom(rooms: NewRoom[]): NewRoom {
  const [room] = rooms;
  if (!room || rooms.length > 1) throw new Error(`expected one room, got ${rooms.length}`);
  return room;
}

/** The accounts in a room's seats. */
function seated(room: NewRoom): Record<Side, string> {
  const { north, south } = room.seats;
  if (!north.account || !south.account) throw new Error("a seat has no account");
  return { north: north.account.id, south: south.account.id };
}

/** A game North won by surrender in 30 turns, with these ratings after it if it was rated. */
function northWon(
  ratings: Record<Side, RatingView | null> = { north: null, south: null },
): GameOutcome {
  return { kind: "played", game: "g7m2q9xr4t", result: NORTH_WINS, turns: 30, ratings };
}

/** The standings row of the player of this name. */
function rowOf(tournament: Tournament, name: string) {
  const row = tournament.standings().find((each) => each.name === name);
  if (!row) throw new Error(`${name} is not in the standings`);
  return row;
}

describe("tournament", () => {
  // Plan, test 14.
  it("tournament: a player joins with a valid team and the condition met", () => {
    const { tournament, clock } = tournamentOf();
    expect(join(tournament, "mira")).toBeNull();
    expect(tournament.standings()).toEqual([
      { rank: 1, name: "mira", rating: RATING, points: 0, results: [], fire: false, paused: false },
    ]);

    const eleven: Placement[] = [...TEAM, { type: "scout", x: 0, y: 2 }];
    const rules = validateTeam(eleven);
    expect(rules.length).toBeGreaterThan(0);
    expect(join(tournament, "tova", { team: eleven })).toEqual({ reason: "team", rules });
    expect(tournament.entry("TOVA")).toBeNull();

    const weekly = tournamentOf({ record: { ratedGames: 5 } }).tournament;
    expect(join(weekly, "tova", { ratedGames: 2 })).toEqual({ reason: "condition", have: 2 });
    expect(weekly.standings()).toEqual([]);
    expect(join(weekly, "tova", { ratedGames: 5 })).toBeNull();

    // A join by a player already in is a resume, and counts: 30 in 10 minutes, the first above.
    for (let joins = 2; joins <= 30; joins++)
      expect(join(tournament, "mira"), `${joins}`).toBeNull();
    expect(join(tournament, "mira")).toEqual({ reason: "rate" });
    clock.now = START + 10 * MINUTE + 1;
    expect(join(tournament, "mira")).toBeNull();

    tournament.finish();
    expect(join(tournament, "anna")).toEqual({ reason: "over" });
    expect(tournament.standings()).toHaveLength(1);
  });

  // Plan, test 15.
  it("tournament: leaving before the start removes, pausing after keeps", () => {
    const upcoming = tournamentOf({
      players: [{ name: "mira" }, { name: "tova" }],
      record: { status: "created", startsAt: START + HOUR },
    }).tournament;
    upcoming.pause("MIRA");
    expect(upcoming.standings().map(({ name }) => name)).toEqual(["tova"]);
    expect(upcoming.entry("MIRA")).toBeNull();

    const { tournament } = tournamentOf({
      players: [
        { name: "mira", sheet: [WON], opponents: [1500] },
        { name: "tova", team: OTHER_TEAM },
        { name: "anna" },
      ],
    });
    tournament.pause("MIRA");
    expect(rowOf(tournament, "mira")).toMatchObject({ rank: 1, points: 2, paused: true });
    expect(tournament.entry("MIRA")).toMatchObject({ state: "paused", points: 2, absent: false });
    // The two others are paired, and the paused player is in no room.
    const pair = Object.values(seated(onlyRoom(tournament.wave())));
    expect(pair.sort()).toEqual(["ANNA", "TOVA"]);
    expect(tournament.entry("MIRA")).toMatchObject({ state: "paused", room: null });
  });

  // Review: leaving before the start keeps the joins, so that joining and leaving in turn meets
  // the limit of 30 in 10 minutes as joining alone does.
  it("tournament: leaving before the start resets no join limit", () => {
    const { tournament } = tournamentOf({
      record: { status: "created", startsAt: START + HOUR },
    });
    for (let joins = 1; joins <= 30; joins++) {
      expect(join(tournament, "mira"), `${joins}`).toBeNull();
      expect(tournament.pause("MIRA")).toBeNull();
    }
    expect(join(tournament, "mira")).toEqual({ reason: "rate" });
    expect(tournament.entry("MIRA")).toBeNull();
    tournament.start();
    expect(tournament.record.left).toBeUndefined();
  });

  // Review: names are read again from the accounts; a deleted one is a deleted player, still
  // ranked by their points but paired no more, and a deleted creator names the tournament so.
  it("tournament: a renamed account shows its name, and a deleted one is paired no more", () => {
    const { tournament } = tournamentOf({
      players: [
        { name: "mira", sheet: [WON], opponents: [1500] },
        { name: "tova" },
        { name: "anna" },
      ],
      record: { kind: "player", createdBy: "HOST", creator: "host" },
    });
    tournament.rename(
      new Map([
        ["MIRA", "mirabel"],
        ["ANNA", "anna"],
      ]),
    );
    expect(tournament.standings().map(({ name, points }) => [name, points])).toEqual([
      ["mirabel", 2],
      [null, 0],
      ["anna", 0],
    ]);
    expect(tournament.info()).toMatchObject({ name: "Arena by a deleted player", creator: null });
    expect(Object.values(seated(onlyRoom(tournament.wave()))).sort()).toEqual(["ANNA", "MIRA"]);
    expect(tournament.entry("TOVA")).toMatchObject({ state: "waiting", room: null });
  });

  // Plan, test 16. Nobody has played, so the players stand in order of rating.
  it("tournament: a top-six player waits to resume, the rest don't", () => {
    const names = ["anna", "bo", "cy", "dee", "eli", "fay", "gus"];
    const { tournament, clock } = tournamentOf({
      players: names.map((name, index) => ({ name, rating: 2000 - 100 * index })),
    });
    expect(tournament.entry("CY")?.rank).toBe(3);
    expect(tournament.entry("GUS")?.rank).toBe(7);

    /** Pauses now, and expects a resume to be refused until `delay` has passed, then taken. */
    const pauseFor = (delay: number) => {
      const paused = clock.now;
      tournament.pause("CY");
      expect(tournament.entry("CY")).toMatchObject({ state: "paused", resumeAt: paused + delay });
      clock.now = paused + delay - 1;
      expect(join(tournament, "cy")).toMatchObject({ reason: "resume-later" });
      expect(tournament.entry("CY")).toMatchObject({ state: "paused", resumeAt: paused + delay });
      clock.now = paused + delay;
      expect(join(tournament, "cy")).toBeNull();
      expect(tournament.entry("CY")?.state).toBe("waiting");
    };
    pauseFor(10 * SECOND);
    pauseFor(120 * SECOND);
    pauseFor(120 * SECOND);
    // 20 minutes after the last pause, the next is a first pause again.
    clock.now += 20 * MINUTE;
    pauseFor(10 * SECOND);

    for (let pauses = 0; pauses < 3; pauses++) {
      tournament.pause("GUS");
      expect(tournament.entry("GUS")?.state).toBe("paused");
      expect(join(tournament, "gus")).toBeNull();
      expect(tournament.entry("GUS")?.state).toBe("waiting");
    }
  });

  // Plan, test 17.
  it("tournament: a wave makes rooms with both seats taken", () => {
    const { tournament } = tournamentOf({
      players: [{ name: "mira" }, { name: "tova", team: OTHER_TEAM }],
    });
    const room = onlyRoom(tournament.wave());
    expect(isRoomId(room.room)).toBe(true);
    expect(room.tournament).toEqual({ id: TOURNAMENT, name: "Weekly Arena" });

    const sides = seated(room);
    expect(Object.values(sides).sort()).toEqual(["MIRA", "TOVA"]);
    const entered = {
      MIRA: { name: "mira", team: TEAM },
      TOVA: { name: "tova", team: OTHER_TEAM },
    };
    const playerIn = (side: Side) =>
      Object.entries(entered).find(([id]) => id === sides[side])?.[1];
    for (const side of SIDES) {
      const seat = room.seats[side];
      expect(seat.account).toMatchObject({ id: sides[side], name: playerIn(side)?.name });
      expect(seat.team).toEqual(playerIn(side)?.team);
      // A seat token as newSeatToken draws one: 16 random bytes in base64url.
      expect(seat.token).toMatch(/^[\w-]{22}$/);
      expect(seat.rematch).toBe(false);
    }
    expect(room.seats.north.token).not.toBe(room.seats.south.token);

    for (const account of ["MIRA", "TOVA"]) {
      expect(tournament.entry(account)).toMatchObject({ state: "playing", room: room.room });
    }
    expect(tournament.games()).toEqual([
      { room: room.room, north: playerIn("north")?.name, south: playerIn("south")?.name },
    ]);
    expect(tournament.wave()).toEqual([]);
  });

  // Plan, test 18.
  it("tournament: a game's outcome scores both players once", () => {
    // Anna has no page open, so she isn't paired; but she isn't paused, so the other two are not
    // the only two active.
    const { tournament } = tournamentOf({
      players: [{ name: "mira" }, { name: "tova" }, { name: "anna", waiting: false }],
      record: { rated: true },
    });
    const room = onlyRoom(tournament.wave());
    const { north, south } = seated(room);
    const ratings = {
      north: { rating: 1512, provisional: false },
      south: { rating: 1488, provisional: true },
    };
    tournament.played(room.room, northWon(ratings));

    expect(tournament.entry(north)).toMatchObject({ state: "waiting", points: 2, room: null });
    expect(tournament.entry(south)).toMatchObject({ state: "waiting", points: 0, room: null });
    expect(tournament.games()).toEqual([]);
    // Review: a pairing heard is dropped, so that the stored tournament doesn't grow with each
    // game; hearing it again then changes nothing, as below.
    expect(tournament.pairings).toEqual([]);
    expect(rowOf(tournament, north.toLowerCase())).toMatchObject({
      rank: 1,
      points: 2,
      results: [2],
      rating: ratings.north,
    });
    expect(rowOf(tournament, south.toLowerCase())).toMatchObject({
      points: 0,
      results: [0],
      rating: ratings.south,
    });
    expect(rowOf(tournament, "anna")).toMatchObject({ points: 0, results: [], rating: RATING });

    const rows = tournament.standings();
    tournament.played(room.room, northWon(ratings));
    expect(tournament.standings()).toEqual(rows);

    // Each is the other's last opponent: they aren't paired again while a third player is active,
    // and are once they are the only two.
    expect(tournament.wave()).toEqual([]);
    tournament.pause("ANNA");
    expect(Object.values(seated(onlyRoom(tournament.wave()))).sort()).toEqual(["MIRA", "TOVA"]);
  });

  // Plan, test 19.
  it("tournament: a room with no game pauses whoever didn't arrive", () => {
    const { tournament } = tournamentOf({ players: [{ name: "mira" }, { name: "tova" }] });
    const room = onlyRoom(tournament.wave());
    const { north, south } = seated(room);
    tournament.played(room.room, { kind: "void", arrived: ["north"] });

    expect(tournament.entry(south)).toMatchObject({ state: "paused", absent: true, room: null });
    expect(tournament.entry(north)).toMatchObject({
      state: "waiting",
      points: 0,
      absent: false,
      room: null,
    });
    expect(tournament.standings().map(({ results }) => results)).toEqual([[], []]);
    expect(tournament.games()).toEqual([]);

    // Nobody arrived: both are paused.
    const empty = tournamentOf({ players: [{ name: "mira" }, { name: "tova" }] }).tournament;
    empty.played(onlyRoom(empty.wave()).room, { kind: "void", arrived: [] });
    for (const account of ["MIRA", "TOVA"]) {
      expect(empty.entry(account)).toMatchObject({ state: "paused", absent: true });
    }
  });

  // Plan, test 20, and the last case of test 12.
  it("tournament: no pairing in the last 2 minutes, and games at the end don't count", () => {
    const players: TournamentPlayer[] = [{ name: "mira" }, { name: "tova" }];
    const late = tournamentOf({ players });
    late.clock.now = END - 119 * SECOND;
    expect(late.tournament.wave()).toEqual([]);

    const { tournament, clock } = tournamentOf({ players });
    clock.now = END - 120 * SECOND;
    const room = onlyRoom(tournament.wave());
    clock.now = END;
    tournament.finish();
    const rows = tournament.standings();
    tournament.played(room.room, northWon());
    expect(tournament.standings()).toEqual(rows);
    expect(rows.map(({ points, results }) => ({ points, results }))).toEqual([
      { points: 0, results: [] },
      { points: 0, results: [] },
    ]);
  });

  // Plan, test 21. Each performance is the average of the opponents' ratings, plus 500 for a win:
  // 1700 from wins against 1200 and a draw against 1700, 1650 from 1150 and 1650, and 1500 from
  // wins against 1000.
  it("tournament: the standings order points, then performance, then rating, then name", () => {
    const six = (opponent: number) => ({
      sheet: [WON, WON, DREW],
      opponents: [opponent, opponent, opponent + 500],
    });
    const four = { sheet: [WON, WON], opponents: [1000, 1000] };
    const unplayed = Array.from({ length: 20 }, (_v, index) => ({
      name: `p${String(index + 1).padStart(2, "0")}`,
      rating: 1000,
    }));
    const { tournament } = tournamentOf({
      players: [
        ...unplayed,
        { name: "bo", ...four },
        { name: "al", ...four },
        // The better rating doesn't outrank the better performance.
        { name: "lower", rating: 1900, ...six(1150) },
        { name: "higher", ...six(1200) },
        { name: "zed", rating: 1600, ...four },
      ],
    });

    const rows = tournament.standings();
    expect(rows.slice(0, 6).map(({ name }) => name)).toEqual([
      "higher",
      "lower",
      "zed",
      "al",
      "bo",
      "p01",
    ]);
    expect(rows.map(({ rank }) => rank)).toEqual(rows.map((_v, index) => index + 1));
    expect(rows[0]).toEqual({
      rank: 1,
      name: "higher",
      rating: RATING,
      points: 6,
      results: [2, 2, 2],
      fire: false,
      paused: false,
    });
    expect(rows[3]).toMatchObject({ name: "al", points: 4, results: [2, 2], fire: true });

    expect(STANDINGS_PAGE).toBe(10);
    expect(tournament.page(1)).toEqual({ page: 1, pages: 3, rows: rows.slice(0, 10) });
    expect(tournament.page(2)).toEqual({ page: 2, pages: 3, rows: rows.slice(10, 20) });
    expect(tournament.page(3)).toEqual({ page: 3, pages: 3, rows: rows.slice(20) });
    expect(tournament.page(3).rows.map(({ rank }) => rank)).toEqual([21, 22, 23, 24, 25]);
    expect(tournament.entry("ZED")).toMatchObject({ rank: 3, points: 4, fire: true });
  });

  // Plan, test 22.
  it("tournament: it wakes at the start, every 2 seconds while two wait, and at the end", () => {
    const upcoming = tournamentOf({
      players: [{ name: "mira" }, { name: "tova" }],
      record: { status: "created", startsAt: START + 5 * MINUTE },
    }).tournament;
    expect(upcoming.nextWake()).toBe(START + 5 * MINUTE);

    const alone = tournamentOf({ players: [{ name: "mira" }, { name: "tova", waiting: false }] });
    alone.clock.now = START + 5 * SECOND;
    expect(alone.tournament.nextWake()).toBe(END);

    const { tournament, clock } = tournamentOf({ players: [{ name: "mira" }, { name: "tova" }] });
    clock.now = START + 5 * SECOND;
    expect(tournament.nextWake()).toBe(clock.now + 2 * SECOND);
    // Paired, nobody waits.
    tournament.wave();
    expect(tournament.nextWake()).toBe(END);

    clock.now = END;
    tournament.finish();
    clock.now = END + 3 * SECOND;
    tournament.written();
    expect(tournament.nextWake()).toBe(END + 3 * SECOND + HOUR);
  });
});
