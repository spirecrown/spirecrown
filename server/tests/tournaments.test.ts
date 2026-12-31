// Tournaments in workerd, with the migrations applied: the routes that make, list, read, and
// cancel them, the Weekly Arena, a tournament's socket, a whole tournament played by bots, the
// room's report to its tournament, the notices, the results in D1, the migration, and the page.
// Each test names the test of the tournaments plan it is.
//
// The clock is the tests': a tournament's start, waves, and end come when a test moves the clock
// and runs the object's alarm, and a room nobody completes ends the same way. The push services are
// stood in (push-services.ts). Where the plan leaves a detail open, the tests fix this much:
//   - A socket's entry is read from the first `you` message of a new socket of the same account,
//     and a message the tournament can't read is answered `refused`, `malformed` (bots.ts).
//   - A start and a wave may come in one alarm or in two, 2 seconds apart.
//   - A tell that fails is one whose answer was lost: the tournament heard it and the room didn't
//     hear back, so the room tells again and the tournament must score the game once. This needs
//     no name for the room's stored `TOLD`.
//   - A bot that didn't arrive resumes once 2 minutes have passed, whatever its rank.
//   - `tournamentPage(request, env, id)`, as `profilePage` is called.
import { env, exports } from "cloudflare:workers";
import {
  applyD1Migrations,
  createScheduledController,
  reset,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SIDES } from "@spirecrown/engine";
import type { Result } from "@spirecrown/engine";
import { CLOSE, isTournamentId, TOURNAMENTS_PER_DAY } from "@spirecrown/protocol";
import type {
  AccountData,
  StandingRow,
  TournamentList,
  TournamentPage,
} from "@spirecrown/protocol";
import { TEAM } from "../../protocol/tests/helpers";
import built from "../../web/tournament.html?raw";
import { insertGame } from "../src/archive";
import { ARRIVAL_MS, DAY_MS, NAMES_MS, PAIRING_MS, RETRY_MS, SWEEP_CRON } from "../src/limits";
import { onFire, scoreGame } from "../src/sheet";
import type { Scored } from "../src/sheet";
import type { GameOutcome } from "../src/tournament";
import type { TournamentObject } from "../src/tournament-object";
import { tournamentPage } from "../src/tournament-page";
import worker from "../src/worker";
import { bot, entryOf, playOut, sit, taken } from "./bots";
import type { Bot, Seated, Strategy } from "./bots";
import {
  confirm,
  idOf,
  newAddress,
  openTournament,
  ORIGIN,
  problemOf,
  profileOf,
  read,
  request,
  rowOf,
  rows,
  run,
  signUp,
} from "./clients";
import type { TournamentSocket } from "./clients";
import { builtAt, headOf, metaOf, tagsOf, titleOf } from "./head";
import { HOUR, MINUTE, SECOND } from "./helpers";
import { device, noticeIn, pushes, sentPushes, standInPushServices } from "./push-services";

/**
 * The clock stands at 04:00 UTC on Wednesday 9 December 2037 as each test begins: when the daily
 * trigger fires. It is years ahead of the real clock, by which workerd runs an object's alarm on
 * its own once its time has passed, so that only the tests run them.
 */
const NOW = Date.UTC(2037, 11, 9, 4);
/** When the next Weekly Arena starts. */
const SATURDAY = Date.UTC(2037, 11, 12, 17);

/** What `POST /api/tournaments` is asked. */
interface Asked {
  startsAt: number;
  minutes: number;
  turnTime: "standard" | "long";
  rated: boolean;
  listed: boolean;
}

// Every tournament socket a test opens, closed after it.
const opened: TournamentSocket[] = [];

standInPushServices();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

// Each test starts with no accounts, no tournaments, and no rooms.
afterEach(async () => {
  vi.useRealTimers();
  for (const { socket, closed } of opened.splice(0)) {
    if (socket.readyState === WebSocket.OPEN) socket.close(1000);
    await closed;
  }
  await reset();
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});

/** A rated hour of Standard turns, listed, that starts in five minutes; or as changed. */
function asked(over: Partial<Asked> = {}): Asked {
  return {
    startsAt: Date.now() + 5 * MINUTE,
    minutes: 60,
    turnTime: "standard",
    rated: true,
    listed: true,
    ...over,
  };
}

/** Asks to make a tournament with this session, and gives the answer. */
function create(cookie: string | null, body: unknown = asked()): Promise<Response> {
  return request("/api/tournaments", { cookie, body });
}

/** The id of a tournament this session made, as `asked` asks for one; the request must succeed. */
async function created(cookie: string, over: Partial<Asked> = {}): Promise<string> {
  const response = await create(cookie, asked(over));
  expect(response.status).toBe(201);
  return (await read<{ id: string }>(response)).id;
}

/** A socket to the tournament, a guest's unless a session is given, that heard it first. */
async function visit(id: string, cookie: string | null = null) {
  const socket = await openTournament(id, cookie);
  opened.push(socket);
  return { socket, heard: await socket.nextOfType("tournament") };
}

/** The entry a new socket of this session hears first: the account's, as the tournament has it. */
async function entryFor(id: string, cookie: string) {
  const { socket } = await visit(id, cookie);
  return (await socket.nextOfType("you")).entry;
}

/** A bot, as bots.ts signs one up, in the tournament. */
async function player(name: string, id: string, strategy?: Strategy, rating?: number) {
  const entrant = await bot(name, id, strategy, rating);
  opened.push(entrant.socket);
  return entrant;
}

function stubOf(id: string) {
  return env.TOURNAMENTS.getByName(id);
}

/** Moves the clock to `at` and runs the tournament's alarm. */
async function alarmAt(id: string, at: number): Promise<void> {
  vi.setSystemTime(at);
  expect(await runDurableObjectAlarm(stubOf(id))).toBe(true);
}

/** When the tournament starts and ends, as D1 has it. */
async function timesOf(id: string) {
  const [row] = await rows<{ starts_at: number; minutes: number }>(
    "SELECT starts_at, minutes FROM tournaments WHERE id = ?",
    id,
  );
  if (!row) throw new Error(`no tournament ${id}`);
  return { startsAt: row.starts_at, end: row.starts_at + row.minutes * MINUTE };
}

