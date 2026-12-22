//! Section 2, building a team: the Rust form of `engine/tests/team.test.ts`.

use std::collections::HashSet;
use std::fs;

use serde_json::json;
use spirecrown_engine::{
    Placement, RULES_VERSION, TEAM_PLACES, add_blocker, create_game, formation_tiles, is_tile,
    places_for, places_used, unit_limit, validate_team,
};

use crate::helpers::*;

const LIMITS: [(UnitType, usize); 7] = [
    (Knight, 3),
    (Scout, 1),
    (LightningWard, 1),
    (StoneGolem, 1),
    (DragonTyrant, 1),
    (Furgon, 1),
    (GolemAmbusher, 1),
];

const UNLIMITED: [UnitType; 12] = [
    Assassin,
    Cleric,
    Pyromancer,
    Enchantress,
    DragonspeakerMage,
    DarkMagicWitch,
    BarrierWard,
    MudGolem,
    FrostGolem,
    Berserker,
    BeastRider,
    PoisonWisp,
];

/// 2.1: a team of 10 units is legal and a team of 11 is not
#[test]
fn r2_1_a_team_of_10_units_is_legal_and_a_team_of_11_is_not() {
    assert!(validate_team(&formation(&many(Cleric, 10))).is_empty());
    assert_eq!(validate_team(&formation(&many(Cleric, 11))), ["2.1"]);
}

/// 2.1: a Shrub cannot be part of a formation
#[test]
fn r2_1_a_shrub_cannot_be_part_of_a_formation() {
    assert_eq!(validate_team(&formation(&[Knight, Shrub])), ["2.1"]);
}

/// 2.2: the Dragon Tyrant counts as 2 of the 10
#[test]
fn r2_2_the_dragon_tyrant_counts_as_2_of_the_10() {
    let with = |clerics| formation(&[vec![DragonTyrant], many(Cleric, clerics)].concat());
    assert!(validate_team(&with(8)).is_empty());
    assert_eq!(validate_team(&with(9)), ["2.1"]);
}

/// 2.3: a team needs at least one mobile unit
#[test]
fn r2_3_a_team_needs_at_least_one_mobile_unit() {
    assert_eq!(
        validate_team(&formation(&[LightningWard, BarrierWard])),
        ["2.3"]
    );
    assert!(validate_team(&formation(&[LightningWard, BarrierWard, Cleric])).is_empty());
}

/// 2.4: a team may have fewer than 10 units
#[test]
fn r2_4_a_team_may_have_fewer_than_10_units() {
    assert!(validate_team(&formation(&[Knight])).is_empty());
}

/// 2.5: a team may field %s up to %i times
#[test]
fn r2_5_a_team_may_field_a_kind_up_to_its_limit() {
    for (kind, limit) in LIMITS {
        let with = |count| formation(&[vec![Cleric], many(kind, count)].concat());
        let label = type_name(kind);
        assert!(
            validate_team(&with(limit)).is_empty(),
            "{label} {limit} times"
        );
        assert_eq!(
            validate_team(&with(limit + 1)),
            ["2.5"],
            "{label} {} times",
            limit + 1
        );
    }
}

/// 2.5: %s has no limit of its own
#[test]
fn r2_5_a_kind_has_no_limit_of_its_own() {
    for kind in UNLIMITED {
        let team = formation(&[vec![Knight], many(kind, 9)].concat());
        assert!(validate_team(&team).is_empty(), "{}", type_name(kind));
    }
}

/// 2.6: duplicates are legal
#[test]
fn r2_6_duplicates_are_legal() {
    assert!(validate_team(&formation(&[Cleric, Cleric, Enchantress, Enchantress])).is_empty());
}

/// 2.7: the default team is legal and matches the rule's ten tiles
#[test]
fn r2_7_the_default_team_is_legal_and_matches_the_rules_ten_tiles() {
    assert_eq!(DEFAULT_TEAM.len(), 10);
    assert!(validate_team(&DEFAULT_TEAM).is_empty());
    let mut tiles: Vec<String> = DEFAULT_TEAM
        .iter()
        .map(|each| format!("{} {},{}", type_name(each.kind), each.x, each.y))
        .collect();
    tiles.sort();
    let mut expected: Vec<String> = [
        "cleric 5,0",
        "dark-magic-witch 2,1",
        "pyromancer 3,1",
        "pyromancer 7,1",
        "enchantress 8,1",
        "assassin 1,2",
        "knight 4,2",
        "knight 5,2",
        "knight 6,2",
        "scout 9,2",
    ]
    .map(String::from)
    .to_vec();
    expected.sort();
    assert_eq!(tiles, expected);
}

/// 2.5: createGame refuses an illegal formation of either side
#[test]
fn r2_5_create_game_refuses_an_illegal_formation_of_either_side() {
    let legal = formation(&[Knight]);
    let illegal = formation(&many(Knight, 4));
    assert!(create_game(&illegal, &legal, North).is_err());
    assert!(create_game(&legal, &illegal, North).is_err());
}

