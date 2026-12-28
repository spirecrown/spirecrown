// Profiles in workerd, with the migrations applied: what `GET /api/players/<name>` answers from
// the archive's own rows, the public pages of an account's games, the page `/@/<name>` with its
// head, and the unit types the archive's write keeps for each game. Each test names the test of
// the profiles plan it is.
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Command, Placement, Result, UnitType } from "@spirecrown/engine";
import { INDEXED_GAMES, ratingText, UNITS_SHOWN } from "@spirecrown/protocol";
import type { AccountData, GameHistory, GameListing, Player, Profile } from "@spirecrown/protocol";
import { setupOf } from "../../protocol/tests/helpers";
import built from "../../web/profile.html?raw";
import { sweep } from "../src/accounts";
import { insertGame } from "../src/archive";
import { grown, PROVISIONAL_DEVIATION, ratingView } from "../src/glicko";
import { DAY_MS, GUEST_GAME_MS } from "../src/limits";
import { profilePage } from "../src/profile-page";
import { describe as inWords, ratingPoints } from "../src/profiles";
import { RATING_COLUMNS, ratedOf } from "../src/ratings";
import type { RatingRow } from "../src/ratings";
import type { ArchivedRow } from "../src/room";
import {
  accountSeat,
  act,
  changeIn,
  guestSeat,
  idOf,
  MINUTE_LIMITED,
  moderator,
  newAddress,
  ORIGIN,
  problemOf,
  read,
  request,
  rowOf,
  rows,
  run,
  signUp,
} from "./clients";
import { headOf, metaOf, tagsOf, titleOf } from "./head";
import { HOUR } from "./helpers";

type Open = Extract<Profile, { kind: "open" }>;

const GUEST: Player = { kind: "guest" };
const DELETED: Player = { kind: "deleted" };
const MINUTE = 60 * 1000;
/**
 * The clock stands at noon on 13 December 2026, whenever the tests run: after every seeded game,
 * so that a sign-up, a moderator's reset, and a deletion made in a test come after them all.
 */
const NOW = Date.UTC(2026, 11, 13, 12);
/** Each player passes a turn before South surrenders, so that a rated game changes both ratings. */
const BOTH_MOVE: Command[] = [{ type: "pass" }, { type: "pass" }];
const DRAW: Result = { kind: "draw", by: "passes" };
const SOUTH_WON: Result = { kind: "win", winner: "south", by: "units" };