/** `GET /api/tournaments/<id>`, signed out, as anyone may ask. */
function pageAt(id: string, page?: number): Promise<Response> {
  return request(`/api/tournaments/${id}${page ? `?page=${page}` : ""}`, { method: "GET" });
}

/** What the API answers for the tournament, which must exist. */
async function pageOf(id: string, page?: number): Promise<TournamentPage> {
  const response = await pageAt(id, page);
  expect(response.status).toBe(200);
  return read<TournamentPage>(response);
}

/** The listed tournaments, as the list page reads them. */
async function listed(): Promise<TournamentList> {
  const response = await request("/api/tournaments", { method: "GET" });
  expect(response.status).toBe(200);
  return read<TournamentList>(response);
}

/** Fires the daily Cron Trigger. */
function sweep(): Promise<void> {
  return worker.scheduled(createScheduledController({ cron: SWEEP_CRON }), env);
}

interface WeeklyRow {
  id: string;
  starts_at: number;
}

/** The Weekly Arenas in D1, by their start. */
function weeklies(): Promise<WeeklyRow[]> {
  return rows<WeeklyRow>(
    "SELECT id, starts_at FROM tournaments WHERE kind = 'weekly' ORDER BY starts_at",
  );
}

/** The next Weekly Arena's id, once the daily trigger has made it. */
async function weeklyArena(): Promise<string> {
  await sweep();
  const [row] = await weeklies();
  if (!row) throw new Error("the trigger made no Weekly Arena");
  return row.id;
}

/**
 * Gives the account this many rated games on record: each a game in the archive, and a change
 * that leaves the rating where it was.
 */
async function ratedGames(name: string, games: number): Promise<void> {
  const account = await idOf(name);
  for (let game = 0; game < games; game++) {
    const row = rowOf();
    await insertGame(env.DB, row);
    await run(
      `INSERT INTO rating_changes (game_id, account_id, at, side, rating_before,
         deviation_before, volatility_before, rating, deviation, volatility)
       VALUES (?, ?, ?, 'north', 1500, 350, 0.06, 1500, 350, 0.06)`,
      row.id,
      account,
      Date.now(),
    );
  }
}

/**
 * Runs the tournament's alarm until a wave has paired someone, and gives each room's two bots. The
 * alarm that starts the tournament may leave the first wave to the next, `PAIRING_MS` later.
 */
async function wave(id: string, bots: Bot[]): Promise<Map<string, [Bot, Bot]>> {
  for (let alarms = 0; alarms < 3; alarms++) {
    expect(await runDurableObjectAlarm(stubOf(id))).toBe(true);
    const seats = new Map<string, Bot[]>();
    for (const each of bots) {
      const entry = await entryOf(each);
      if (entry?.state === "playing" && entry.room) {
        seats.set(entry.room, [...(seats.get(entry.room) ?? []), each]);
      }
    }
    if (seats.size > 0) {
      const rooms = new Map<string, [Bot, Bot]>();
      for (const [room, [first, second, ...others]] of seats) {
        if (!first || !second || others.length > 0) throw new Error(`${room} isn't a pair's`);
        rooms.set(room, [first, second]);
      }
      return rooms;
    }
    vi.setSystemTime(Date.now() + PAIRING_MS);
  }
  throw new Error("no wave paired anyone");
}

/** Waits until the tournament has heard how these bots' rooms went: none is still playing. */
function freed(bots: Bot[]): Promise<void> {
  return vi.waitFor(
    async () => {
      for (const each of bots) expect((await entryOf(each))?.state, each.name).not.toBe("playing");
    },
    { timeout: 10 * SECOND },
  );
}

/** Seats both bots in their room and plays the game out: its id in the archive. */
async function playRoom(room: string, pair: [Bot, Bot]): Promise<string> {
  const seats = await Promise.all(pair.map((each) => sit(each, room)));
  const games = await Promise.all(seats.map((seat) => (seat ? playOut(seat) : null)));
  const [game] = games;
  if (!game) throw new Error(`no game was played in ${room}`);
  expect(games).toEqual([game, game]);
  return game;
}

/**
 * The tournament starts, and the bots, who all surrender on their first turn, play its first
 * wave: the games in the archive.
 */
async function firstWave(id: string, bots: Bot[]): Promise<string[]> {
  vi.setSystemTime((await timesOf(id)).startsAt);
  const games = [];
  for (const [room, pair] of await wave(id, bots)) games.push(await playRoom(room, pair));
  await freed(bots);
  return games;
}

/** A tournament its first wave was played in, at its end: the standings are in D1. */
async function finished(id: string, bots: Bot[]): Promise<number> {
  await firstWave(id, bots);
  const { end } = await timesOf(id);
  await alarmAt(id, end);
  return end;
}

/** The keys the tournament's object has stored. */
function stored(id: string): Promise<string[]> {
  return runInDurableObject(stubOf(id), async (_instance, state) => [
    ...(await state.storage.list()).keys(),
  ]);
}

/** "bot01", "bot02", and so on: names that sort in the order they were made. */
function botName(index: number): string {
  return `bot${String(index + 1).padStart(2, "0")}`;
}

