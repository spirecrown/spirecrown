// A game's record as text, in the format docs/record-format.md gives, and as a link that carries
// that text, compressed, in the address's fragment.
import { createGame, RULES_VERSION, RuleError } from "@spirecrown/engine";
import type {
  Command,
  Direction,
  GameState,
  Placement,
  Side,
  Tile,
  UnitType,
} from "@spirecrown/engine";
import {
  applyPlayed,
  base64url,
  fromBase64url,
  playedBy,
  replay,
  sameState,
} from "@spirecrown/protocol";
import type { GameRecord, Played, Setup } from "@spirecrown/protocol";
import { resultHeading, SIDE_NAMES } from "./names";
import { parseTile, sameTile, tileName } from "./notation";

/** The most a record may hold, as a file or inflated from a link. */
export const MAX_RECORD_BYTES = 256 * 1024;

const NOT_A_RECORD = "That isn't a Spirecrown game record.";

/** South's units stand on the board turned half round from where the team places them. */
function mirrored({ x, y }: Tile): Tile {
  return { x: 10 - x, y: 10 - y };
}

/** "cleric f1, knight e3": a team as its types and the tiles they start on, in its order. */
function teamText(team: Placement[], side: Side): string {
  return team
    .map((unit) => `${unit.type} ${tileName(side === "north" ? unit : mirrored(unit))}`)
    .join(", ");
}

/** The tile the unit stands on, by which the record names it. */
function tileOf(state: GameState, unit: string): string {
  const found = state.units.find((each) => each.id === unit);
  if (!found) throw new Error(`No unit ${unit} is on the board.`);
  return tileName(found);
}

/** A command as the record writes it, after the state it was given in. */
function commandText(state: GameState, { command, rolls }: Played): string {
  const draws = rolls.map((roll) => `/${Math.floor(roll)}`).join("");
  switch (command.type) {
    case "move":
      return `${tileOf(state, command.unit)}-${tileName(command.to)}${draws}`;
    case "attack":
      return `${tileOf(state, command.unit)}x${tileName(command.target)}${draws}`;
    case "special":
      return `${tileOf(state, command.unit)}*${draws}`;
    case "face":
      return `${tileOf(state, command.unit)}>${command.direction}${draws}`;
    case "surrender":
      return `surrender-${command.side}${draws}`;
    default:
      return `${command.type}${draws}`;
  }
}

function tag(name: string, value: string): string {
  return `[${name} "${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"]`;
}

/**
 * The game's file: its tags, a blank line, and its commands, one turn to a line, each led by the
 * turn's number. The same game always gives the same text. A command names its unit by the tile
 * it stands on, which only a replay under the game's own rules can tell, so it throws for a game
 * under other rules or one whose record doesn't replay to how it ended.
 */
export function writeRecord(game: GameRecord & { endedAt: number }): string {
  const { setup, final } = game;
  if (game.rules !== RULES_VERSION) {
    throw new Error(`The game was played under version ${game.rules} of the rules.`);
  }
  const turns: string[] = [];
  let turn = 0;
  const end = replay(setup, game.record, (before, entry) => {
    const text = commandText(before, entry);
    if (before.turn === turn) turns[turns.length - 1] += ` ${text}`;
    else turns.push(`${before.turn}. ${text}`);
    turn = before.turn;
  });
  if (!sameState(end, final)) throw new Error("The record doesn't replay to how the game ended.");
  const tags = [
    tag("Game", "Spirecrown"),
    tag("Rules", String(game.rules)),
    tag("Date", new Date(game.endedAt).toISOString().slice(0, 10)),
    tag("North", teamText(setup.north, "north")),
    tag("South", teamText(setup.south, "south")),
    tag("First", SIDE_NAMES[setup.first]),
    ...(final.result ? [tag("Result", resultHeading(final.result))] : []),
  ];
  return `${tags.join("\n")}\n\n${turns.join("\n")}\n`;
}

/** The file's tags by name, and what follows them. */
function readTags(text: string): { tags: Map<string, string>; moves: string } {
  const tags = new Map<string, string>();
  const pair = /^\s*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]/;
  let rest = text;
  for (let found = pair.exec(rest); found; found = pair.exec(rest)) {
    const [whole, name = "", value = ""] = found;
    tags.set(name, value.replace(/\\(.)/g, "$1"));
    rest = rest.slice(whole.length);
  }
  return { tags, moves: rest };
}

/** A team written as "type tile, type tile", or null if it can't be read. */
function readTeam(text: string | undefined, side: Side): Placement[] | null {
  if (text === undefined) return null;
  const team: Placement[] = [];
  for (const unit of text.split(",")) {
    const [type, name, ...extra] = unit.trim().split(/\s+/);
    const tile = parseTile(name ?? "");
    if (!type || !tile || extra.length > 0) return null;
    team.push({ type: type as UnitType, ...(side === "north" ? tile : mirrored(tile)) });
  }
  return team;
}

const SIDES_BY_NAME: Record<string, Side> = { North: "north", South: "south" };

const TOKEN =
  /^(?:([a-k]\d+)(?:-([a-k]\d+)|x([a-k]\d+)|(\*)|>([NESW]))|(pass|timeout|surrender-north|surrender-south))((?:\/\d+(?:\.\d+)?)*)$/;

/**
 * The command a token stands for in this state, with its draws, or the problem with it, after
 * `named`, the words that name the token.
 */
