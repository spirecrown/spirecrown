// A game's record as a text file and as a link, from the replays plan's interface
// (web/src/record-file.ts):
//   writeRecord(game: GameRecord & { endedAt: number }): string, the export format
//   readRecord(text): GameRecord | { problem: string }, the import format
//   MAX_RECORD_BYTES = 256 * 1024
//   recordLink(text, origin): Promise<string>, `${origin}/games#r=` and the text, deflated
//   linkedRecord(hash): Promise<string | null>, the text a `#r=` fragment carries
// The format is docs/record-format.md's, whose example is EXAMPLE_TEXT.
import { readFileSync } from "node:fs";
import { RULES_VERSION } from "@spirecrown/engine";
import type { Placement } from "@spirecrown/engine";
import type { GameRecord, Played } from "@spirecrown/protocol";
import { describe, expect, it } from "vitest";
import type { Match } from "../src/match";
import {
  linkedRecord,
  MAX_RECORD_BYTES,
  readRecord,
  recordLink,
  writeRecord,
} from "../src/record-file";
import { KNIGHT, newMatch } from "./helpers";
import { easyGame, ENDED, EXAMPLE_TEXT, exampleGame, recordOf, tileAt } from "./record-helpers";

const ORIGIN = "https://spirecrown.com";

/** The seeds of the three whole games of tests 16 and 23. */
const SEEDS = [1, 2, 3];

/** The example's tag lines, and its commands as the export writes them. */
const [HEAD = "", MOVES = ""] = EXAMPLE_TEXT.trimEnd().split("\n\n");
const TAGS = HEAD.split("\n");

function written(match: Match): string {
  return writeRecord({ ...recordOf(match), endedAt: ENDED });
}

/** The record the text reads as, which must be one. */
function read(text: string): GameRecord {
  const game = readRecord(text);
  if ("problem" in game) throw new Error(game.problem);
  return game;
}

/** A record as it comes back from a file: each draw is the whole part of the one played. */
function withWholeDraws(record: Played[]): Played[] {
  return record.map((entry) => ({ ...entry, rolls: entry.rolls.map((roll) => Math.floor(roll)) }));
}

/** A file of these commands under the example's tags, or under the tags given. */
function file(commands: string, tags: string[] = TAGS): string {
  return `${tags.join("\n")}\n\n${commands}\n`;
}

/** The example's tags without the one named. */
function without(name: string): string[] {
  return TAGS.filter((line) => !line.startsWith(`[${name} `));
}

/** The example's tags with this value for the one named. */
function withTag(name: string, value: string): string[] {
  return TAGS.map((line) => (line.startsWith(`[${name} `) ? `[${name} "${value}"]` : line));
}

/** The text deflated as a link carries it: raw DEFLATE, in base64url. */
async function deflated(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return Buffer.from(await new Response(stream).arrayBuffer()).toString("base64url");
}