/// 2.1: a unit type the game does not have breaks rule 2.1
// Rust's types cannot hold a unit type the game does not have, so the refusal comes where a
// formation is read from JSON, which is the only way such a unit could arrive.
#[test]
fn r2_1_a_unit_type_the_game_does_not_have_breaks_rule_2_1() {
    let unknown = json!({ "type": "dragon", "x": 5, "y": 0 });
    assert!(serde_json::from_value::<Placement>(unknown).is_err());
}

/// 1.5: formationTiles has the 49 tiles of rows 0 to 4, on the board, row by row
#[test]
fn r1_5_formation_tiles_has_the_49_tiles_of_rows_0_to_4_on_the_board_row_by_row() {
    let found = formation_tiles();
    assert_eq!(found.len(), 49);
    let distinct: HashSet<(i32, i32)> = found.iter().map(|each| (each.x, each.y)).collect();
    assert_eq!(distinct.len(), 49);
    for Tile { x, y } in &found {
        assert!(is_tile(*x, *y), "{x},{y}");
        assert!(*y >= 0);
        assert!(*y <= 4);
    }
    let rows: Vec<i32> = found.iter().map(|each| each.y).collect();
    let mut sorted = rows.clone();
    sorted.sort();
    assert_eq!(rows, sorted);
}

/// 2.5: addBlocker gives 2.5 for a fourth Knight and null for an eighth Pyromancer
#[test]
fn r2_5_add_blocker_gives_2_5_for_a_fourth_knight_and_none_for_an_eighth_pyromancer() {
    let knights = formation(&[vec![Cleric], many(Knight, 3)].concat());
    assert_eq!(add_blocker(&knights, Knight), Some("2.5"));
    assert_eq!(
        add_blocker(&formation(&many(Pyromancer, 7)), Pyromancer),
        None
    );
}

/// 2.1: addBlocker gives 2.1 for an eleventh unit, a Dragon Tyrant with 9 places used, and a Shrub
#[test]
fn r2_1_add_blocker_gives_2_1_for_an_eleventh_unit_a_dragon_tyrant_with_9_places_used_and_a_shrub()
{
    assert_eq!(
        add_blocker(&formation(&many(Cleric, 10)), Cleric),
        Some("2.1")
    );
    assert_eq!(
        add_blocker(&formation(&many(Cleric, 9)), DragonTyrant),
        Some("2.1")
    );
    assert_eq!(add_blocker(&formation(&[Knight]), Shrub), Some("2.1"));
}

/// 2.1, 2.2, 2.5: TEAM_PLACES is 10, a Dragon Tyrant takes 2 places, and unitLimit follows the limits
// Interface lines: the places a type takes and the limit it has, from the same tables as validate_team.
#[test]
fn r2_1_2_2_2_5_team_places_is_10_a_dragon_tyrant_takes_2_places_and_unit_limit_follows_the_limits()
{
    assert_eq!(TEAM_PLACES, 10);
    assert_eq!(places_for(DragonTyrant), 2);
    assert_eq!(places_for(Knight), 1);
    for (kind, limit) in LIMITS {
        assert_eq!(unit_limit(kind), Some(limit), "{}", type_name(kind));
    }
    for kind in UNLIMITED {
        assert_eq!(unit_limit(kind), None, "{}", type_name(kind));
    }
}

/// Replays plan, test 1 (the game archive plan's test 8, under the same name): RULES_VERSION is 1,
/// and its comment says to raise it with the rules
#[test]
fn rules_version_starts_at_one() {
    assert_eq!(RULES_VERSION, 1);

    let source = fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs"))
        .expect("the crate's lib.rs is read");
    let lines: Vec<&str> = source.lines().collect();
    let constant = lines
        .iter()
        .position(|line| line.starts_with("pub const RULES_VERSION"))
        .expect("lib.rs declares RULES_VERSION");
    let comment = lines[..constant]
        .iter()
        .rev()
        .map_while(|line| line.strip_prefix("///"))
        .map(str::trim)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
        .join(" ");
    assert!(
        comment.contains(
            "Raise it in any change after which a recorded game could replay differently"
        ),
        "{comment}"
    );
}

/// 2.2: placesUsed counts a Dragon Tyrant as 2
#[test]
fn r2_2_places_used_counts_a_dragon_tyrant_as_2() {
    assert_eq!(places_used(&formation(&[Knight, Cleric])), 2);
    assert_eq!(places_used(&formation(&[Knight, DragonTyrant, Cleric])), 4);
    assert_eq!(places_used(&[]), 0);
}

/// 2.5: a unit on every formation tile is checked once per type
// Review: validate_team counted every type once per unit; a formation as big as a code allows
// is counted once per type and still names each rule.
#[test]
fn r2_5_a_unit_on_every_formation_tile_is_checked_once_per_type() {
    let full: Vec<Placement> = formation_tiles()
        .into_iter()
        .enumerate()
        .map(|(index, each)| Placement {
            kind: if index % 2 == 0 { Knight } else { Scout },
            x: each.x,
            y: each.y,
        })
        .collect();
    assert_eq!(validate_team(&full), ["2.1", "2.5"]);
}