function readCommand(state: GameState, token: string, named: string): Played | string {
  const parts = TOKEN.exec(token);
  const [, from, to, target, special, direction, word, draws = ""] = parts ?? [];
  const rolls = draws.split("/").slice(1).map(Number);
  const tiles = [from, to, target].map((name) =>
    name === undefined ? undefined : parseTile(name),
  );
  if (!parts || tiles.includes(null) || rolls.some((roll) => roll >= 100)) {
    return `${named} isn't a command.`;
  }
  let command: Command;
  if (word) {
    command = word.startsWith("surrender-")
      ? { type: "surrender", side: word === "surrender-north" ? "north" : "south" }
      : { type: word as "pass" | "timeout" };
  } else {
    const [at, moveTo, aimedAt] = tiles;
    const unit = at && state.units.find((each) => sameTile(each, at));
    if (!unit) return `${named} names ${from}, where no unit stands.`;
    if (moveTo) command = { type: "move", unit: unit.id, to: moveTo };
    else if (aimedAt) command = { type: "attack", unit: unit.id, target: aimedAt };
    else if (special) command = { type: "special", unit: unit.id };
    else command = { type: "face", unit: unit.id, direction: direction as Direction };
  }
  return { by: playedBy(state, command), command, rolls };
}

/**
 * The game a file holds, replayed under these rules, or the problem that stops it, in the
 * player's words. Turn numbers, comments, extra white space, and unknown tags are skipped.
 */
export function readRecord(text: string): GameRecord | { problem: string } {
  const { tags, moves } = readTags(text);
  const unreadable = (name: string) => ({
    problem: `The record's ${name} line is missing or can't be read.`,
  });
  if (tags.get("Game") !== "Spirecrown") return { problem: NOT_A_RECORD };
  const rules = /^\d+$/.test(tags.get("Rules") ?? "") ? Number(tags.get("Rules")) : null;
  if (rules === null) return unreadable("Rules");
  if (rules !== RULES_VERSION) {
    return {
      problem: `This game was recorded under version ${rules} of the rules, and this page plays version ${RULES_VERSION}, so it can't be replayed.`,
    };
  }
  const north = readTeam(tags.get("North"), "north");
  if (!north) return unreadable("North");
  const south = readTeam(tags.get("South"), "south");
  if (!south) return unreadable("South");
  const first = SIDES_BY_NAME[tags.get("First") ?? ""];
  if (!first) return unreadable("First");
  const setup: Setup = { north, south, first };

  let state: GameState;
  try {
    state = createGame(setup);
  } catch (error) {
    if (error instanceof RuleError) {
      return {
        problem: `The record's teams break rule ${error.rule}, so the game can't be set up.`,
      };
    }
    throw error;
  }
  // An unclosed brace takes the rest of the text, left in place to be refused as a command, so
  // that the text is scanned once however many braces it has.
  const tokens = moves
    .replace(/\{[^}]*(\})?/g, (comment, closed?: string) => (closed ? " " : comment))
    .split(/\s+/)
    .filter((token) => token !== "" && !/^\d+\.+$/.test(token));
  const record: Played[] = [];
  for (const [index, token] of tokens.entries()) {
    const named = `Command ${index + 1}, "${token}",`;
    if (state.result) return { problem: `${named} comes after the game ended.` };
    const entry = readCommand(state, token, named);
    if (typeof entry === "string") return { problem: entry };
    try {
      state = applyPlayed(state, entry).state;
    } catch (error) {
      // The rules refused the command; anything else is a draw too few or too many.
      return {
        problem:
          error instanceof RuleError
            ? `${named} breaks rule ${error.rule}.`
            : `${named} doesn't have the draws it needs.`,
      };
    }
    record.push(entry);
  }
  if (!state.result) return { problem: "The record stops before the game ends." };
  return { rules, setup, record, final: state };
}

/** The bytes deflated, or inflated, by the stream. It throws as soon as they pass `limit`. */
async function through(
  bytes: BlobPart,
  stream: CompressionStream | DecompressionStream,
  limit = Infinity,
): Promise<Uint8Array> {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    size += read.value.length;
    if (size > limit) {
      await reader.cancel();
      throw new RangeError(`The text passes ${limit} bytes.`);
    }
    chunks.push(read.value);
  }
  const whole = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    whole.set(chunk, at);
    at += chunk.length;
  }
  return whole;
}

/** The fragment that carries this text: raw DEFLATE, in base64url, after `#r=`. */
export async function recordHash(text: string): Promise<string> {
  const deflated = await through(text, new CompressionStream("deflate-raw"));
  return `#r=${base64url(deflated)}`;
}

/** The replay page's link at `origin` that carries this text in its fragment. */
export async function recordLink(text: string, origin: string): Promise<string> {
  return `${origin}/games${await recordHash(text)}`;
}

/**
 * The text a `#r=` fragment carries, or null when the fragment is malformed, won't inflate, or
 * inflates past MAX_RECORD_BYTES, which is caught as it inflates.
 */
export async function linkedRecord(hash: string): Promise<string | null> {
  const bytes = fromBase64url(/^#r=(.+)$/.exec(hash)?.[1] ?? "");
  if (!bytes || bytes.length === 0) return null;
  try {
    const text = await through(bytes, new DecompressionStream("deflate-raw"), MAX_RECORD_BYTES);
    return new TextDecoder("utf-8", { fatal: true }).decode(text);
  } catch {
    return null;
  }
}

/** "spirecrown-2026-12-10-1405.txt": the file's name, from when the game ended, in local time. */
export function recordFileName(endedAt: number): string {
  const ended = new Date(endedAt);
  const two = (part: number) => String(part).padStart(2, "0");
  const day = `${ended.getFullYear()}-${two(ended.getMonth() + 1)}-${two(ended.getDate())}`;
  return `spirecrown-${day}-${two(ended.getHours())}${two(ended.getMinutes())}.txt`;
}
