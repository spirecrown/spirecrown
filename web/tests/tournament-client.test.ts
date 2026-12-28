// @vitest-environment jsdom
//
// TournamentClient, the controller between a tournament's socket and the pages that show it
// (web/src/tournament-client.ts), over a stand-in connection whose messages the test delivers.
// Each test names the line of the tournaments plan it checks. Where the plan leaves a detail
// open, the tests fix this much:
//   - The client is made as Arenas is: `new TournamentClient({ id, connect, onPaired })`, and it
//     connects as it is made, to `tournamentSocket(id)`.
//   - What it keeps is read as `info`, `standings` (the plan's "the page", since `page(n)` asks
//     for one), `games`, and `entry`, each null or empty until heard, and `onChange(listener)`
//     tells of each change, as Arenas has it.
//   - It listens to the document for `visibilitychange` by itself, and `close()` ends that.
import { afterEach, describe, expect, it, vi } from "vitest";
import { PROTOCOL_VERSION } from "@spirecrown/protocol/version";
import { rejoining, TournamentClient, tournamentSocket } from "../src/tournament-client";
import { DUEL, TEAM } from "../../protocol/tests/helpers";
import { visibility } from "./dom-helpers";
import { ROOM, TOURNAMENT } from "./helpers";
import { arrive, KELTZ, matchOf, openTable, tournamentGame, WEEKLY_ARENA } from "./online-helpers";
import { entryOf, heard, infoOf, row, tournamentLink } from "./tournament-helpers";

/** A client of the tournament, its socket open, and what it was told of pairings. */
function client() {
  const link = tournamentLink();
  const onPaired = vi.fn<(room: string, opponent: string) => void>();
  const made = new TournamentClient({ id: TOURNAMENT, connect: link.connect, onPaired });
  link.wire.open();
  return { client: made, wire: link.wire, onPaired };
}

afterEach(() => {
  delete (document as { visibilityState?: string }).visibilityState;
});

describe("tournament client", () => {
  // Plan, test 44.
  it("tournament client: it joins, pauses, pages, and hears a pairing", () => {
    const { client: made, wire, onPaired } = client();
    expect(wire.options.url).toBe(tournamentSocket(TOURNAMENT));
    expect(tournamentSocket(TOURNAMENT)).toBe(
      new URL(
        `/api/tournaments/${TOURNAMENT}/socket?v=${PROTOCOL_VERSION}`,
        location.href,
      ).href.replace(/^http/, "ws"),
    );

    made.join(TEAM);
    expect(wire.sent.at(-1)).toEqual({ type: "join", team: TEAM });
    made.team(DUEL);
    expect(wire.sent.at(-1)).toEqual({ type: "team", team: DUEL });
    made.pause();
    expect(wire.sent.at(-1)).toEqual({ type: "pause" });
    made.page(2);
    expect(wire.sent.at(-1)).toEqual({ type: "page", page: 2 });

    expect(onPaired).not.toHaveBeenCalled();
    wire.deliver({ type: "paired", room: ROOM, opponent: "tova" });
    expect(onPaired).toHaveBeenCalledExactlyOnceWith(ROOM, "tova");

    visibility("hidden");
    expect(wire.sent.at(-1)).toEqual({ type: "away", away: true });
    visibility("visible");
    expect(wire.sent.at(-1)).toEqual({ type: "away", away: false });

    // A closed client says no more of the document.
    made.close();
    const said = wire.sent.length;
    visibility("hidden");
    expect(wire.sent).toHaveLength(said);
  });

  // Plan, "Web", tournament-client.ts: "it keeps the info, the page, the games, and the player's
  // entry".
  it("tournament client: it keeps the info, the standings page, the games, and the entry", () => {
    const { client: made, wire } = client();
    const changed = vi.fn();
    made.onChange(changed);
    expect([made.info, made.standings, made.entry]).toEqual([null, null, null]);
    expect(made.games).toEqual([]);

    const info = infoOf({ status: "started" });
    const games = [{ room: ROOM, north: "mira", south: "tova" }];
    const message = { ...heard(info, [row(1, "mira"), row(2, "keltz")]), games };
    wire.deliver(message);
    expect(made.info).toEqual(info);
    expect(made.standings).toEqual(message.standings);
    expect(made.games).toEqual(games);
    expect(changed).toHaveBeenCalledOnce();

    const entry = entryOf({ state: "waiting", rank: 2 });
    wire.deliver({ type: "you", entry });
    expect(made.entry).toEqual(entry);
    wire.deliver({ type: "you", entry: null });
    expect(made.entry).toBeNull();
    expect(changed).toHaveBeenCalledTimes(3);
  });

  // Review: only the game's own players go back into the tournament at its end; a watcher's page
  // would be counted as waiting, and paired.
  it("tournament client: a game's end puts its players back in the tournament, not a watcher", () => {
    const { table, north, south } = tournamentGame();
    const watcher = table.watcher();
    table.settle();
    expect(rejoining(north.game)).toBeNull();
    matchOf(south).surrender();
    table.settle();
    expect(rejoining(north.game)).toEqual(WEEKLY_ARENA);
    expect(rejoining(south.game)).toEqual(WEEKLY_ARENA);
    expect(watcher.game.screen.kind).toBe("over");
    expect(rejoining(watcher.game)).toBeNull();
  });

  // Review: the player who arrived waits again at once when the opponent never does, as the
  // plan has it, not only once back on the tournament's page.
  it("tournament client: a room the opponent never opened puts its player back in the tournament", () => {
    const keltz = arrive(openTable({ tournament: true }), KELTZ, "guest");
    expect(rejoining(keltz.game)).toBeNull();
    keltz.wire.deliver({ type: "refused", reason: "no-room" });
    expect(keltz.game.screen).toEqual({ kind: "absent" });
    expect(rejoining(keltz.game)).toEqual(WEEKLY_ARENA);
  });
});
