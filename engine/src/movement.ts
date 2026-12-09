import {
  facingToward,
  findUnit,
  headings,
  neighbors,
  onBoard,
  sameTile,
  tilesWithin,
  unitAt,
} from "./board";
import { canStepAside } from "./effects";
import type { Direction, GameEvent, GameState, Tile, UnitState } from "./types";
import { UNITS } from "./units";

const key = ({ x, y }: Tile) => `${x},${y}`;

/** Rules 4.2 to 4.5: a walking unit may pass through empty tiles and friends that step aside. */
function passable(state: GameState, mover: UnitState, tile: Tile): boolean {
  const occupant = unitAt(state, tile);
  return !occupant || (occupant.side === mover.side && canStepAside(state, occupant));
}

/** Each tile a walking unit can pass through within its Movement, with the steps it takes. */
function walk(state: GameState, mover: UnitState): Map<string, { tile: Tile; steps: number }> {
  const reached = new Map([[key(mover), { tile: { x: mover.x, y: mover.y }, steps: 0 }]]);
  let frontier: Tile[] = [mover];
  for (let steps = 1; steps <= UNITS[mover.type].movement; steps++) {
    const next: Tile[] = [];
    for (const tile of frontier.flatMap(neighbors)) {
      if (!reached.has(key(tile)) && passable(state, mover, tile)) {
        reached.set(key(tile), { tile, steps });
        next.push(tile);
      }
    }
    frontier = next;
  }
  return reached;
}

/** Rules 4.1 to 4.6: the empty tiles the unit can end a move on. */
export function movableTiles(state: GameState, id: string): Tile[] {
  const view = unfocused(state, id);
  const unit = findUnit(view, id);
  const { movement, teleports } = UNITS[unit.type];
  const ends = teleports
    ? tilesWithin(unit, 1, movement)
    : [...walk(view, unit).values()].map(({ tile }) => tile);
  return ends.filter((tile) => !unitAt(view, tile));
}

/** Rule 7.4: commanding a unit ends its focus, so it moves as if the focus were already gone. */
function unfocused(state: GameState, id: string): GameState {
  if (findUnit(state, id).focus === null) return state;
  const units = state.units.map((unit) => (unit.id === id ? { ...unit, focus: null } : unit));
  return { ...state, units };
}

/** A shortest path: the friendly units it passes and its steps in order. */
interface Route {
  friends: number;
  steps: Direction[];
}

function routes(state: GameState, mover: UnitState, to: Tile): Route[] {
  const reached = walk(state, mover);
  const toward = (tile: Tile): Route[] => {
    const steps = reached.get(key(tile))?.steps ?? 0;
    if (steps === 0) return [{ friends: 0, steps: [] }];
    const friend = unitAt(state, tile) ? 1 : 0;
    return neighbors(tile)
      .filter((near) => reached.get(key(near))?.steps === steps - 1)
      .flatMap((near) =>
        toward(near).map((route) => ({
          friends: route.friends + friend,
          steps: [...route.steps, ...headings(near, tile)],
        })),
      );
  };
  return toward(to);
}

/** Fewest friendly units, then fewest steps along the last one, then ending north or south. */
function rank({ friends, steps }: Route): number[] {
  const last = steps.at(-1);
  const along = steps.filter((way) => way === last).length;
  return [friends, along, last === "N" || last === "S" ? 0 : 1];
}

function compare(a: number[], b: number[]): number {
  return a.reduce((order, value, index) => order || value - (b[index] ?? 0), 0);
}

/** Rules 4.7 and 4.8: the facing that the path the unit takes to `to` leaves it with. */
function facingAfterWalk(
  state: GameState,
  mover: UnitState,
  to: Tile,
  facing: Direction,
): Direction {
  const [best] = routes(state, mover, to).sort((a, b) => compare(rank(a), rank(b)));
  return best?.steps.at(-1) ?? facing;
}

/** Rule 4.1: the rule a move breaks, or null if the unit can make it. */
export function moveRefusal(state: GameState, unit: UnitState, to: Tile): string | null {
  if (state.acted?.moved) return "3.3";
  if (!onBoard(to)) return "1.1";
  if (unitAt(state, to)) return "4.2";
  if (!movableTiles(state, unit.id).some((tile) => sameTile(tile, to))) return "4.1";
  return null;
}

/** Moves the unit and turns it as rule 4.7 says. The move must be legal. */
export function moveUnit(state: GameState, unit: UnitState, to: Tile, events: GameEvent[]): void {
  if (unit.facing) {
    unit.facing = UNITS[unit.type].teleports
      ? facingToward(unit, to, unit.facing)
      : facingAfterWalk(state, unit, to, unit.facing);
  }
  unit.x = to.x;
  unit.y = to.y;
  events.push({ type: "move", unit: unit.id, to: { x: to.x, y: to.y } });
}