describe("making and cancelling", () => {
  // Plan, test 27.
  it("POST /api/tournaments makes a player's tournament, and the thirteenth in a day is refused", async () => {
    const { cookie } = await signUp("mira");
    const response = await create(cookie);
    expect(response.status).toBe(201);
    const { id } = await read<{ id: string }>(response);
    expect(id).toHaveLength(8);
    expect(isTournamentId(id)).toBe(true);
    expect(await rows("SELECT * FROM tournaments WHERE id = ?", id)).toEqual([
      {
        id,
        kind: "player",
        created_by: await idOf("mira"),
        created_at: NOW,
        starts_at: NOW + 5 * MINUTE,
        minutes: 60,
        turn_time: "standard",
        rated: 1,
        listed: 1,
        rated_games: null,
        status: "created",
        players: 0,
        winner_id: null,
      },
    ]);

    const { heard } = await visit(id);
    expect(heard.info).toEqual({
      id,
      kind: "player",
      name: "Arena by mira",
      startsAt: NOW + 5 * MINUTE,
      minutes: 60,
      turnTime: "standard",
      rated: true,
      listed: true,
      status: "created",
      players: 0,
      ratedGames: null,
      creator: "mira",
      winner: null,
    });
    expect(heard.standings).toMatchObject({ page: 1, rows: [] });
    expect(heard.games).toEqual([]);

    // Plan, "Server", tournaments.ts: the list holds the listed ones, by their start.
    const unlisted = await created(cookie, { rated: false, listed: false, turnTime: "long" });
    const later = await created(cookie, { startsAt: NOW + HOUR });
    expect((await listed()).upcoming.map((each) => each.id)).toEqual([id, later]);
    expect((await pageOf(unlisted)).info).toMatchObject({ listed: false, turnTime: "long" });

    for (let made = 4; made <= 12; made++) expect((await create(cookie)).status).toBe(201);
    expect(await problemOf(await create(cookie))).toEqual([409, "tournament-limit"]);
    expect(await rows("SELECT id FROM tournaments")).toHaveLength(12);

    // Another account's requests are refused for what they ask, not for the count.
    const tova = await signUp("tova");
    for (const refused of [
      { rated: true, turnTime: "long" },
      { rated: true, listed: false },
      { minutes: 45 },
      { startsAt: NOW - HOUR },
      { startsAt: NOW + 8 * DAY_MS },
    ] as const) {
      expect(await problemOf(await create(tova.cookie, asked(refused)))).toEqual([
        400,
        "malformed",
      ]);
    }
    expect(await problemOf(await create(tova.cookie, "an arena"))).toEqual([400, "malformed"]);
    expect(await problemOf(await create(null))).toEqual([401, "signed-out"]);
    expect(await rows("SELECT id FROM tournaments")).toHaveLength(12);

    // A day after the twelve, the account may make another.
    vi.setSystemTime(NOW + DAY_MS + 1);
    expect((await create(cookie)).status).toBe(201);
  });

  // Plan, test 30.
  it("only the creator cancels, and only before the start", async () => {
    const mira = await signUp("mira");
    const tova = await signUp("tova");
    const id = await created(mira.cookie);
    const { socket } = await visit(id, tova.cookie);
    const cancel = (tournament: string, cookie: string | null) =>
      request(`/api/tournaments/${tournament}`, { method: "DELETE", cookie });

    expect((await cancel(id, tova.cookie)).status).toBe(403);
    expect((await cancel(id, null)).status).toBe(401);
    expect(await rows("SELECT id FROM tournaments")).toEqual([{ id }]);

    expect((await cancel(id, mira.cookie)).status).toBe(204);
    // Review: the row stays a day, marked cancelled and read by nothing, so that it still counts
    // toward the day's limit. The page is closed so that it doesn't try again.
    expect(await rows("SELECT id, status FROM tournaments")).toEqual([{ id, status: "cancelled" }]);
    expect(await socket.nextOfType("cancelled")).toEqual({ type: "cancelled" });
    expect(await socket.closed).toBe(CLOSE.gone);
    expect(await problemOf(await pageAt(id))).toEqual([404, "not-found"]);
    expect(await problemOf(await cancel(id, mira.cookie))).toEqual([404, "not-found"]);
    const late = await openTournament(id);
    expect(await late.closed).toBe(CLOSE.gone);

    const begun = await created(mira.cookie);
    await alarmAt(begun, (await timesOf(begun)).startsAt);
    expect(await problemOf(await cancel(begun, mira.cookie))).toEqual([409, "started"]);
    expect(await rows("SELECT id, status FROM tournaments WHERE id = ?", begun)).toEqual([
      { id: begun, status: "started" },
    ]);

    // The cancelled one counts: the account has made its twelve once ten more are made.
    for (let made = 3; made <= TOURNAMENTS_PER_DAY; made++) {
      expect((await create(mira.cookie)).status).toBe(201);
    }
    expect(await problemOf(await create(mira.cookie))).toEqual([409, "tournament-limit"]);
    // A day on, the daily sweep deletes it.
    vi.setSystemTime(NOW + DAY_MS);
    await sweep();
    expect(await rows("SELECT id FROM tournaments WHERE status = 'cancelled'")).toEqual([]);
  });
});

describe("the Weekly Arena", () => {
  // Plan, test 28. The trigger fires at 04:00 UTC every day.
  it("the daily trigger makes the next Weekly Arena once", async () => {
    await sweep();
    expect(await rows("SELECT * FROM tournaments")).toEqual([
      {
        id: expect.any(String),
        kind: "weekly",
        created_by: null,
        created_at: NOW,
        starts_at: SATURDAY,
        minutes: 240,
        turn_time: "standard",
        rated: 1,
        listed: 1,
        rated_games: 5,
        status: "created",
        players: 0,
        winner_id: null,
      },
    ]);
    const [first] = await weeklies();
    if (!first) throw new Error("no Weekly Arena");
    expect(isTournamentId(first.id)).toBe(true);
    const { heard } = await visit(first.id);
    expect(heard.info).toMatchObject({
      id: first.id,
      kind: "weekly",
      name: "Weekly Arena",
      startsAt: SATURDAY,
      minutes: 240,
      rated: true,
      ratedGames: 5,
      creator: null,
    });

    // The next days' triggers find it made, up to the hour before it starts.
    for (const at of [NOW, NOW + DAY_MS, SATURDAY - 13 * HOUR]) {
      vi.setSystemTime(at);
      await sweep();
      expect(await weeklies()).toEqual([first]);
    }

    // Once it has started, the next is a week later.
    vi.setSystemTime(SATURDAY + HOUR);
    await sweep();
    const [, second, ...others] = await weeklies();
    expect(others).toEqual([]);
    expect(second?.starts_at).toBe(Date.UTC(2037, 11, 19, 17));
    expect(second?.id).not.toBe(first.id);
  });

  // Review: each part of the list is bounded, so that throwaway accounts can't grow it without
  // end, and the Weekly Arena comes first, so that they can't push it out.
  it("the list shows at most 20 upcoming, the Weekly Arena first", async () => {
    const weekly = await weeklyArena();
    const made = [];
    for (const name of ["mira", "tova"]) {
      const { cookie } = await signUp(name);
      for (let index = 0; index < TOURNAMENTS_PER_DAY; index++) {
        made.push(await created(cookie, { startsAt: NOW + (made.length + 1) * MINUTE }));
      }
    }
    const { upcoming } = await listed();
    expect(upcoming.map(({ id }) => id)).toEqual([weekly, ...made.slice(0, 19)]);
  });

  // Plan, test 29.
  it("the weekly condition counts rated games", async () => {
    const id = await weeklyArena();
    const { cookie } = await signUp("mira");
    await ratedGames("mira", 2);
    const { socket } = await visit(id, cookie);
    socket.send({ type: "join", team: TEAM });
    expect(await socket.nextOfType("refused")).toEqual({
      type: "refused",
      reason: "condition",
      have: 2,
    });
    expect(await entryFor(id, cookie)).toBeNull();

    await ratedGames("mira", 3);
    socket.send({ type: "join", team: TEAM });
    await taken(socket);
    expect(await entryFor(id, cookie)).toMatchObject({ state: "joined", rank: 1, points: 0 });
    const { heard } = await visit(id);
    expect(heard.info.players).toBe(1);
    expect(heard.standings.rows.map(({ name }) => name)).toEqual(["mira"]);
  });
});