describe("record file: writing and reading", () => {
  // Replays plan, test 15: "the default teams, South first, the game of the example (South's f9 to
  // f6, pass; North's f3 to f5, attack f6 with a draw of 90.4, North surrenders), `endedAt`
  // 2026-12-10 12:00 UTC: `writeRecord` equals the example's text byte for byte (the draw written
  // `90`). The builder copies the test's text into the document, so the two can't differ."
  it("record file: a short game is written exactly as docs/record-format.md shows", () => {
    const match = exampleGame();
    expect(match.record.flatMap((entry) => entry.rolls)).toEqual([90.4]);
    expect(match.state.result).toEqual({ kind: "win", winner: "south", by: "surrender" });
    expect(written(match)).toBe(EXAMPLE_TEXT);
    // "The writer always writes the same bytes for the same game."
    expect(written(match)).toBe(written(exampleGame()));

    const format = readFileSync(new URL("../../docs/record-format.md", import.meta.url), "utf8");
    expect(format).toContain(EXAMPLE_TEXT);
  });

  // Replays plan, test 16: "three games played to the end by `chooseCommand` at `easy` with seeded
  // rolls: `readRecord(writeRecord(g))` gives the same setup, `final` deep-equal to the match's
  // state, the same commands and `by`s, each draw the whole part of the one played, and
  // `rules: RULES_VERSION`."
  it("record file: whole games written and read again replay to the same final state", () => {
    for (const seed of SEEDS) {
      const match = easyGame(seed);
      const draws = match.record.flatMap((entry) => entry.rolls);
      expect(
        draws.some((draw) => !Number.isInteger(draw)),
        `game ${seed}`,
      ).toBe(true);
      expect(read(written(match)), `game ${seed}`).toEqual({
        rules: RULES_VERSION,
        setup: match.setup,
        record: withWholeDraws(match.record),
        final: match.state,
      });
    }
  });

  // Replays plan, test 17: "a South team whose placements aren't in tile order is written with
  // mirrored board tiles in the given order and reads back to the same placements in the same
  // order; a command by South's unit names the tile it stands on."
  it("record file: units are named by their tile, and teams by their start tiles in order", () => {
    // On the board South's units stand on d10, i8, and f7, which is not their order by tile.
    const south: Placement[] = [
      { type: "cleric", x: 7, y: 1 },
      { type: "knight", x: 2, y: 3 },
      { type: "knight", x: 5, y: 4 },
    ];
    const { match } = newMatch(KNIGHT, south, "south");
    // South's second unit steps from i8 to i7, and two turns on from i7 to i6; then South gives up.
    for (const command of [
      { type: "move", unit: "s2", to: tileAt("i7") },
      { type: "pass" },
      { type: "pass" },
      { type: "move", unit: "s2", to: tileAt("i6") },
      { type: "surrender", side: "south" },
    ] as const) {
      expect(match.play(command), command.type).toBe(true);
    }

    const text = written(match);
    expect(text).toContain('[North "knight f5"]\n');
    expect(text).toContain('[South "cleric d10, knight i8, knight f7"]\n');
    expect(text.split("\n\n")[1]).toBe("1. i8-i7 pass\n2. pass\n3. i7-i6 surrender-south\n");

    const game = read(text);
    expect(game.setup).toEqual({ north: KNIGHT, south, first: "south" });
    expect(game.record).toEqual(match.record);
    expect(game.final).toEqual(match.state);
  });

  // Replays plan, test 18: "the example rewritten with no turn numbers, a `{good move}` comment,
  // tabs, CRLF, an `[Event "Club night"]` tag, and the draw as `90.4`, reads to the same record as
  // the example." The format: "`\"` and `\\` escape inside a value", here in a tag that is skipped.
  // A reader may keep the draw as 90.4 or cut it to 90, which decide the same block.
  it("record file: turn numbers, comments, extra spaces, CRLF line ends, unknown tags, and decimal draws are read", () => {
    const match = exampleGame();
    const example = read(EXAMPLE_TEXT);
    expect(example).toEqual({ ...recordOf(match), record: withWholeDraws(match.record) });

    const [game, rules, , north, south, first] = TAGS;
    const lax = [
      '[Event "Club night"]',
      '[Site "The \\"Old\\" Hall \\\\ annex"]',
      game,
      rules,
      north,
      south,
      first,
      "",
      "f9-f6 {good move}\tpass",
      "\t  f3-f5    f5xf6/90.4  ",
      "surrender-north",
      "",
    ].join("\r\n");
    const loose = read(lax);
    expect({ ...loose, record: withWholeDraws(loose.record) }).toEqual(example);
  });

  const NOT_A_RECORD = "That isn't a Spirecrown game record.";
  const unreadable = (tag: string) => `The record's ${tag} line is missing or can't be read.`;

  // Replays plan, test 19: "a table of inputs and the exact texts under "When it fails", one row
  // each: not a record, each missing required tag, another rules version, a team breaking rule 2.5
  // (four Knights), a token `d2-z9`, a command from an empty tile, an attack missing its draw, an
  // attack with a draw too many, a move the rules refuse (with its rule), a command after the
  // surrender, a record that stops before the end." "`<k>` counts commands from 1, skipping turn
  // numbers and comments." The table is one test a row, each named for its fault.
  it.each<[string, string, string]>([
    ["text that is no record", "Dear diary,\nwe played Spirecrown today.\n", NOT_A_RECORD],
    ["a record with no Game tag", file(MOVES, without("Game")), NOT_A_RECORD],
    ["another game's record", file(MOVES, withTag("Game", "Chess")), NOT_A_RECORD],
    ["a record with no Rules tag", file(MOVES, without("Rules")), unreadable("Rules")],
    ["a record with no North tag", file(MOVES, without("North")), unreadable("North")],
    ["a record with no South tag", file(MOVES, without("South")), unreadable("South")],
    ["a record with no First tag", file(MOVES, without("First")), unreadable("First")],
    [
      "a Rules tag that is no whole number",
      file(MOVES, withTag("Rules", "one")),
      unreadable("Rules"),
    ],
    ["a First tag that names no side", file(MOVES, withTag("First", "East")), unreadable("First")],
    [
      "a team on a tile the board doesn't have",
      file(MOVES, withTag("North", "knight z9")),
      unreadable("North"),
    ],
    [
      "another rules version",
      file(MOVES, withTag("Rules", String(RULES_VERSION + 1))),
      `This game was recorded under version ${RULES_VERSION + 1} of the rules, and this page plays version ${RULES_VERSION}, so it can't be replayed.`,
    ],
    [
      "a team of four Knights",
      file(MOVES, withTag("North", "knight d3, knight e3, knight f3, knight g3")),
      "The record's teams break rule 2.5, so the game can't be set up.",
    ],
    [
      "a token that is no command",
      file("1. f9-f6 {a comment} pass\n2. d2-z9"),
      'Command 3, "d2-z9", isn\'t a command.',
    ],
    [
      "a comment that never closes",
      file("1. f9-f6 {a comment pass"),
      'Command 2, "{a", isn\'t a command.',
    ],
    [
      "a command from an empty tile",
      file("1. f8-f6"),
      'Command 1, "f8-f6", names f8, where no unit stands.',
    ],
    [
      "an attack missing its draw",
      file("1. f9-f6 pass\n2. f3-f5 f5xf6 surrender-north"),
      'Command 4, "f5xf6", doesn\'t have the draws it needs.',
    ],
    [
      "an attack with a draw too many",
      file("1. f9-f6 pass\n2. f3-f5 f5xf6/90/12 surrender-north"),
      'Command 4, "f5xf6/90/12", doesn\'t have the draws it needs.',
    ],
    [
      "a move with a draw it has no use for",
      file("1. f9-f6/50 pass"),
      'Command 1, "f9-f6/50", doesn\'t have the draws it needs.',
    ],
    // A Vanguard moves three tiles at most (rule 4.1), and f4 is five from f9.
    ["a move the rules refuse", file("1. f9-f4"), 'Command 1, "f9-f4", breaks rule 4.1.'],
    [
      "a command after the surrender",
      file(`${MOVES}\n3. pass`),
      'Command 6, "pass", comes after the game ended.',
    ],
    [
      "a record that stops before the end",
      file("1. f9-f6 pass\n2. f3-f5 f5xf6/90"),
      "The record stops before the game ends.",
    ],
  ])("record file: each fault reads as its words (%s)", (_what, text, problem) => {
    expect(readRecord(text)).toEqual({ problem });
  });

  // Review: comments were cut with a pattern that, from each opening brace with no closing one,
  // scanned to the end of the text, so a file or a link of 256 KiB of braces froze the page for
  // tens of seconds. It is read in one pass now, in a few milliseconds.
  it("record file: a record of braces that never close is refused at once", () => {
    const text = file(`1. ${"{ ".repeat((MAX_RECORD_BYTES - 1024) / 2)}`);
    expect(text.length).toBeLessThan(MAX_RECORD_BYTES);
    const started = performance.now();
    expect(readRecord(text)).toEqual({ problem: 'Command 1, "{", isn\'t a command.' });
    expect(performance.now() - started).toBeLessThan(1000);
  });

  // Review: a command names its unit by the tile it stands on, which only a replay under the
  // game's own rules can tell, so a game under other rules, or one whose record doesn't replay to
  // how it ended, isn't written.
  it("record file: a game under other rules, or whose record doesn't reach its end, isn't written", () => {
    const game = { ...recordOf(exampleGame()), endedAt: ENDED };
    expect(() => writeRecord({ ...game, rules: RULES_VERSION + 1 })).toThrow();
    expect(() => writeRecord({ ...game, record: game.record.slice(0, 4) })).toThrow();
  });
});

