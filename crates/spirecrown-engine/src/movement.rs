use std::borrow::Cow;

use crate::board::{
    facing_toward, find_unit, headings, neighbors, on_board, ray, tiles_within, unit_at,
};
use crate::effects::can_step_aside;
use crate::types::{Direction, GameEvent, GameState, RuleError, Tile, UnitId, UnitState};

/// Rules 4.2 to 4.5: a walking unit may pass through empty tiles and friends that step aside.
fn passable(state: &GameState, mover: &UnitState, tile: Tile) -> bool {
    match unit_at(state, tile) {
        None => true,
        Some(occupant) => occupant.side == mover.side && can_step_aside(state, occupant),
    }
}

/// Each tile a walking unit can pass through within its Movement, with the steps it takes, in the
/// order they were reached. The grid answers "reached yet?" as TypeScript's Map does.
struct Walk {
    reached: Vec<(Tile, i32)>,
    steps: [[i32; 11]; 11],
}

impl Walk {
    fn get(&self, tile: Tile) -> Option<i32> {
        let row = self.steps.get(usize::try_from(tile.y).ok()?)?;
        let steps = *row.get(usize::try_from(tile.x).ok()?)?;
        (steps >= 0).then_some(steps)
    }

    /// A tile off the grid is only ever the mover's own, in a position edited by hand: every other
    /// tile comes from `neighbors`, which stay on the board, so the grid need not hold it.
    fn set(&mut self, tile: Tile, steps: i32) {
        self.reached.push((tile, steps));
        let slot = usize::try_from(tile.y)
            .ok()
            .zip(usize::try_from(tile.x).ok())
            .and_then(|(y, x)| self.steps.get_mut(y)?.get_mut(x));
        if let Some(slot) = slot {
            *slot = steps;
        }
    }
}

fn walk(state: &GameState, mover: &UnitState) -> Walk {
    let mut walk = Walk {
        reached: Vec::new(),
        steps: [[-1; 11]; 11],
    };
    walk.set(mover.tile(), 0);
    let mut frontier = vec![mover.tile()];
    for steps in 1..=mover.kind.stats().movement {
        let mut next = Vec::new();
        for tile in frontier.iter().flat_map(|&tile| neighbors(tile)) {
            if walk.get(tile).is_none() && passable(state, mover, tile) {
                walk.set(tile, steps);
                next.push(tile);
            }
        }
        frontier = next;
    }
    walk
}

/// Rules 4.1 to 4.6: the empty tiles the unit can end a move on.
pub fn movable_tiles(state: &GameState, id: UnitId) -> Result<Vec<Tile>, RuleError> {
    let view = unfocused(state, id)?;
    let unit = find_unit(&view, id)?;
    let stats = unit.kind.stats();
    let ends: Vec<Tile> = if stats.teleports {
        tiles_within(unit.tile(), 1, stats.movement)
    } else {
        walk(&view, unit)
            .reached
            .into_iter()
            .map(|(tile, _)| tile)
            .collect()
    };
    Ok(ends
        .into_iter()
        .filter(|&tile| unit_at(&view, tile).is_none())
        .collect())
}

/// Rule 7.4: commanding a unit ends its focus, so it moves as if the focus were already gone.
fn unfocused(state: &GameState, id: UnitId) -> Result<Cow<'_, GameState>, RuleError> {
    if find_unit(state, id)?.focus.is_none() {
        return Ok(Cow::Borrowed(state));
    }
    let mut view = state.clone();
    for unit in view.units.iter_mut().filter(|unit| unit.id == id) {
        unit.focus = None;
    }
    Ok(Cow::Owned(view))
}

/// A shortest path: the friendly units it passes and its steps in order.
struct Route {
    friends: i32,
    steps: Vec<Direction>,
}

impl Route {
    /// The tiles the route steps onto from `from`, in order.
    fn tiles(&self, from: Tile) -> Vec<Tile> {
        self.steps
            .iter()
            .scan(from, |at, &way| {
                *at = ray(*at, way, 1).next()?;
                Some(*at)
            })
            .collect()
    }
}

fn toward(state: &GameState, reached: &Walk, tile: Tile) -> Vec<Route> {
    let steps = reached.get(tile).unwrap_or(0);
    if steps == 0 {
        return vec![Route {
            friends: 0,
            steps: Vec::new(),
        }];
    }
    let friend = i32::from(unit_at(state, tile).is_some());
    neighbors(tile)
        .filter(|&near| reached.get(near) == Some(steps - 1))
        .flat_map(|near| {
            toward(state, reached, near).into_iter().map(move |route| {
                let mut steps = route.steps;
                steps.extend_from_slice(headings(near, tile));
                Route {
                    friends: route.friends + friend,
                    steps,
                }
            })
        })
        .collect()
}

fn routes(state: &GameState, mover: &UnitState, to: Tile) -> Vec<Route> {
    toward(state, &walk(state, mover), to)
}

/// Fewest friendly units, then fewest steps along the last one, then ending north or south.
fn rank(route: &Route) -> [i32; 3] {
    let last = route.steps.last();
    let along = route.steps.iter().filter(|&way| Some(way) == last).count() as i32;
    let vertical = matches!(last, Some(Direction::N | Direction::S));
    [route.friends, along, if vertical { 0 } else { 1 }]
}

/// Rule 4.8: of the shortest routes to `to`, the one the unit takes.
fn best_route(state: &GameState, mover: &UnitState, to: Tile) -> Option<Route> {
    let mut found = routes(state, mover, to);
    found.sort_by_key(rank);
    found.into_iter().next()
}

/// Rule 4.1: refuses a move the unit cannot make.
pub fn move_refusal(state: &GameState, unit: &UnitState, to: Tile) -> Result<(), RuleError> {
    if state.acted.as_ref().is_some_and(|acted| acted.moved) {
        return Err(RuleError("3.3"));
    }
    if !on_board(to) {
        return Err(RuleError("1.1"));
    }
    if unit_at(state, to).is_some() {
        return Err(RuleError("4.2"));
    }
    if !movable_tiles(state, unit.id)?.contains(&to) {
        return Err(RuleError("4.1"));
    }
    Ok(())
}

/// Moves the unit and turns it as rule 4.7 says. The move must be legal.
pub fn move_unit(state: &mut GameState, index: usize, to: Tile, events: &mut Vec<GameEvent>) {
    let unit = &state.units[index];
    let (facing, path) = if unit.kind.stats().teleports {
        let facing = unit
            .facing
            .map(|facing| facing_toward(unit.tile(), to, facing));
        (facing, Vec::new())
    } else {
        let route = best_route(state, unit, to);
        let last = route.as_ref().and_then(|route| route.steps.last().copied());
        let facing = unit.facing.map(|facing| last.unwrap_or(facing));
        let path = route.map_or_else(Vec::new, |route| route.tiles(unit.tile()));
        (facing, path)
    };
    let unit = &mut state.units[index];
    unit.facing = facing;
    unit.x = to.x;
    unit.y = to.y;
    events.push(GameEvent::Move {
        unit: unit.id,
        to,
        path,
    });
}
