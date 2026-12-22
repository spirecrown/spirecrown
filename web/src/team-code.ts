import { DEFAULT_TEAM, formationTiles, validateTeam } from "@spirecrown/engine";
import type { Placement, UnitType } from "@spirecrown/engine";
import type { SavedTeam } from "./team-store";

/** The unit types in rule 9's order. A code stores a type by its place here, so only append. */
export const CODE_TYPES: readonly UnitType[] = [
  "knight",
  "scout",
  "assassin",
  "cleric",
  "pyromancer",
  "enchantress",
  "dragonspeaker-mage",
  "dark-magic-witch",
  "lightning-ward",
  "barrier-ward",
  "mud-golem",
  "golem-ambusher",
  "frost-golem",
  "stone-golem",
  "dragon-tyrant",
  "berserker",
  "beast-rider",
  "poison-wisp",
  "furgon",
];

const VERSION = "1";

/** Crockford's base32: no I, L, O, or U, so a code reads aloud and types without look-alikes. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const TILES = formationTiles();
/** The longest code: the version, then a unit on every formation tile. */
const LONGEST = 1 + 2 * TILES.length;
const tileIndex = new Map(TILES.map(({ x, y }, index) => [`${x},${y}`, index]));

/**
 * The team's share code: the version, then two characters a unit for typeIndex × 49 + tileIndex,
 * with the units in tile order so that a formation has one code.
 */
export function encodeTeam(formation: Placement[]): string {
  const indexes = formation.map(({ type, x, y }) => {
    const tile = tileIndex.get(`${x},${y}`);
    const kind = CODE_TYPES.indexOf(type);
    if (tile === undefined || kind < 0) throw new Error(`${type} at ${x},${y} has no code`);
    return { tile, value: kind * TILES.length + tile };
  });
  indexes.sort((a, b) => a.tile - b.tile || a.value - b.value);
  const units = indexes.map(
    ({ value }) => `${ALPHABET.charAt(value >> 5)}${ALPHABET.charAt(value & 31)}`,
  );
  return VERSION + units.join("");
}

/**
 * The formation a code stands for, or null if it isn't a code: one with no units, or with more
 * units than there are formation tiles, is not. Whether the team is legal is not asked.
 */
export function decodeTeam(code: string): Placement[] | null {
  // A code is short, so a long text (a pasted page, a crafted link) is refused before it is read.
  if (code.length > 4 * LONGEST) return null;
  const plain = code.replace(/[\s-]/g, "").toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1");
  if (!plain.startsWith(VERSION) || plain.length % 2 === 0) return null;
  if (plain.length < 3 || plain.length > LONGEST) return null;
  const formation: Placement[] = [];
  for (let at = 1; at < plain.length; at += 2) {
    const high = ALPHABET.indexOf(plain.charAt(at));
    const low = ALPHABET.indexOf(plain.charAt(at + 1));
    if (high < 0 || low < 0) return null;
    const value = high * 32 + low;
    const type = CODE_TYPES[Math.floor(value / TILES.length)];
    const tile = TILES[value % TILES.length];
    if (!type || !tile) return null;
    formation.push({ type, ...tile });
  }
  return formation;
}

/**
 * "/team#t=CODE&n=NAME", or the same for /play, which starts a game with the team. The
 * hash never reaches the server.
 */
export function teamLink(code: string, name: string, page: "team" | "play" = "team"): string {
  return `/${page}#${new URLSearchParams({ t: code, n: name }).toString()}`;
}

/** The code and name a link's hash carries, or null if it carries no code. */
export function readLink(hash: string): { code: string; name: string | null } | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const code = params.get("t");
  return code ? { code, name: params.get("n") } : null;
}

/** The team's formation if its code reads and it keeps every rule, or null. */
export function playable(team: SavedTeam): Placement[] | null {
  const formation = decodeTeam(team.code);
  return formation && validateTeam(formation).length === 0 ? formation : null;
}

/** The formation a team choice names: rule 2.7's for "default", an unknown id, or an illegal team. */
export function findTeam(id: string, teams: SavedTeam[]): Placement[] {
  const team = teams.find((each) => each.id === id);
  return (team && playable(team)) ?? DEFAULT_TEAM;
}
