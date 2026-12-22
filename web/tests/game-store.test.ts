// The games kept on the device, from the replays plan's interface (web/src/game-store.ts):
//   KeptGame extends GameRecord: id, endedAt, text, mode, level, side, seed, commitment
//   Shelf: put(game), all() newest first, get(id), remove(id)
//   openShelf(factory = globalThis.indexedDB): Promise<Shelf>
//   keptGame(match, how, endedAt): KeptGame, which is keep-game's, so that the store loads no engine
//   importedGame(record, text, endedAt): KeptGame
//   keepOnce(shelf, game): keeps the game unless the shelf has its id
//   describeGame(game): string, the "about" line
// The IndexedDB behind `openShelf` is checked in real browsers, by web/e2e/replays.spec.ts.
import { RULES_VERSION } from "@spirecrown/engine";
import { commitTo, newSeed } from "@spirecrown/protocol";
import type { Played } from "@spirecrown/protocol";
import { describe, expect, it } from "vitest";
import { describeGame, importedGame, keepOnce, openShelf } from "../src/game-store";
import { keptGame } from "../src/keep-game";
import { Match } from "../src/match";
import { writeRecord } from "../src/record-file";
import { HITS, KNIGHT, memoryShelf, newMatch, setupOf } from "./helpers";
import { ENDED, EXAMPLE_TEXT, exampleGame, keptAs, recordOf } from "./record-helpers";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const LOCAL = { level: null, side: null, seed: null, commitment: null } as const;

describe("game store", () => {
  // Replays plan, test 13: "`keptGame` for a computer game (level `hard`, side `south`) has the
  // match's setup, record, and state, `rules: RULES_VERSION`, a UUID id, and no seed or commitment;
  // for an online game the id is the commitment, and seed and commitment are set."
  it("game store: a finished game is kept with its teams, record, final state, rules version, and how it was played", () => {
    // South, at the screen, surrenders to the computer.
    const { match } = newMatch(KNIGHT, KNIGHT, "north", HITS, ["south"]);
    match.surrender();
    const how = { ...LOCAL, mode: "computer", level: "hard", side: "south" } as const;
    const kept = keptGame(match, how, ENDED);
    expect(kept).toEqual({
      ...how,
      id: kept.id,
      endedAt: ENDED,
      text: writeRecord({ ...recordOf(match), endedAt: ENDED }),
      rules: RULES_VERSION,
      setup: { north: KNIGHT, south: KNIGHT, first: "north" },
      record: [{ by: "south", command: { type: "surrender", side: "south" }, rolls: [] }],
      final: match.state,
    });
    expect(kept.id).toMatch(UUID);
    expect(kept.final.result).toEqual({ kind: "win", winner: "north", by: "surrender" });
    // Each local game has an id of its own.
    expect(keptGame(match, how, ENDED).id).not.toBe(kept.id);

    // An online game, rebuilt from the server's record: North surrendered.
    const seed = newSeed((bytes) => new Uint8Array(bytes).fill(7));
    const commitment = commitTo(seed);
    const entries: Played[] = [
      { by: "north", command: { type: "surrender", side: "north" }, rolls: [] },
    ];
    const setup = { north: KNIGHT, south: KNIGHT, first: "north" } as const;
    const online = Match.replay(setup, entries, {
      humans: ["north"],
      send: () => undefined,
      timeLeftMs: 0,
    });
    const played = { mode: "online", level: null, side: "north", seed, commitment } as const;
    expect(keptGame(online, played, ENDED)).toEqual({
      ...played,
      id: commitment,
      endedAt: ENDED,
      text: writeRecord({ ...recordOf(online), endedAt: ENDED }),
      rules: RULES_VERSION,
      setup,
      record: entries,
      final: online.state,
    });
  });

  // "`importedGame(record, endedAt)`: mode `imported`, no level, side, seed, or commitment." The
  // decision: "a local or imported game's id is `crypto.randomUUID()`." Review: the game keeps
  // the text it came as, which is its file.
  it("game store: a game read from a file or a link is kept as imported", () => {
    const record = recordOf(exampleGame());
    const text = `{From a friend}\n${EXAMPLE_TEXT}`;
    const kept = importedGame(record, text, ENDED);
    expect(kept).toEqual({
      ...record,
      ...LOCAL,
      id: kept.id,
      endedAt: ENDED,
      text,
      mode: "imported",
    });
    expect(kept.id).toMatch(UUID);
  });

  // Review: a kept game's file was written from a replay under the rules of the day it was opened,
  // so a later rules version could name the wrong units, and an online game whose record this page
  // couldn't follow gave a file that didn't read back. The file is now written as the game is
  // kept, and only from a record that replays to how the game ended.
  it("game store: a game is kept with its file, or none when its record doesn't replay to its end", () => {
    const match = exampleGame();
    expect(keptGame(match, { ...LOCAL, mode: "table" }, ENDED).text).toBe(EXAMPLE_TEXT);

    // An online game whose page fell back to the server's state: its record stops short.
    const cut = Match.replay(setupOf(match), match.record.slice(0, 2), {
      humans: ["north"],
      send: () => undefined,
      timeLeftMs: 0,
    });
    cut.adopt(match.state);
    const how = {
      mode: "online",
      level: null,
      side: "north",
      seed: "00",
      commitment: "11",
    } as const;
    expect(keptGame(cut, how, ENDED).text).toBeNull();
  });

  // Review: an online game is heard again on every reconnection after its end, each time as a new
  // match, and was kept again with the time of the reconnection.
  it("game store: a game already kept is kept once, with the time it first ended", async () => {
    const first = keptAs(exampleGame(), { id: "commitment", mode: "online", side: "north" });
    const shelf = memoryShelf();
    await keepOnce(shelf, first);
    await keepOnce(shelf, { ...first, endedAt: ENDED + 60_000 });
    expect(await shelf.all()).toEqual([first]);
  });

  // Replays plan, test 14: "the four modes give "Against the computer (Hard), you as South.",
  // "Two players at one screen.", "Online, you as North.", "Imported."."
  it("game store: the about line says how the game was played", () => {
    const match = exampleGame();
    const about = (how: Parameters<typeof keptAs>[1]) => describeGame(keptAs(match, how));
    expect(about({ mode: "computer", level: "hard", side: "south" })).toBe(
      "Against the computer (Hard), you as South.",
    );
    expect(about({ mode: "computer", level: "easy", side: "north" })).toBe(
      "Against the computer (Easy), you as North.",
    );
    expect(about({ mode: "table" })).toBe("Two players at one screen.");
    expect(about({ mode: "online", side: "north", seed: "00", commitment: "11" })).toBe(
      "Online, you as North.",
    );
    expect(about({ mode: "imported" })).toBe("Imported.");
  });

  // "`openShelf`: ... rejects when IndexedDB is missing": Node has none, as a browser that keeps no
  // data for the site has none, and the pages then say that the game couldn't be saved.
  it("game store: with no IndexedDB, the shelf can't be opened", async () => {
    expect(globalThis.indexedDB).toBeUndefined();
    await expect(openShelf()).rejects.toBeDefined();
  });
});
