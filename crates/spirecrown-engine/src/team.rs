use std::collections::{HashMap, HashSet};

use crate::board::board_tiles;
use crate::turn::pass_idle_turn;
use crate::types::{
    GameState, PerSide, Placement, RuleError, Side, Tile, TurnNotes, UnitState, UnitType,
};
use crate::units::{new_unit, recovery_wait};

/// Rule 2.1: the places a team has.
pub const TEAM_PLACES: usize = 10;

const fn at(kind: UnitType, x: i32, y: i32) -> Placement {
    Placement { kind, x, y }
}

/// Rule 2.7, as the north side places it.
pub const DEFAULT_TEAM: [Placement; 10] = [
    at(UnitType::Cleric, 5, 0),
    at(UnitType::DarkMagicWitch, 2, 1),
    at(UnitType::Pyromancer, 3, 1),
    at(UnitType::Pyromancer, 7, 1),
    at(UnitType::Enchantress, 8, 1),
    at(UnitType::Assassin, 1, 2),
    at(UnitType::Knight, 4, 2),
    at(UnitType::Knight, 5, 2),
    at(UnitType::Knight, 6, 2),
    at(UnitType::Scout, 9, 2),
];

/// Rule 2.2: the places a unit of this type takes.
pub fn places_for(kind: UnitType) -> usize {
    if kind == UnitType::DragonTyrant { 2 } else { 1 }
}

/// Rules 2.1 and 2.2: the places a formation takes.
pub fn places_used(formation: &[Placement]) -> usize {
    formation.iter().map(|unit| places_for(unit.kind)).sum()
}

/// Rule 2.5: the most of this type a team may field, or none when only the places cap it.
pub fn unit_limit(kind: UnitType) -> Option<usize> {
    use UnitType::*;
    match kind {
        Knight => Some(3),
        Scout | LightningWard | StoneGolem | DragonTyrant | Furgon | GolemAmbusher => Some(1),
        _ => None,
    }
}

/// Rule 1.5: the 49 tiles of rows 0 to 4 a formation stands on, row by row.
pub fn formation_tiles() -> Vec<Tile> {
    board_tiles()
        .into_iter()
        .filter(|tile| tile.y <= 4)
        .collect()
}

/// Rule 2.1: one of the 19 unit types, which leaves out the Shrub.
fn fields(kind: UnitType) -> bool {
    kind != UnitType::Shrub
}

/// The rule that adding one more `kind` would break ("2.1" or "2.5"), or none if it fits.
pub fn add_blocker(formation: &[Placement], kind: UnitType) -> Option<&'static str> {
    let count = formation.iter().filter(|unit| unit.kind == kind).count();
    if unit_limit(kind).is_some_and(|limit| count >= limit) {
        return Some("2.5");
    }
    if !fields(kind) || places_used(formation) + places_for(kind) > TEAM_PLACES {
        return Some("2.1");
    }
    None
}

/// The numbers of the rules a formation breaks, in order; none if it is legal.
pub fn validate_team(formation: &[Placement]) -> Vec<&'static str> {
    let tiles: HashSet<Tile> = formation
        .iter()
        .map(|unit| Tile {
            x: unit.x,
            y: unit.y,
        })
        .collect();
    let home: HashSet<Tile> = formation_tiles().into_iter().collect();
    let mut counts: HashMap<UnitType, usize> = HashMap::new();
    for unit in formation {
        *counts.entry(unit.kind).or_default() += 1;
    }
    let broken = [
        (
            "1.5",
            tiles.len() < formation.len() || !tiles.is_subset(&home),
        ),
        (
            "2.1",
            places_used(formation) > TEAM_PLACES || formation.iter().any(|unit| !fields(unit.kind)),
        ),
        ("2.3", !formation.iter().any(|unit| unit.kind.is_mobile())),
        (
            "2.5",
            counts
                .iter()
                .any(|(&kind, &placed)| unit_limit(kind).is_some_and(|limit| placed > limit)),
        ),
    ];
    broken
        .into_iter()
        .filter(|&(_, is)| is)
        .map(|(rule, _)| rule)
        .collect()
}

/// Rules 1.5, 1.6, 3.12 and 3.13: the units of one side as they take the field. The south
/// formation is turned half a circle.
fn deploy(formation: &[Placement], side: Side, second: bool) -> impl Iterator<Item = UnitState> {
    formation.iter().enumerate().map(move |(index, placement)| {
        let tile = match side {
            Side::North => Tile {
                x: placement.x,
                y: placement.y,
            },
            Side::South => Tile {
                x: 10 - placement.x,
                y: 10 - placement.y,
            },
        };
        let mut unit = new_unit(side, index as u32 + 1, placement.kind, tile);
        let opening = if placement.kind.opens_waiting() {
            recovery_wait(placement.kind, true, false)
        } else {
            0
        };
        unit.wait = 0.max(opening - i32::from(second));
        unit
    })
}

/// A new game, with the first turn passed by itself if rule 3.11 says so.
pub fn create_game(
    north: &[Placement],
    south: &[Placement],
    first: Side,
) -> Result<GameState, RuleError> {
    for formation in [north, south] {
        if let Some(&broken) = validate_team(formation).first() {
            return Err(RuleError(broken));
        }
    }
    let units = deploy(north, Side::North, first != Side::North)
        .chain(deploy(south, Side::South, first != Side::South))
        .collect();
    let mut state = GameState {
        units,
        to_move: first,
        turn: 1,
        acted: None,
        result: None,
        starting_units: PerSide {
            north: north.len() as i32,
            south: south.len() as i32,
        },
        next_number: PerSide {
            north: north.len() as u32 + 1,
            south: south.len() as u32 + 1,
        },
        passes: 0,
        quiet_turns: 0,
        notes: TurnNotes::default(),
    };
    pass_idle_turn(&mut state, &mut Vec::new());
    Ok(state)
}
