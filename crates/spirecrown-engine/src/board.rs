use crate::types::{Direction, GameState, RuleError, Tile, UnitId, UnitState};

pub const DIRECTIONS: [Direction; 4] = [Direction::N, Direction::E, Direction::S, Direction::W];

fn step(direction: Direction) -> Tile {
    match direction {
        Direction::N => Tile { x: 0, y: -1 },
        Direction::E => Tile { x: 1, y: 0 },
        Direction::S => Tile { x: 0, y: 1 },
        Direction::W => Tile { x: -1, y: 0 },
    }
}

/// Rule 1.1: an 11 by 11 grid with three tiles cut from each corner.
pub fn is_tile(x: i32, y: i32) -> bool {
    let in_grid = (0..=10).contains(&x) && (0..=10).contains(&y);
    in_grid && x.min(10 - x) + y.min(10 - y) >= 2
}

/// Rule 1.1: every tile of the board, row by row.
pub fn board_tiles() -> Vec<Tile> {
    (0..=10)
        .flat_map(|y| (0..=10).map(move |x| Tile { x, y }))
        .filter(|&tile| on_board(tile))
        .collect()
}

pub fn distance(a: Tile, b: Tile) -> i32 {
    (a.x - b.x).abs() + (a.y - b.y).abs()
}

pub fn on_board(tile: Tile) -> bool {
    is_tile(tile.x, tile.y)
}

/// The tiles from `tile` going `direction`, `count` of them, as far as the board goes.
pub fn ray(tile: Tile, direction: Direction, count: i32) -> impl Iterator<Item = Tile> {
    let Tile { x, y } = step(direction);
    (1..=count)
        .map(move |along| Tile {
            x: tile.x + x * along,
            y: tile.y + y * along,
        })
        .filter(|&each| on_board(each))
}

/// Rule 1.2: the orthogonal neighbors that are on the board.
pub fn neighbors(tile: Tile) -> impl Iterator<Item = Tile> {
    DIRECTIONS
        .into_iter()
        .flat_map(move |direction| ray(tile, direction, 1))
}

/// The tiles of the board whose distance from `center` is between `least` and `most`.
pub fn tiles_within(center: Tile, least: i32, most: i32) -> Vec<Tile> {
    let mut tiles = Vec::new();
    for y in center.y - most..=center.y + most {
        for x in center.x - most..=center.x + most {
            let tile = Tile { x, y };
            let far = distance(center, tile);
            if far >= least && far <= most && on_board(tile) {
                tiles.push(tile);
            }
        }
    }
    tiles
}

/// Rule 5.12: the way something travels from one tile to another, judged by the larger of the
/// column gap and the row gap. An exact diagonal gives two ways, north or south first; the same
/// tile gives none.
pub fn headings(from: Tile, to: Tile) -> &'static [Direction] {
    use Direction::*;
    let dx = to.x - from.x;
    let dy = to.y - from.y;
    let across = dx > 0;
    let down = dy > 0;
    if dx == 0 && dy == 0 {
        return &[];
    }
    if dx.abs() > dy.abs() {
        return if across { &[E] } else { &[W] };
    }
    if dy.abs() > dx.abs() {
        return if down { &[S] } else { &[N] };
    }
    match (down, across) {
        (true, true) => &[S, E],
        (true, false) => &[S, W],
        (false, true) => &[N, E],
        (false, false) => &[N, W],
    }
}

/// Rules 4.7, 5.3 and 5.16: the facing of a unit at `from` turned toward `to`. On an exact
/// diagonal it keeps `current` if that is one of the two ways, and otherwise faces north or south.
pub fn facing_toward(from: Tile, to: Tile, current: Direction) -> Direction {
    let ways = headings(from, to);
    if ways.contains(&current) {
        return current;
    }
    ways.first().copied().unwrap_or(current)
}

/// The part of the line, as fractions of its length, within half a tile of `offset` on one axis.
fn span(offset: i32, delta: i32) -> (f64, f64) {
    if delta == 0 {
        return if offset == 0 {
            (f64::NEG_INFINITY, f64::INFINITY)
        } else {
            (f64::INFINITY, f64::NEG_INFINITY)
        };
    }
    let near = (offset as f64 - 0.5) / delta as f64;
    let far = (offset as f64 + 0.5) / delta as f64;
    (near.min(far), near.max(far))
}

/// Rules 5.5 and 5.6: the tiles the line from the center of `from` to the center of `to` passes
/// through the inside of, in the order it enters them, ending with `to`.
pub fn sight_line(from: Tile, to: Tile) -> Vec<Tile> {
    let dx = to.x - from.x;
    let dy = to.y - from.y;
    let mut crossed: Vec<(Tile, f64)> = Vec::new();
    for y in from.y.min(to.y)..=from.y.max(to.y) {
        for x in from.x.min(to.x)..=from.x.max(to.x) {
            let (x_in, x_out) = span(x - from.x, dx);
            let (y_in, y_out) = span(y - from.y, dy);
            let enters = x_in.max(y_in).max(0.0);
            let leaves = x_out.min(y_out).min(1.0);
            if enters > 0.0 && leaves - enters > 1e-9 {
                crossed.push((Tile { x, y }, enters));
            }
        }
    }
    // A stable sort, as JavaScript's is.
    crossed.sort_by(|a, b| a.1.total_cmp(&b.1));
    crossed.into_iter().map(|(tile, _)| tile).collect()
}

/// The index of the unit with this id. Rule 3.2: only a unit on the board can be commanded.
pub fn find_index(state: &GameState, id: UnitId) -> Result<usize, RuleError> {
    state
        .units
        .iter()
        .position(|unit| unit.id == id)
        .ok_or(RuleError("3.2"))
}

pub fn find_unit(state: &GameState, id: UnitId) -> Result<&UnitState, RuleError> {
    find_index(state, id).map(|index| &state.units[index])
}

pub fn index_at(state: &GameState, tile: Tile) -> Option<usize> {
    state
        .units
        .iter()
        .position(|unit| unit.x == tile.x && unit.y == tile.y)
}

pub fn unit_at(state: &GameState, tile: Tile) -> Option<&UnitState> {
    index_at(state, tile).map(|index| &state.units[index])
}

/// The indices of the units standing on these tiles, in the tiles' order.
pub fn occupants(state: &GameState, tiles: impl IntoIterator<Item = Tile>) -> Vec<usize> {
    tiles
        .into_iter()
        .filter_map(|tile| index_at(state, tile))
        .collect()
}
