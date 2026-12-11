import { COMPUTER_TEAMS } from "@spirecrown/engine";
import type { Level, Placement } from "@spirecrown/engine";
import { TEAM_NAMES } from "./names";
import { encodeTeam } from "./team-code";
import type { SavedTeam } from "./team-store";

/**
 * The prefix of a prepared team's id in the new-game dialog and the stored setup. No saved team's
 * id, nor "link" or "default", starts with it.
 */
const PREPARED = "prepared:";

/**
 * One of the computer's prepared teams, offered as a saved team is, with its formation and the
 * levels that field it.
 */
export interface PreparedTeam extends SavedTeam {
  formation: Placement[];
  levels: Level[];
}

export const PREPARED_TEAMS: PreparedTeam[] = COMPUTER_TEAMS.map(({ id, formation, levels }) => ({
  id: `${PREPARED}${id}`,
  name: TEAM_NAMES[id] ?? id,
  code: encodeTeam(formation),
  formation,
  levels,
}));

export function isPrepared(id: string): boolean {
  return id.startsWith(PREPARED);
}

/**
 * The team the computer brings at this level: the one at `random()` among the level's teams, in
 * order, leaving out `last`, the team it fielded the game before, when the level has another. A
 * uniform draw of four would bring the same team again one game in four, and the point of the
 * teams is that the computer's varies from game to game.
 */
export function drawTeam(level: Level, random: () => number, last: string | null): PreparedTeam {
  const fielded = PREPARED_TEAMS.filter((team) => team.levels.includes(level));
  const fresh = fielded.filter((team) => team.id !== last);
  const pool = fresh.length > 0 ? fresh : fielded;
  const team = pool[Math.floor(random() * pool.length)];
  if (!team) throw new Error(`no prepared team is fielded at ${level}`);
  return team;
}