// D1 keeps its rows from one test to the next in a file: each test starts with no accounts and no
// games, and so, by their foreign keys, with no rating changes, reports, or unit rows.
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await env.DB.batch(
    ["accounts", "challenges", "retired_names", "games"].map((table) =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

function named(name: string): Player {
  return { kind: "account", name };
}

/** An hour of a day of December 2026, in UTC. */
function december(date: number, hour: number): number {
  return Date.UTC(2026, 11, date, hour);
}

/** A team of these unit types. The archive keeps a setup as it is given, so any tiles do. */
function fielding(...types: UnitType[]): Placement[] {
  return types.map((type, x) => ({ type, x, y: 0 }));
}

/** The row with another result than rowOf's, which is North's win. */
function ending(row: ArchivedRow, result: Result): ArchivedRow {
  return { ...row, result, final: { ...row.final, result } };
}

/**
 * The plan's seeded games, after keltz and mira sign up, each written by the archive's own write:
 *
 * 1. 10 December, 10:00: keltz (knight, cleric) beats mira (scout, knight) as North, rated.
 * 2. 10 December, 15:00: mira (scout) beats keltz (knight, pyromancer) as North, rated.
 * 3. 11 December, 12:00: keltz (knight) draws with a guest (cleric) as North.
 * 4. 12 December, 12:00: keltz (cleric, knight) beats mira (cleric) as South.
 */
async function seeded() {
  const keltz = await signUp("keltz");
  const mira = await signUp("mira");
  const [me, her] = [accountSeat(await idOf("keltz")), accountSeat(await idOf("mira"))];
  const games = [
    rowOf(
      {
        endedAt: december(10, 10),
        rated: true,
        seats: { north: me, south: her },
        setup: setupOf(fielding("knight", "cleric"), fielding("scout", "knight")),
      },
      BOTH_MOVE,
    ),
    rowOf(
      {
        endedAt: december(10, 15),
        rated: true,
        seats: { north: her, south: me },
        setup: setupOf(fielding("scout"), fielding("knight", "pyromancer")),
      },
      BOTH_MOVE,
    ),
    ending(
      rowOf({
        endedAt: december(11, 12),
        seats: { north: me, south: guestSeat() },
        setup: setupOf(fielding("knight"), fielding("cleric")),
      }),
      DRAW,
    ),
    ending(
      rowOf({
        endedAt: december(12, 12),
        seats: { north: her, south: me },
        setup: setupOf(fielding("cleric"), fielding("cleric", "knight")),
      }),
      SOUTH_WON,
    ),
  ] as const;
  for (const row of games) expect((await insertGame(env.DB, row)).held).toBe(true);
  return { keltz, mira, games };
}

/** This many more casual games of the account, each a win as North against a guest. */
async function casualGames(name: string, games: number, from = december(12, 13)) {
  const north = accountSeat(await idOf(name));
  for (let index = 0; index < games; index++) {
    const row = rowOf({ endedAt: from + index * MINUTE, seats: { north, south: guestSeat() } });
    await insertGame(env.DB, row);
  }
}

/** `GET /api/players/<name>` and what is under it, signed out, as anyone may ask. */
function playerAt(name: string, rest = ""): Promise<Response> {
  return request(`/api/players/${name}${rest}`, { method: "GET" });
}

/** The profile the API answers for this name, which must be an open account's. */
async function profileOf(name: string): Promise<Open> {
  const response = await playerAt(name);
  expect(response.status).toBe(200);
  const profile = await read<Profile>(response);
  if (profile.kind !== "open") throw new Error(`${name}'s profile is not open`);
  return profile;
}

/** A page of the account's games, as its profile lists them. */
async function gamesOf(name: string, before?: string): Promise<GameHistory> {
  const response = await playerAt(name, `/games${before === undefined ? "" : `?before=${before}`}`);
  expect(response.status).toBe(200);
  return read<GameHistory>(response);
}

/** The game as the account's list shows it. */
function listed(
  row: ArchivedRow,
  side: GameListing["side"],
  opponent: Player,
  outcome: GameListing["outcome"],
  rating: GameListing["rating"] = null,
): GameListing {
  const { id, endedAt, turns, turnTime } = row;
  return { id, endedAt, side, opponent, outcome, turns, turnTime, rating };
}

async function storedRating(name: string): Promise<RatingRow> {
  const [row] = await rows<RatingRow>(
    `SELECT ${RATING_COLUMNS} FROM accounts WHERE name = ?`,
    name,
  );
  if (!row) throw new Error(`no account ${name}`);
  return row;
}

/** A path as the Worker answers it, from its own address unless one is given. */
function pathAt(path: string, address = newAddress()): Promise<Response> {
  return exports.default.fetch(new URL(path, ORIGIN), {
    headers: { "cf-connecting-ip": address },
  });
}

/**
 * `profilePage`'s answer for `/@/<name>`. The tests run before the site is built, when the
 * Worker's own ASSETS has no page to give, so web/profile.html stands in for the built page, at
 * the one path the page is asked for.
 */
function pageFor(name: string): Promise<Response> {
  const ASSETS = {
    fetch: (asked: Request | URL | string) => {
      const { pathname } = new URL(asked instanceof Request ? asked.url : String(asked));
      return Promise.resolve(
        pathname === "/profile"
          ? new Response(built, {
              headers: { "Content-Type": "text/html; charset=utf-8", ETag: '"built"' },
            })
          : new Response(null, { status: 404 }),
      );
    },
  } as unknown as Fetcher;
  const asked = new Request(new URL(`/@/${name}`, ORIGIN), {
    headers: { "cf-connecting-ip": newAddress() },
  });
  return profilePage(asked, { ...env, ASSETS }, name);
}

/** The head's robots tags. */
async function robotsOf(page: Response): Promise<Record<string, string>[]> {
  return tagsOf(headOf(await page.text())).filter((tag) => tag.name === "robots");
}

const NOINDEX = [{ name: "robots", content: "noindex" }];

describe("what a profile answers", () => {
  // Plan, test 3. Every number is counted from four games written through the archive's write.
  // Games 1 and 2 ended on one UTC day, so the chart has one point, the later game's. The answer
  // holds the deviation and never the volatility.
  it("a profile shows the seeded games' totals, units, rating, and chart", async () => {
    const { games } = await seeded();
    const response = await playerAt("keltz");
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-cache");

    const stored = ratedOf(await storedRating("keltz"));
    const [joined] = await rows<{ created_at: number }>(
      "SELECT created_at FROM accounts WHERE name = 'keltz'",
    );
    const [last] = await rows<{ rating: number }>(
      "SELECT rating FROM rating_changes WHERE game_id = ? AND account_id = ?",
      games[1].id,
      await idOf("keltz"),
    );
    if (!joined || !last) throw new Error("no account, or game 2 changed no rating");
    expect(joined.created_at).toBe(NOW);
    expect(await read(response)).toEqual({
      kind: "open",
      name: "keltz",
      joinedAt: joined.created_at,
      rating: {
        ...ratingView(stored, NOW),
        deviation: Math.ceil(grown(stored, NOW).deviation),
        games: 2,
      },
      history: [{ at: games[1].endedAt, rating: Math.round(last.rating), provisional: true }],
      totals: { games: 4, won: 2, lost: 1, drew: 1 },
      units: [
        { unit: "knight", games: 4 },
        { unit: "cleric", games: 2 },
        { unit: "pyromancer", games: 1 },
      ],
    } satisfies Profile);
  });

  // Plan, test 4. The stored deviation is settled, and a year without play makes the live one
  // provisional: the number shown and the question mark come from the same deviation. The
  // volatility is the 0.06 of the ratings plan's test 6, which is where its 110 comes from.
  it("the profile's deviation is the live one, grown since the last rated game", async () => {
    await signUp("keltz");
    const ratedAt = NOW - 365 * DAY_MS;
    await run(
      "UPDATE accounts SET rating = 1612, deviation = 60, volatility = 0.06, rated_at = ? WHERE name = 'keltz'",
      ratedAt,
    );
    const live = grown({ rating: 1612, deviation: 60, volatility: 0.06, ratedAt }, NOW);
    expect(Math.abs(live.deviation - 110)).toBeLessThan(1);

    const { rating } = await profileOf("keltz");
    expect(rating).toEqual({
      rating: 1612,
      provisional: live.deviation > PROVISIONAL_DEVIATION,
      deviation: Math.ceil(live.deviation),
      games: 0,
    });
  });

  // The deviation shown is rounded up, so that it never reads 110 beside a question mark: just
  // above 110 the rating is provisional and the page reads 111. Rated at the request's own time,
  // the live deviation is the stored one.
  it("the deviation shown is above 110 exactly when the rating is provisional", async () => {
    await signUp("keltz");
    for (const [stored, shown, provisional] of [
      [110.3, 111, true],
      [110, 110, false],
      [109.6, 110, false],
    ] as const) {
      await run(
        "UPDATE accounts SET rating = 1612, deviation = ?, volatility = 0.06, rated_at = ? WHERE name = 'keltz'",
        stored,
        NOW,
      );
      expect((await profileOf("keltz")).rating, String(stored)).toEqual({
        rating: 1612,
        provisional,
        deviation: shown,
        games: 0,
      });
    }
  });

  // Plan, test 5. Days are UTC, as every date on the site is.
  it("one rating point a UTC day: the day's last game", () => {
    const at = (date: number, hour: number, minute = 0) => Date.UTC(2026, 11, date, hour, minute);
    expect(ratingPoints([])).toEqual([]);
    expect(
      ratingPoints([
        { at: at(10, 10), rating: 1741.62, deviation: 396.81 },
        { at: at(10, 15), rating: 1650.4, deviation: 320 },
      ]),
    ).toEqual([{ at: at(10, 15), rating: 1650, provisional: true }]);
    expect(
      ratingPoints([
        { at: at(10, 23, 59), rating: 1600.5, deviation: 80 },
        { at: at(11, 0, 1), rating: 1612.49, deviation: 79 },
      ]),
    ).toEqual([
      { at: at(10, 23, 59), rating: 1601, provisional: false },
      { at: at(11, 0, 1), rating: 1612, provisional: false },
    ]);
    const provisional = (deviation: number) =>
      ratingPoints([{ at: at(10, 10), rating: 1500, deviation }]).map((point) => point.provisional);
    expect(provisional(PROVISIONAL_DEVIATION)).toEqual([false]);
    expect(provisional(110.01)).toEqual([true]);
    expect(PROVISIONAL_DEVIATION).toBe(110);
  });

  // Plan, test 6. The lookalike key finds no one: /@/ke1tz must not open keltz's page.
  it("a name matches whatever its case, and the answer spells it as made", async () => {
    await signUp("keltz");
    for (const name of ["keltz", "KELTZ", "Keltz"]) {
      expect((await profileOf(name)).name, name).toBe("keltz");
    }
    expect(await problemOf(await playerAt("ke1tz"))).toEqual([404, "not-found"]);
    expect(await problemOf(await playerAt("k"))).toEqual([404, "not-found"]);
    expect(await problemOf(await playerAt("nobody"))).toEqual([404, "not-found"]);
  });

  // Plan, test 7. Its one game fields seven unit types, each in that one game: the profile shows
  // UNITS_SHOWN of them, ties by type name (the Decisions' "Units played most").
  it("a never-rated account has no rating and no chart", async () => {
    await signUp("keltz");
    const team = fielding(
      "scout",
      "knight",
      "pyromancer",
      "cleric",
      "enchantress",
      "berserker",
      "assassin",
    );
    await insertGame(
      env.DB,
      rowOf({
        seats: { north: accountSeat(await idOf("keltz")), south: guestSeat() },
        setup: setupOf(team, fielding("furgon")),
      }),
    );

    const profile = await profileOf("keltz");
    expect(profile.rating).toBeNull();
    expect(profile.history).toEqual([]);
    expect(profile.totals).toEqual({ games: 1, won: 1, lost: 0, drew: 0 });
    expect(profile.units).toEqual(
      ["assassin", "berserker", "cleric", "enchantress", "knight"].map((unit) => ({
        unit,
        games: 1,
      })),
    );
    expect(UNITS_SHOWN).toBe(5);
  });

  // Plan, test 8. The reset is a moderator's, as moderation's tests do it. The changes before it
  // stay in D1 for the data download, and the profile draws and counts none of them.
  it("after a reset, the rating, the chart, and the rated count start again", async () => {
    await seeded();
    const mod = await moderator("wren");
    const account = await idOf("keltz");
    const reset = await act(mod.cookie, { account, action: "reset-rating", term: "fair-play" });
    expect(reset.status).toBe(200);
    expect(
      await rows("SELECT game_id FROM rating_changes WHERE account_id = ?", account),
    ).toHaveLength(2);

    const before = await profileOf("keltz");
    expect(before.rating).toBeNull();
    expect(before.history).toEqual([]);
    expect(before.totals).toEqual({ games: 4, won: 2, lost: 1, drew: 1 });
    // mira's rating was not reset.
    expect((await profileOf("mira")).rating?.games).toBe(2);

    const again = rowOf(
      {
        endedAt: NOW + HOUR,
        rated: true,
        seats: { north: accountSeat(account), south: accountSeat(await idOf("mira")) },
      },
      BOTH_MOVE,
    );
    await insertGame(env.DB, again);
    const after = await profileOf("keltz");
    expect(after.rating?.games).toBe(1);
    expect(after.history).toEqual([
      {
        at: again.endedAt,
        rating: (await changeIn(again.id, "keltz"))?.after.rating,
        provisional: true,
      },
    ]);
    expect(after.totals.games).toBe(5);
  });

  // The daily sweep deletes the moderation log's rows after three years, a reset's with them; the
  // account keeps when it was reset, so the chart and the count still start after it. The log
  // keeps its rows by the database's own clock, so the reset here is made in 2022.
  it("a reset still starts the chart once the sweep has deleted its log row", async () => {
    const then = Date.UTC(2022, 5, 1, 12);
    vi.setSystemTime(then - DAY_MS);
    const keltz = await signUp("keltz");
    await signUp("mira");
    const account = await idOf("keltz");
    const seats = { north: accountSeat(account), south: accountSeat(await idOf("mira")) };
    await insertGame(env.DB, rowOf({ endedAt: then - HOUR, rated: true, seats }, BOTH_MOVE));
    vi.setSystemTime(then);
    expect((await profileOf("keltz")).rating?.games).toBe(1);
    const mod = await moderator("wren");
    const reset = await act(mod.cookie, { account, action: "reset-rating", term: "fair-play" });
    expect(reset.status).toBe(200);
    const download = await request("/api/account/data", { method: "GET", cookie: keltz.cookie });
    expect((await read<AccountData>(download)).rating.resetAt).toBe(new Date(then).toISOString());

    vi.setSystemTime(NOW);
    await sweep(env.DB, NOW);
    expect(await rows("SELECT id FROM mod_log WHERE account_id = ?", account)).toEqual([]);
    const profile = await profileOf("keltz");
    expect(profile.rating).toBeNull();
    expect(profile.history).toEqual([]);
    expect(profile.totals.games).toBe(1);
  });

  // A casual room seats one account on both sides. Its game counts once, for North, as the
  // account's history lists it, and so do the units: North's, not South's as well.
  it("a game against oneself counts once, with its own side's units", async () => {
    await signUp("keltz");
    const me = accountSeat(await idOf("keltz"));
    const row = rowOf({
      endedAt: december(12, 12),
      seats: { north: me, south: me },
      setup: setupOf(fielding("knight"), fielding("knight", "cleric")),
    });
    await insertGame(env.DB, row);
    const { totals, units } = await profileOf("keltz");
    expect(totals).toEqual({ games: 1, won: 1, lost: 0, drew: 0 });
    expect(units).toEqual([{ unit: "knight", games: 1 }]);
    expect((await gamesOf("keltz")).games.map((game) => game.side)).toEqual(["north"]);
  });

  // Plan, test 9. The closing is a moderator's. Her games stay at their links, and in keltz's list.
  it("a closed account's profile says only that it is closed", async () => {
    await seeded();
    const mod = await moderator("wren");
    const account = await idOf("mira");
    expect((await act(mod.cookie, { account, action: "close", term: "conduct" })).status).toBe(200);

    const closed = await playerAt("MIRA");
    expect(closed.status).toBe(200);
    expect(await read(closed)).toEqual({ kind: "closed", name: "mira" });
    expect(await problemOf(await playerAt("mira", "/games"))).toEqual([403, "closed"]);
    expect((await gamesOf("keltz")).games.map((game) => game.opponent)).toContainEqual(
      named("mira"),
    );

    expect((await act(mod.cookie, { account, action: "reopen" })).status).toBe(200);
    expect((await profileOf("mira")).totals.games).toBe(3);
    expect((await gamesOf("mira")).games).toHaveLength(3);
  });

  // Plan, test 10. The deletion is right after the sign-up, so the session is fresh. The page is
  // asked of the Worker itself, by its own route.
  it("a deleted account's profile is gone, and its opponents' profiles keep the games", async () => {
    const { mira, games } = await seeded();
    const [one, two, three, four] = games;
    const deleted = await request("/api/account", { method: "DELETE", cookie: mira.cookie });
    expect(deleted.status).toBe(204);

    expect(await problemOf(await playerAt("mira"))).toEqual([404, "not-found"]);
    expect(await problemOf(await playerAt("mira", "/games"))).toEqual([404, "not-found"]);
    expect((await pathAt("/@/mira")).status).toBe(404);
    const again = await request("/api/sign-up/options", { body: { name: "mira", terms: true } });
    expect(await problemOf(again)).toEqual([409, "taken"]);

    expect((await profileOf("keltz")).totals).toEqual({ games: 4, won: 2, lost: 1, drew: 1 });
    expect((await gamesOf("keltz")).games.map(({ id, opponent }) => [id, opponent])).toEqual([
      [four.id, DELETED],
      [three.id, GUEST],
      [two.id, DELETED],
      [one.id, DELETED],
    ]);
  });
});

describe("a profile's games", () => {
  // Plan, test 11. The pages are the account history's, asked for by anyone. A rated game shows
  // the change of the account whose list it is, never the opponent's.
  it("a profile's games are the history's pages, public, with the account's own rating change", async () => {
    const { games } = await seeded();
    const [one, two, three, four] = games;
    const changes = [await changeIn(one.id, "keltz"), await changeIn(two.id, "keltz")];
    expect(changes).not.toContain(null);
    const mira = named("mira");

    expect(await gamesOf("KELTZ")).toEqual({
      games: [
        listed(four, "south", mira, "won"),
        listed(three, "north", GUEST, "drew"),
        listed(two, "south", mira, "lost", changes[1]),
        listed(one, "north", mira, "won", changes[0]),
      ],
      next: null,
    });
    const hers = (await gamesOf("mira")).games.at(-1);
    expect(hers).toEqual(
      listed(one, "south", named("keltz"), "lost", await changeIn(one.id, "mira")),
    );
    expect(hers?.rating).not.toEqual(changes[0]);
    expect(await problemOf(await playerAt("nobody", "/games"))).toEqual([404, "not-found"]);

    // Twenty-one newer games make 25: a page of 20, and the rest by the cursor the first gave.
    await casualGames("keltz", 21);
    const first = await gamesOf("keltz");
    expect(first.games).toHaveLength(20);
    const last = first.games.at(-1);
    expect(first.next).toBe(`${last?.endedAt}-${last?.id}`);
    const second = await gamesOf("keltz", first.next ?? "");
    expect(second.games).toHaveLength(5);
    expect(second.next).toBeNull();
    expect(second.games.slice(1).map((game) => game.id)).toEqual(
      [four, three, two, one].map((row) => row.id),
    );
    const all = [...first.games, ...second.games];
    expect(new Set(all.map((game) => game.id)).size).toBe(25);
    const ends = all.map((game) => game.endedAt);
    expect(ends).toEqual([...ends].sort((a, b) => b - a));
  });
});

describe("the profile's page", () => {
  const MARK = "The Spirecrown mark";

  // Plan, test 12. A link preview's crawler runs no script, so the head names the player. The
  // description is the Decisions' sentence, and `describe` writes it.
  it("the page is the built profile.html, named for the player in its head", async () => {
    await seeded();
    const profile = await profileOf("keltz");
    if (!profile.rating) throw new Error("keltz is not rated");
    const description = `keltz plays Spirecrown. Rated ${ratingText(profile.rating)} over 2 rated games, with 4 games in all. Joined 13 December 2026.`;
    expect(inWords(profile)).toBe(description);

    for (const name of ["keltz", "KELTZ"]) {
      const page = await pageFor(name);
      expect(page.status, name).toBe(200);
      expect(page.headers.get("Cache-Control")).toBe("no-cache");
      expect(page.headers.has("ETag")).toBe(false);
      const head = headOf(await page.text());
      const tags = tagsOf(head);
      expect(titleOf(head)).toBe("keltz | Spirecrown");
      expect(metaOf(tags, "description")).toBe(description);
      expect(tags.filter((tag) => tag.rel === "canonical")).toEqual([
        { rel: "canonical", href: "https://spirecrown.com/@/keltz" },
      ]);
      const expected: Record<string, string> = {
        "og:type": "profile",
        "og:site_name": "Spirecrown",
        "og:title": "keltz",
        "og:description": description,
        "og:url": "https://spirecrown.com/@/keltz",
        "profile:username": "keltz",
        "og:image": "https://spirecrown.com/apple-touch-icon.png",
        "og:image:type": "image/png",
        "og:image:width": "180",
        "og:image:height": "180",
        "og:image:alt": MARK,
        "twitter:card": "summary",
        "twitter:image:alt": MARK,
      };
      for (const [key, content] of Object.entries(expected)) {
        expect(metaOf(tags, key), key).toBe(content);
      }
    }

    // The Worker's own route for /@/<name>, whatever its ASSETS holds.
    const routed = await pathAt("/@/keltz");
    expect(routed.status).toBe(200);
    expect(routed.headers.get("Cache-Control")).toBe("no-cache");

    // The Decisions' example, and the two other descriptions.
    const example: Open = {
      kind: "open",
      name: "keltz",
      joinedAt: december(10, 12),
      rating: { rating: 1612, provisional: false, deviation: 62, games: 48 },
      history: [],
      totals: { games: 120, won: 64, lost: 50, drew: 6 },
      units: [],
    };
    expect(inWords(example)).toBe(
      "keltz plays Spirecrown. Rated 1612 over 48 rated games, with 120 games in all. Joined 10 December 2026.",
    );
    const unrated: Open = {
      ...example,
      rating: null,
      totals: { games: 1, won: 1, lost: 0, drew: 0 },
    };
    expect(inWords(unrated)).toBe(
      "keltz plays Spirecrown, with 1 game in all. Joined 10 December 2026.",
    );
    expect(inWords({ kind: "closed", name: "mira" })).toBe("This account is closed.");
  });

  // Plan, test 13. Lichess's rule: a page with fewer than 10 games is kept out of search engines.
  it("a profile with fewer than 10 games is noindex; with 10 it is not", async () => {
    await seeded();
    expect(await robotsOf(await pageFor("keltz"))).toEqual(NOINDEX);
    await casualGames("keltz", 5);
    expect(await robotsOf(await pageFor("keltz"))).toEqual(NOINDEX);
    await casualGames("keltz", 1, december(12, 20));
    expect((await profileOf("keltz")).totals.games).toBe(INDEXED_GAMES);
    expect(INDEXED_GAMES).toBe(10);
    expect(await robotsOf(await pageFor("keltz"))).toEqual([]);

    const mod = await moderator("wren");
    const account = await idOf("keltz");
    expect((await act(mod.cookie, { account, action: "close", term: "conduct" })).status).toBe(200);
    const closed = await pageFor("keltz");
    expect(closed.status).toBe(200);
    const head = headOf(await closed.text());
    expect(tagsOf(head).filter((tag) => tag.name === "robots")).toEqual(NOINDEX);
    expect(titleOf(head)).toBe("keltz | Spirecrown");
    expect(metaOf(tagsOf(head), "description")).toBe("This account is closed.");
  });

  // Plan, test 14. The page's own script then shows No such player.
  it("a profile of no one is 404 with the page as built", async () => {
    await signUp("keltz");
    for (const name of ["nobody", "ke1tz", "k"]) {
      const page = await pageFor(name);
      expect(page.status, name).toBe(404);
      expect(page.headers.get("Cache-Control")).toBe("no-cache");
      expect(await page.text(), name).toBe(built);
    }
    const head = headOf(built);
    expect(tagsOf(head).filter((tag) => tag.name === "robots")).toEqual(NOINDEX);
    expect(titleOf(head)).not.toMatch(/nobody|keltz/);
    expect(tagsOf(head).filter((tag) => tag.rel === "canonical")).toEqual([]);
    expect((await pathAt("/@/nobody")).status).toBe(404);
  });

  // A link checker or a preview's crawler may ask with HEAD first, as for a game's page.
  it("a profile's page answers HEAD, and refuses other methods", async () => {
    await signUp("keltz");
    const asked = (method: string) =>
      exports.default.fetch(new URL("/@/keltz", ORIGIN), {
        method,
        headers: { "cf-connecting-ip": newAddress() },
      });
    const head = await asked("HEAD");
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    const posted = await asked("POST");
    expect(posted.status).toBe(405);
    expect(posted.headers.get("Allow")).toBe("GET, HEAD");
  });

  // Plan, test 15. A profile costs three reads, so an address can open 20 a minute.
  it("ARCHIVE_LIMIT counts profile reads", MINUTE_LIMITED, async () => {
    await signUp("keltz");
    const address = newAddress();
    const reads = ["/@/keltz", "/api/players/keltz", "/api/players/keltz/games"];
    for (let count = 0; count < 60; count++) {
      const path = reads[count % reads.length] ?? "";
      expect((await pathAt(path, address)).status, `${count}: ${path}`).toBe(200);
    }
    for (const path of reads) expect((await pathAt(path, address)).status, path).toBe(429);
    expect(await problemOf(await pathAt("/api/players/keltz", address))).toEqual([429, "rate"]);
    expect((await pathAt("/api/players/keltz", newAddress())).status).toBe(200);
  });
});

describe("the units the archive keeps", () => {
  function unitsOf(game: string) {
    return rows("SELECT side, unit FROM game_units WHERE game_id = ? ORDER BY side, unit", game);
  }

  // Plan, test 16. The outbox delivers a game at least once, so it may be written twice.
  it("the archive's write keeps each side's unit types once, and a second write adds none", async () => {
    await signUp("keltz");
    const row = rowOf({
      seats: { north: accountSeat(await idOf("keltz")), south: guestSeat() },
      setup: setupOf(fielding("knight", "knight", "cleric", "knight"), fielding("scout", "scout")),
    });
    const kept = [
      { side: "north", unit: "cleric" },
      { side: "north", unit: "knight" },
      { side: "south", unit: "scout" },
    ];
    expect(await insertGame(env.DB, row)).toEqual({ held: true, ratings: null });
    expect(await unitsOf(row.id)).toEqual(kept);
    expect(await insertGame(env.DB, row)).toEqual({ held: true, ratings: null });
    expect(await unitsOf(row.id)).toEqual(kept);

    // Its only signed-in player's account is gone, so the archive declines the game.
    const declined = rowOf({ seats: { north: accountSeat("0".repeat(26)), south: guestSeat() } });
    expect(await insertGame(env.DB, declined)).toEqual({ held: false, ratings: null });
    expect(await rows("SELECT id FROM games WHERE id = ?", declined.id)).toEqual([]);
    expect(await unitsOf(declined.id)).toEqual([]);
  });

  // Plan, test 17. The unit rows go with their game, by the foreign key.
  it("deleting a game deletes its units", async () => {
    const expired = rowOf({ endedAt: NOW - GUEST_GAME_MS - 1 });
    const recent = rowOf({ endedAt: NOW - DAY_MS });
    for (const row of [expired, recent]) {
      await insertGame(env.DB, row);
      expect(await unitsOf(row.id)).toHaveLength(2);
    }

    await sweep(env.DB, NOW);

    expect(await rows("SELECT id FROM games")).toEqual([{ id: recent.id }]);
    expect(await unitsOf(expired.id)).toEqual([]);
    expect(await unitsOf(recent.id)).toHaveLength(2);
  });
});
