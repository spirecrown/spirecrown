//! Section 1, the board: the Rust form of `engine/tests/board.test.ts`.

use serde_json::json;
use spirecrown_engine::{create_game, distance, is_tile, validate_team};

use crate::helpers::*;

/// 1.1: the board has 109 tiles
#[test]
fn r1_1_the_board_has_109_tiles() {
    let mut count = 0;
    for x in -1..=11 {
        for y in -1..=11 {
            if is_tile(x, y) {
                count += 1;
            }
        }
    }
    assert_eq!(count, 109);
}

/// 1.1: three tiles are cut from each corner
#[test]
fn r1_1_three_tiles_are_cut_from_each_corner() {
    let cut = tiles(&[
        (0, 0),
        (1, 0),
        (0, 1),
        (10, 0),
        (9, 0),
        (10, 1),
        (0, 10),
        (1, 10),
        (0, 9),
        (10, 10),
        (9, 10),
        (10, 9),
    ]);
    for Tile { x, y } in cut {
        assert!(!is_tile(x, y), "({x}, {y})");
    }

    let kept = tiles(&[
        (2, 0),
        (8, 0),
        (1, 1),
        (9, 1),
        (0, 2),
        (10, 2),
        (0, 8),
        (10, 8),
        (1, 9),
        (9, 9),
        (2, 10),
        (8, 10),
        (5, 5),
    ]);
    for Tile { x, y } in kept {
        assert!(is_tile(x, y), "({x}, {y})");
    }
}

/// 1.1: nothing outside columns and rows 0 to 10 is a tile
#[test]
fn r1_1_nothing_outside_columns_and_rows_0_to_10_is_a_tile() {
    for Tile { x, y } in tiles(&[(-1, 5), (11, 5), (5, -1), (5, 11)]) {
        assert!(!is_tile(x, y), "({x}, {y})");
    }
}

/// 1.2: a tile touches its four orthogonal neighbors and no diagonal
#[test]
fn r1_2_a_tile_touches_its_four_orthogonal_neighbors_and_no_diagonal() {
    let state = arena([p(Knight, 5, 5)], [p(Knight, 2, 10)]);
    expect_tiles(
        attackable_tiles(&state, "n1"),
        tiles(&[(5, 4), (6, 5), (5, 6), (4, 5)]),
    );
}

/// 1.2: a tile at the edge touches only the neighbors that are on the board
#[test]
fn r1_2_a_tile_at_the_edge_touches_only_the_neighbors_that_are_on_the_board() {
    let state = arena([p(Knight, 2, 0)], [p(Knight, 2, 10)]);
    expect_tiles(attackable_tiles(&state, "n1"), tiles(&[(3, 0), (2, 1)]));
}

/// 1.2: distance is the columns apart plus the rows apart
#[test]
fn r1_2_distance_is_the_columns_apart_plus_the_rows_apart() {
    assert_eq!(distance(tile(1, 1), tile(4, 5)), 7);
    assert_eq!(distance(tile(4, 5), tile(1, 1)), 7);
    assert_eq!(distance(tile(5, 5), tile(5, 5)), 0);
    assert_eq!(distance(tile(5, 5), tile(5, 4)), 1);
}

/// 1.3: the wards face no direction
#[test]
fn r1_3_the_wards_face_no_direction() {
    let north = formation(&[Knight, LightningWard, BarrierWard]);
    let state = create_game(&north, &formation(&[Knight]), North).unwrap();
    assert_eq!(unit(&state, "n1").facing, Some(S));
    assert_eq!(unit(&state, "n2").facing, None);
    assert_eq!(unit(&state, "n3").facing, None);
}

/// 1.5: a formation may use the 49 tiles of rows 0 to 4
#[test]
fn r1_5_a_formation_may_use_the_49_tiles_of_rows_0_to_4() {
    let mut legal = 0;
    for x in 0..=10 {
        for y in 0..=10 {
            if validate_team(&[place(Knight, x, y)]).is_empty() {
                legal += 1;
            }
        }
    }
    assert_eq!(legal, 49);
    assert!(validate_team(&[place(Knight, 5, 4)]).is_empty());
}

/// 1.5: row 5 starts empty
#[test]
fn r1_5_row_5_starts_empty() {
    assert_eq!(validate_team(&[place(Knight, 5, 5)]), ["1.5"]);
}

/// 1.5: a formation cannot use a tile that is cut from the board
#[test]
fn r1_5_a_formation_cannot_use_a_tile_that_is_cut_from_the_board() {
    assert_eq!(validate_team(&[place(Knight, 0, 0)]), ["1.5"]);
    assert_eq!(validate_team(&[place(Knight, 10, 1)]), ["1.5"]);
}

/// 1.5: two units cannot start on one tile
#[test]
fn r1_5_two_units_cannot_start_on_one_tile() {
    let stacked = [place(Knight, 5, 2), place(Cleric, 5, 2)];
    assert_eq!(validate_team(&stacked), ["1.5"]);
}

/// 1.5: the north formation stands where it is given, with ids in formation order
#[test]
fn r1_5_the_north_formation_stands_where_it_is_given_with_ids_in_formation_order() {
    let north = [place(Knight, 2, 0), place(Cleric, 9, 4)];
    let state = create_game(&north, &formation(&[Knight]), North).unwrap();
    assert_unit(
        &state,
        "n1",
        json!({ "type": "knight", "side": "north", "x": 2, "y": 0 }),
    );
    assert_unit(
        &state,
        "n2",
        json!({ "type": "cleric", "side": "north", "x": 9, "y": 4 }),
    );
}

/// 1.5: the south formation is turned half a circle
#[test]
fn r1_5_the_south_formation_is_turned_half_a_circle() {
    let south = [place(Knight, 2, 0), place(Cleric, 9, 4)];
    let state = create_game(&formation(&[Knight]), &south, North).unwrap();
    assert_unit(
        &state,
        "s1",
        json!({ "type": "knight", "side": "south", "x": 8, "y": 10 }),
    );
    assert_unit(
        &state,
        "s2",
        json!({ "type": "cleric", "side": "south", "x": 1, "y": 6 }),
    );
}

/// 1.6: units start facing the other side
#[test]
fn r1_6_units_start_facing_the_other_side() {
    let team = formation(&[Knight, Cleric]);
    let state = create_game(&team, &team, North).unwrap();
    assert_eq!(unit(&state, "n1").facing, Some(S));
    assert_eq!(unit(&state, "n2").facing, Some(S));
    assert_eq!(unit(&state, "s1").facing, Some(N));
    assert_eq!(unit(&state, "s2").facing, Some(N));
}