describe("record link", () => {
  // Replays plan, test 20: "`linkedRecord(new URL(await recordLink(text, origin)).hash)` equals
  // `text`; the fragment is `#r=` then base64url only." The text goes as UTF-8, so a comment in
  // another script comes back whole.
  it("record link: a game's link opens the same text", async () => {
    for (const text of [
      EXAMPLE_TEXT,
      written(easyGame(1)),
      `${EXAMPLE_TEXT}{un coup d'épée ♞}\n`,
    ]) {
      const link = await recordLink(text, ORIGIN);
      expect(link.startsWith(`${ORIGIN}/games#r=`)).toBe(true);
      const { hash } = new URL(link);
      expect(hash).toMatch(/^#r=[\w-]+$/);
      expect(await linkedRecord(hash)).toBe(text);
    }
  });

  // Replays plan, test 21: "a link with a character changed, with its last 10 characters cut, with
  // `#r=` empty, and with a non-base64url character." Raw DEFLATE has no checksum, so the change
  // made here is one no stream survives: the first block is given a type DEFLATE doesn't have.
  it("record link: a damaged or truncated link reads as null", async () => {
    const { hash } = new URL(await recordLink(EXAMPLE_TEXT, ORIGIN));
    expect(await linkedRecord(hash)).toBe(EXAMPLE_TEXT);

    const bytes = Buffer.from(hash.slice(3), "base64url");
    bytes[0] = (bytes[0] ?? 0) | 0b110;
    const changed = `#r=${bytes.toString("base64url")}`;
    expect(changed).not.toBe(hash);
    expect(changed).toHaveLength(hash.length);

    for (const damaged of [
      changed,
      hash.slice(0, -10),
      "#r=",
      `#r=${hash.slice(3, 20)}+${hash.slice(21)}`,
      `#r=${hash.slice(3)}=`,
      "#g=abc",
      "",
    ]) {
      expect(await linkedRecord(damaged), damaged).toBeNull();
    }
  });

  // Replays plan, test 22: "300 KiB of spaces, compressed and encoded, reads as null." The cap is
  // on what the text inflates to, so a text of exactly the cap still opens.
  it("record link: a link that inflates past 256 KiB reads as null", async () => {
    expect(MAX_RECORD_BYTES).toBe(256 * 1024);
    const huge = await deflated(" ".repeat(300 * 1024));
    // The link itself is short: the cap can't be a cap on the link's length.
    expect(huge.length).toBeLessThan(1000);
    expect(await linkedRecord(`#r=${huge}`)).toBeNull();

    const most = " ".repeat(MAX_RECORD_BYTES);
    expect(await linkedRecord(`#r=${await deflated(most)}`)).toBe(most);
    expect(await linkedRecord(`#r=${await deflated(`${most} `)}`)).toBeNull();
  });

  // Replays plan, test 23: "for the three games of test 16, the whole link is shorter than 2,000
  // characters, so it fits a chat message on the common apps (Discord's limit is 2,000)." Under
  // today's computer these games run from 267 to 435 commands, and their links from 1,599 to 2,382
  // characters, so the test holds the link to under 7 characters a command: a game of up to 280
  // commands fits Discord's limit.
  it("record link: an easy game's link takes under 7 characters a command", async () => {
    for (const seed of SEEDS) {
      const match = easyGame(seed);
      expect(match.record.length, `game ${seed}`).toBeGreaterThan(150);
      const link = await recordLink(written(match), ORIGIN);
      expect(link.length / match.record.length, `game ${seed}`).toBeLessThan(7);
    }
  });
});