describe("a tournament played", () => {
  // Plan, test 31. The four who pass are rated highest, so the opening, which pairs by rating,
  // gives two games drawn by rule 8.4; a draw is a rated game that both players moved in, so those
  // ratings change. A game one player surrenders at once changes none.
  it("sixteen bots play a tournament through to its end", { timeout: 180 * SECOND }, async () => {
    const strategies: Strategy[] = [
      ...Array.from({ length: 4 }, () => "pass" as const),
      ...Array.from({ length: 8 }, () => "surrender" as const),
      ...Array.from({ length: 4 }, () => "wait" as const),
    ];
    const host = await signUp("host");
    const id = await created(host.cookie);
    const bots: Bot[] = [];
    for (const [index, strategy] of strategies.entries()) {
      bots.push(await player(botName(index), id, strategy, 2200 - 100 * index));
    }
    const { startsAt, end } = await timesOf(id);

    /** Each bot's opponent in the last game it played. */
    const last = new Map<string, string>();
    /** How often each bot was paused for not arriving. */
    const absences = new Map<string, number>();
    let paused: Bot[] = [];
    let held: { room: string; seats: Seated[] } | null = null;

    // Six waves five minutes apart, each played out, and a seventh just before pairing closes.
    for (let number = 1; number <= 7; number++) {
      vi.setSystemTime(number < 7 ? startsAt + (number - 1) * 5 * MINUTE : end - 125 * SECOND);
      for (const each of paused) {
        each.socket.send({ type: "join", team: TEAM });
        await taken(each.socket);
      }
      paused = [];

      const rooms = await wave(id, bots);
      expect(bots.length - 2 * rooms.size, `wave ${number}`).toBeLessThanOrEqual(1);
      const voids: { room: string; there: Seated[]; away: Bot[]; points: number[] }[] = [];
      for (const [room, pair] of rooms) {
        const [a, b] = pair;
        const pairing = `${a.name} and ${b.name}, wave ${number}`;
        expect(await a.socket.nextOfType("paired"), pairing).toEqual({
          type: "paired",
          room,
          opponent: b.name,
        });
        expect(await b.socket.nextOfType("paired"), pairing).toEqual({
          type: "paired",
          room,
          opponent: a.name,
        });
        expect(last.get(a.name), pairing).not.toBe(b.name);

        const seats = await Promise.all(pair.map((each) => sit(each, room)));
        const there = seats.filter((seat): seat is Seated => seat !== null);
        if (there.length < 2) {
          const points = [];
          for (const seat of there) points.push((await entryOf(seat.bot))?.points ?? -1);
          voids.push({ room, there, away: pair.filter((_each, seat) => !seats[seat]), points });
        } else if (number === 7 && !held) {
          held = { room, seats: there };
        } else {
          const games = await Promise.all(there.map((seat) => playOut(seat)));
          expect(games[0], pairing).not.toBeNull();
          expect(games[1], pairing).toBe(games[0]);
          last.set(a.name, b.name);
          last.set(b.name, a.name);
        }
      }

      // A room a bot left unopened ends a minute after it was made, with no game.
      if (voids.length > 0) vi.setSystemTime(Date.now() + ARRIVAL_MS);
      for (const { room, there } of voids) {
        expect(await runDurableObjectAlarm(env.ROOMS.getByName(room))).toBe(true);
        for (const seat of there) expect(await playOut(seat)).toBeNull();
      }
      const left = held?.seats.map((seat) => seat.bot) ?? [];
      await freed(bots.filter((each) => !left.includes(each)));
      for (const { there, away, points } of voids) {
        for (const each of away) {
          expect(await entryOf(each), each.name).toMatchObject({ state: "paused", absent: true });
          absences.set(each.name, (absences.get(each.name) ?? 0) + 1);
        }
        for (const [index, seat] of there.entries()) {
          expect(await entryOf(seat.bot), seat.bot.name).toMatchObject({
            state: "waiting",
            points: points[index],
            absent: false,
          });
        }
        paused.push(...away);
      }
    }
    if (!held) throw new Error("no game was left in play");
    expect([...absences].sort()).toEqual(
      bots.filter(({ strategy }) => strategy === "wait").map(({ name }) => [name, 1]),
    );

    const counted = await playedIn(id);
    const ratings = new Map(
      (await rows<{ name: string; rating: number }>("SELECT name, rating FROM accounts")).map(
        ({ name, rating }) => [name, Math.round(rating)],
      ),
    );
    await alarmAt(id, end);

    // Every bot's points are scoreGame's over its games in the archive, which the game left in
    // play isn't among; a game drawn by passes was quick, and scored nothing.
    const sheets = replayed(counted);
    const standings = await finalOf(id);
    expect(standings.map(({ rank }) => rank)).toEqual(bots.map((_each, index) => index + 1));
    expect(standings.map(({ name }) => name).sort()).toEqual(bots.map(({ name }) => name));
    for (const row of standings) {
      const sheet = sheets.get(row.name) ?? [];
      expect(JSON.parse(row.results), row.name).toEqual(sheet.map(({ points }) => points));
      expect(row.points, row.name).toBe(sheet.reduce((sum, { points }) => sum + points, 0));
      expect(row.fire, row.name).toBe(onFire(sheet) ? 1 : 0);
      expect(row.performance, row.name).not.toBeNull();
      expect(row.rating, row.name).toBe(ratings.get(row.name));
    }
    const draws = [...sheets.values()].flat().filter(({ outcome }) => outcome === "drew");
    expect(draws.length).toBeGreaterThanOrEqual(4);
    for (const { turns, points } of draws) {
      expect(turns).toBeLessThan(20);
      expect(points).toBe(0);
    }

    // Ranked by points, then performance, then rating, then name; and rank 1 is the winner.
    const ranked = [...standings].sort(
      (a, b) =>
        b.points - a.points ||
        (b.performance ?? 0) - (a.performance ?? 0) ||
        b.rating - a.rating ||
        (a.name < b.name ? -1 : 1),
    );
    expect(standings).toEqual(ranked);
    expect(await rows("SELECT status, players, winner_id FROM tournaments")).toEqual([
      { status: "finished", players: 16, winner_id: standings[0]?.account_id },
    ]);
    for (const { name, rank, points } of standings) {
      expect((await profileOf(name)).tournaments, name).toMatchObject([
        { id, name: "Arena by host", rank, players: 16, points },
      ]);
    }

    // The game left in play is finished, a draw that changes both ratings, and counts for
    // nothing: its room tells the tournament, which is over.
    const late = await Promise.all(held.seats.map((seat) => playOut(seat, "pass")));
    expect(late[0]).not.toBeNull();
    await runDurableObjectAlarm(env.ROOMS.getByName(held.room));
    expect(await finalOf(id)).toEqual(standings);
    for (const { bot: each } of held.seats) {
      const row = standings.find(({ name }) => name === each.name);
      expect((await entryOf(each))?.points, each.name).toBe(row?.points);
    }
  });

  // Plan, test 32.
  it("a tournament game's room tells the tournament once, even if the first try fails", async () => {
    const host = await signUp("host");
    const id = await created(host.cookie, { rated: false });
    const bots = [await player("mira", id), await player("tova", id)];
    vi.setSystemTime((await timesOf(id)).startsAt);
    const [[room, pair] = []] = await wave(id, bots);
    if (!room || !pair) throw new Error("nobody was paired");
    const roomStub = env.ROOMS.getByName(room);
    const rebind = (bindings: Partial<Env>) =>
      runInDurableObject(roomStub, (instance: object) => {
        Object.assign(instance, { env: { ...env, ...bindings } });
      });
    /** The tournament as the room reaches it: away, or there with its answer lost. */
    const failing = (reaches: boolean) =>
      ({
        getByName: (name: string) => ({
          played: async (...told: [string, GameOutcome]) => {
            if (reaches) await env.TOURNAMENTS.getByName(name).played(...told);
            throw new Error("The tournament is away.");
          },
        }),
      }) as unknown as Env["TOURNAMENTS"];
    const points = async () => {
      const scores = [];
      for (const each of bots) scores.push((await entryOf(each))?.points);
      return scores.sort();
    };

    // The tournament can't be reached: the game is archived, and both stay in it.
    await rebind({ TOURNAMENTS: failing(false) });
    const told = Date.now();
    await playRoom(room, pair);
    const retry = () =>
      runInDurableObject(roomStub, (_instance, state) => state.storage.getAlarm());
    // The room's alarm was an hour off, for its end, before the try that failed.
    await vi.waitFor(async () => {
      expect(await retry()).toBeGreaterThanOrEqual(told + RETRY_MS);
      expect(await retry()).toBeLessThan(told + MINUTE);
    });
    for (const each of bots) expect(await entryOf(each)).toMatchObject({ state: "playing", room });

    // The retry reaches it, and the answer is lost: the game is scored, and the room tries again.
    await rebind({ TOURNAMENTS: failing(true) });
    expect(await runDurableObjectAlarm(roomStub)).toBe(true);
    for (const each of bots) expect(await entryOf(each)).toMatchObject({ state: "waiting" });
    expect(await points()).toEqual([0, 2]);
    expect(await retry()).toBeLessThan(Date.now() + MINUTE);

    // The same result told a second time scores nothing more.
    await rebind({});
    expect(await runDurableObjectAlarm(roomStub)).toBe(true);
    expect(await points()).toEqual([0, 2]);
    const { heard } = await visit(id);
    expect(heard.standings.rows.map(({ results }) => results)).toEqual([[2], [0]]);
  });

  // A game's end and its sockets' closing can each tell the tournament at nearly the same moment.
  // The second starts each number of steps into the first, past the step where the first is done.
  it("a result told twice at once scores once, wherever in the first the second comes", async () => {
    const host = await signUp("host");
    const id = await created(host.cookie, { rated: false });
    const bots = [await player("mira", id), await player("tova", id)];
    const { startsAt } = await timesOf(id);
    const outcome: GameOutcome = {
      kind: "played",
      game: "g",
      result: { kind: "win", winner: "north", by: "surrender" },
      turns: 1,
      ratings: { north: null, south: null },
    };
    for (let steps = 0; steps < 25; steps++) {
      vi.setSystemTime(startsAt + steps * 2 * MINUTE);
      const [room = ""] = (await wave(id, bots)).keys();
      await runInDurableObject(stubOf(id), async (tournament) => {
        const first = tournament.played(room, outcome);
        for (let step = 0; step < steps; step++) await null;
        await Promise.all([first, tournament.played(room, outcome)]);
      });
      const { heard } = await visit(id);
      const games = heard.standings.rows.map(({ results }) => results.length);
      expect(games, `${steps} steps in`).toEqual([steps + 1, steps + 1]);
    }
  });

  // Plan, test 33.
  it("a paired player who is away is pushed, and one with no page is told the start", async () => {
    const host = await signUp("host");
    const id = await created(host.cookie, { rated: false });
    const mira = await player("mira", id);
    const tova = await player("tova", id);
    const phones = {
      mira: await device(mira.cookie, "mira"),
      tova: await device(tova.cookie, "tova"),
    };
    const { startsAt } = await timesOf(id);

    // Tova closed the page before the start; Mira's is open in a hidden tab.
    tova.socket.socket.close(1000);
    await tova.socket.closed;
    mira.socket.send({ type: "away", away: true });
    await taken(mira.socket);
    await alarmAt(id, startsAt);
    await sentPushes(1);
    expect(pushes[0]?.url).toBe(phones.tova.endpoint);
    expect(pushes[0]?.headers.get("TTL")).toBe(String(HOUR / SECOND));
    expect(await noticeIn(pushes[0], phones.tova)).toEqual({
      kind: "started",
      tournament: id,
      name: "Arena by host",
    });

    // Tova opens the page and is waiting; the wave pairs them, and only Mira isn't looking.
    const { socket } = await visit(id, tova.cookie);
    vi.setSystemTime(startsAt + PAIRING_MS);
    expect(await runDurableObjectAlarm(stubOf(id))).toBe(true);
    const paired = await socket.nextOfType("paired");
    expect(paired.opponent).toBe("mira");
    expect(await mira.socket.nextOfType("paired")).toEqual({ ...paired, opponent: "tova" });
    await sentPushes(2);
    expect(pushes[1]?.url).toBe(phones.mira.endpoint);
    expect(pushes[1]?.headers.get("TTL")).toBe(String(ARRIVAL_MS / SECOND));
    expect(await noticeIn(pushes[1], phones.mira)).toEqual({
      kind: "paired",
      room: paired.room,
      opponent: "tova",
      tournament: id,
    });
  });

  // Review: the object's own entry points log what they throw as a server error, as a room's and
  // the lobby's do, so that a tournament that stops pairing leaves a line to find.
  it("what the tournament's object throws is logged as a server error", async () => {
    const { cookie } = await signUp("host");
    const id = await created(cookie);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // A signed-in player's socket, closing.
    const closing = {
      close: () => undefined,
      deserializeAttachment: () => ({ account: { id: "a", name: "mira" }, page: 1, away: false }),
    } as unknown as WebSocket;
    try {
      const thrown = await runInDurableObject(
        stubOf(id),
        async (instance: TournamentObject, state) => {
          // An entry the object can't read, so that it can't load the tournament.
          await state.storage.put("player:a", null);
          return instance.webSocketClose(closing).then(
            () => null,
            (error: unknown) => error,
          );
        },
      );
      expect(thrown).toBeInstanceOf(TypeError);
      expect(logged).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          event: "server-error",
          where: "tournament",
          message: expect.stringContaining("TypeError"),
        }),
      );
    } finally {
      logged.mockRestore();
    }
  });
});

describe("the results", () => {
  // Plan, test 34. Twelve bots play six games, so six have 2 points and the standings are two
  // pages.
  it(
    "a finished tournament is read from D1, and its object is gone after an hour",
    { timeout: 60 * SECOND },
    async () => {
      const host = await signUp("host");
      const id = await created(host.cookie, { rated: false });
      const bots = [];
      for (let index = 0; index < 12; index++) bots.push(await player(botName(index), id));
      const end = await finished(id, bots);

      const first = await pageOf(id);
      const rowsOf = ({ standings }: TournamentPage): StandingRow[] => standings?.rows ?? [];
      expect(first.info).toMatchObject({
        id,
        name: "Arena by host",
        creator: "host",
        status: "finished",
        players: 12,
        winner: { name: rowsOf(first)[0]?.name, points: 2 },
      });
      expect(first.standings).toMatchObject({ page: 1, pages: 2 });
      expect(rowsOf(first).map(({ rank }) => rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(rowsOf(first).map(({ points }) => points)).toEqual([2, 2, 2, 2, 2, 2, 0, 0, 0, 0]);
      expect(rowsOf(first)[0]).toEqual({
        rank: 1,
        name: expect.stringMatching(/^bot\d\d$/),
        rating: { rating: 1500, provisional: true },
        points: 2,
        results: [2],
        fire: false,
        paused: false,
      });
      expect(await pageOf(id, 1)).toEqual(first);

      const second = await pageOf(id, 2);
      expect(second.info).toEqual(first.info);
      expect(second.standings).toMatchObject({ page: 2, pages: 2 });
      expect(rowsOf(second).map(({ rank }) => rank)).toEqual([11, 12]);
      const names = [...rowsOf(first), ...rowsOf(second)].map(({ name }) => name);
      expect([...names].sort()).toEqual(bots.map(({ name }) => name));

      // Plan, "Server", tournaments.ts: the list's finished tournaments name their winner.
      expect(await listed()).toMatchObject({
        upcoming: [],
        started: [],
        finished: [
          {
            id,
            name: "Arena by host",
            status: "finished",
            players: 12,
            winner: { name: names[0], points: 2 },
          },
        ],
      });

      expect(await stored(id)).not.toEqual([]);
      const { socket } = await visit(id);
      await alarmAt(id, end + HOUR + MINUTE);
      expect(await stored(id)).toEqual([]);
      expect(await pageOf(id)).toEqual(first);
      expect(await pageOf(id, 2)).toEqual(second);
      // Review: the page is closed so that it doesn't try again, as is a page opened later.
      expect(await socket.closed).toBe(CLOSE.gone);
      expect(await (await openTournament(id)).closed).toBe(CLOSE.gone);

      // Review: with the object gone, its creator still can't cancel it, which would delete the
      // results.
      const cancel = await request(`/api/tournaments/${id}`, {
        method: "DELETE",
        cookie: host.cookie,
      });
      expect(await problemOf(cancel)).toEqual([409, "started"]);
      expect(await pageOf(id)).toEqual(first);
      expect(await rows("SELECT rank FROM tournament_players")).toHaveLength(12);
    },
  );

  // Plan, test 35. Neither has a page open at the start, so the start pairs nobody; then both
  // come back and pause.
  it("a tournament with no game is deleted at its end", async () => {
    const host = await signUp("host");
    const id = await created(host.cookie, { rated: false });
    const bots = [await player("mira", id), await player("tova", id)];
    for (const { socket } of bots) {
      socket.socket.close(1000);
      await socket.closed;
    }
    const { startsAt, end } = await timesOf(id);
    await alarmAt(id, startsAt);
    for (const each of bots) {
      const { socket } = await visit(id, each.cookie);
      socket.send({ type: "pause" });
      await taken(socket);
    }
    await alarmAt(id, startsAt + PAIRING_MS);
    for (const each of bots)
      expect(await entryOf(each)).toMatchObject({ state: "paused", room: null });
    expect(await rows("SELECT status, players FROM tournaments")).toEqual([
      { status: "started", players: 2 },
    ]);

    await alarmAt(id, end);
    expect(await rows("SELECT id FROM tournaments")).toEqual([]);
    expect(await rows("SELECT rank FROM tournament_players")).toEqual([]);
    expect(await problemOf(await pageAt(id))).toEqual([404, "not-found"]);
    expect((await listed()).finished).toEqual([]);
  });

  // Review: the standings go to the sockets when they change, not on every wake.
  it("an open page hears the tournament again only when it changes", async () => {
    const { cookie } = await signUp("host");
    const id = await created(cookie);
    const { socket } = await visit(id);
    const { startsAt } = await timesOf(id);
    await alarmAt(id, startsAt);
    expect((await socket.nextOfType("tournament")).info.status).toBe("started");
    await alarmAt(id, startsAt + MINUTE);
    const quiet = new Promise<null>((resolve) => setTimeout(() => resolve(null), 200));
    expect(await Promise.race([socket.nextText(), quiet])).toBeNull();
  });

  // Review: the object reads the names again while it runs; a deleted account is a deleted player
  // in the live standings and the tournament's name, and is paired no more. A joined player's
  // page hears the start as their own entry, with no reload.
  it("a deleted account is a deleted player while the tournament runs", async () => {
    const host = await signUp("host");
    const id = await created(host.cookie, { rated: false });
    const mira = await player("mira", id);
    const tova = await player("tova", id);
    for (const { cookie, passkey } of [host, tova]) {
      await confirm(cookie, passkey);
      expect((await request("/api/account", { method: "DELETE", cookie })).status).toBe(204);
    }

    // tova's page is still open, so she would wait for a pairing as mira does.
    const { startsAt } = await timesOf(id);
    await alarmAt(id, startsAt + NAMES_MS);
    for (;;) {
      const { entry } = await mira.socket.nextOfType("you");
      if (entry?.state === "waiting") break;
    }
    await alarmAt(id, startsAt + NAMES_MS + PAIRING_MS);
    expect(await entryOf(mira)).toMatchObject({ state: "waiting", room: null });
    const { heard } = await visit(id);
    expect(heard.info).toMatchObject({ name: "Arena by a deleted player", creator: null });
    expect(heard.standings.rows.map(({ name }) => name).sort()).toEqual(["mira", null].sort());
  });

  // Plan, test 36.
  it("results stay after an account is deleted, as a deleted player", async () => {
    const host = await signUp("host");
    const id = await created(host.cookie, { rated: false });
    const mira = await player("mira", id);
    const tova = await player("tova", id);
    const own = await created(mira.cookie, { rated: false, startsAt: NOW + 2 * HOUR });
    const end = await finished(id, [mira, tova]);

    await confirm(tova.cookie, tova.passkey);
    const deleted = await request("/api/account", { method: "DELETE", cookie: tova.cookie });
    expect(deleted.status).toBe(204);

    const account = await idOf("mira");
    const kept = await rows<{ rank: number; account_id: string | null; points: number }>(
      "SELECT rank, account_id, points FROM tournament_players WHERE tournament_id = ? ORDER BY rank",
      id,
    );
    expect(kept.map(({ account_id }) => account_id).sort()).toEqual([account, null].sort());
    expect(kept.map(({ points }) => points)).toEqual([2, 0]);
    const page = await pageOf(id);
    expect(page.info.players).toBe(2);
    expect(page.standings?.rows.map(({ name, points }) => ({ name, points }))).toEqual(
      kept.map(({ account_id, points }) => ({ name: account_id ? "mira" : null, points })),
    );
    expect(page.info.winner).toEqual({ name: kept[0]?.account_id ? "mira" : null, points: 2 });

    const mine = kept.find(({ account_id }) => account_id === account);
    const response = await request("/api/account/data", { method: "GET", cookie: mira.cookie });
    expect(response.status).toBe(200);
    const data = await read<AccountData>(response);
    expect(data.tournaments).toEqual([
      {
        tournament: id,
        name: "Arena by host",
        endedAt: new Date(end).toISOString(),
        rank: mine?.rank,
        points: mine?.points,
      },
    ]);
    expect(data.tournamentsCreated).toEqual([
      { tournament: own, startsAt: new Date(NOW + 2 * HOUR).toISOString() },
    ]);
  });
});

describe("the migration", () => {
  const db = () => env.MIGRATION_DB;
  const TOURNAMENT = "k7m2q9xr";

  /** A Weekly Arena that starts at `startsAt`, rated unless told otherwise, with these turns. */
  function tournament(id: string, startsAt: number, turnTime = "standard", rated = 1) {
    return db()
      .prepare(
        `INSERT INTO tournaments (id, kind, created_at, starts_at, minutes, turn_time, rated,
           listed, rated_games)
         VALUES (?, 'weekly', 1000, ?, 240, ?, ?, 1, 5)`,
      )
      .bind(id, startsAt, turnTime, rated);
  }

  // Plan, test 37.
  it("0010 adds the tables and the games column", async () => {
    const earlier = env.TEST_MIGRATIONS.filter(({ name }) => name < "0010");
    expect(earlier).toHaveLength(9);
    await applyD1Migrations(db(), earlier);
    await applyD1Migrations(db(), env.TEST_MIGRATIONS);
    const { results: tables } = await db()
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'tournament%' ORDER BY name",
      )
      .all<{ name: string }>();
    expect(tables.map(({ name }) => name)).toEqual(["tournament_players", "tournaments"]);

    await tournament(TOURNAMENT, 2000).run();
    await db()
      .prepare(
        `INSERT INTO games (id, room, ended_at, expires_at, rules, turn_time, turns, result,
           north_id, south_id, north_signed, south_signed, north_token, south_token, game, rated,
           tournament_id)
         VALUES ('g000000001', 'k7m2q9xr4t', 3000, NULL, 1, 'standard', 12, '{"kind":"draw"}',
           NULL, NULL, 0, 0, 'north', 'south', ?, 0, ?)`,
      )
      .bind(new Uint8Array([31, 139, 8]), TOURNAMENT)
      .run();
    await db()
      .prepare(
        `INSERT INTO tournament_players (tournament_id, rank, account_id, rating, provisional,
           points, results, fire, performance)
         VALUES (?, 1, NULL, 1500, 1, 0, '[0]', 0, 1500)`,
      )
      .bind(TOURNAMENT)
      .run();
    const game = () =>
      db().prepare("SELECT tournament_id FROM games WHERE id = 'g000000001'").first();
    expect(await game()).toEqual({ tournament_id: TOURNAMENT });

    // One Weekly Arena a start, and a rated tournament only with Standard turns.
    await expect(tournament("k7m2q9xs", 2000).run()).rejects.toThrow(/UNIQUE constraint/);
    await expect(tournament("k7m2q9xs", 3000, "long").run()).rejects.toThrow(/CHECK constraint/);
    await tournament("k7m2q9xs", 3000, "long", 0).run();

    await db().prepare("DELETE FROM tournaments WHERE id = ?").bind(TOURNAMENT).run();
    expect(await game()).toEqual({ tournament_id: null });
    const { results: players } = await db().prepare("SELECT rank FROM tournament_players").all();
    expect(players).toEqual([]);
  });
});

describe("the tournament's page", () => {
  /**
   * `tournamentPage`'s answer for `/t/<id>`, with web/tournament.html standing in for the built
   * page (head.ts).
   */
  function pageFor(id: string): Promise<Response> {
    const request = new Request(new URL(`/t/${id}`, ORIGIN), {
      headers: { "cf-connecting-ip": newAddress() },
    });
    return tournamentPage(request, { ...env, ASSETS: builtAt("/tournament", built) }, id);
  }

  // Plan, test 38.
  it("GET /t/<id> names the tournament in its head", async () => {
    const id = await weeklyArena();
    const page = await pageFor(id);
    expect(page.status).toBe(200);
    expect(page.headers.get("Cache-Control")).toBe("no-cache");
    const head = headOf(await page.text());
    const tags = tagsOf(head);
    expect(titleOf(head)).toBe("Weekly Arena | Spirecrown");
    const description = "4 hours, Standard turns, rated. Starts Saturday 12 December at 17:00 UTC.";
    expect(metaOf(tags, "description")).toBe(description);
    expect(metaOf(tags, "og:title")).toBe("Weekly Arena");
    expect(metaOf(tags, "og:description")).toBe(description);
    expect(tags.filter((tag) => tag.rel === "canonical")).toEqual([
      { rel: "canonical", href: `https://spirecrown.com/t/${id}` },
    ]);

    const missing = await pageFor("zzzzzzzz");
    expect(missing.status).toBe(404);
    expect(titleOf(headOf(await missing.text()))).toBe(titleOf(headOf(built)));

    // The Worker's own route for /t/<id>, whatever its ASSETS holds.
    const pathAt = (path: string) =>
      exports.default.fetch(new URL(path, ORIGIN), {
        headers: { "cf-connecting-ip": newAddress() },
      });
    expect((await pathAt(`/t/${id}`)).status).toBe(200);
    expect((await pathAt("/t/zzzzzzzz")).status).toBe(404);
  });
});

/** A tournament game in the archive, with its players' names. */
interface Played {
  id: string;
  turns: number;
  result: string;
  north: string;
  south: string;
}

/** The tournament's games in the archive, in the order they ended. */
function playedIn(id: string): Promise<Played[]> {
  return rows<Played>(
    `SELECT g.id, g.turns, g.result, n.name AS north, s.name AS south
     FROM games g JOIN accounts n ON n.id = g.north_id JOIN accounts s ON s.id = g.south_id
     WHERE g.tournament_id = ? ORDER BY g.ended_at, g.id`,
    id,
  );
}

/** Each player's sheet, scored with scoreGame from these games in their order. */
function replayed(games: Played[]): Map<string, Scored[]> {
  const sheets = new Map<string, Scored[]>();
  for (const game of games) {
    const result = JSON.parse(game.result) as Result;
    for (const side of SIDES) {
      const sheet = sheets.get(game[side]) ?? [];
      const won = result.kind === "win" && result.winner === side;
      const outcome = result.kind === "draw" ? "drew" : won ? "won" : "lost";
      sheets.set(game[side], [...sheet, scoreGame(sheet, outcome, game.turns)]);
    }
  }
  return sheets;
}

/** A row of a finished tournament's standings in D1, with its player's name. */
interface Final {
  rank: number;
  name: string;
  account_id: string;
  rating: number;
  points: number;
  results: string;
  fire: number;
  performance: number | null;
}

/** The finished tournament's standings in D1, by rank. */
function finalOf(id: string): Promise<Final[]> {
  return rows<Final>(
    `SELECT p.rank, a.name, p.account_id, p.rating, p.points, p.results, p.fire, p.performance
     FROM tournament_players p JOIN accounts a ON a.id = p.account_id
     WHERE p.tournament_id = ? ORDER BY p.rank`,
    id,
  );
}
