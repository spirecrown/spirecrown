//! Section 4, movement: the Rust form of `engine/tests/movement.test.ts`.

use serde_json::json;

use crate::helpers::*;

/// A north knight n1 at (2,0), whose only ways out are (3,0) and (2,1).
fn cornered(north: Vec<Piece>, south: Vec<Piece>, first: Side) -> GameState {
    let mut team = vec![p(Knight, 2, 0)];
    team.extend(north);
    arena_first(team, south, first)
}

fn enemy_at_2_1() -> Vec<Piece> {
    vec![p(Knight, 2, 1), p(Knight, 2, 10)]
}

/// What n1 reaches through (3,0) alone.
fn through_3_0() -> Vec<Tile> {
    tiles(&[(4, 0), (3, 1), (5, 0), (4, 1), (3, 2)])
}

/// Positions where north's unit n2 at (3,0) cannot step aside and an enemy holds (2,1).
fn stuck() -> Vec<(&'static str, GameState)> {
    let focusing = play(
        &cornered(vec![p(FrostGolem, 3, 0)], enemy_at_2_1(), North),
        [attack("n2", 2, 1), PASS],
    );

    let south = vec![p(Knight, 2, 1), p(FrostGolem, 5, 2)];
    let paralyzed = play(
        &cornered(vec![p(Cleric, 3, 0)], south, South),
        [attack("s2", 3, 0)],
    );

    let north = vec![p(Cleric, 3, 0), p(BarrierWard, 6, 2)];
    let barriered = play(
        &cornered(north, enemy_at_2_1(), North),
        [attack("n3", 3, 0), PASS],
    );

    let north = vec![p(Cleric, 3, 0), p(PoisonWisp, 5, 0)];
    let poisoned = play(
        &cornered(north, enemy_at_2_1(), North),
        [attack("n3", 5, 0), PASS],
    );

    vec![
        ("focusing", focusing),
        ("paralyzed", paralyzed),
        ("under a Barrier", barriered),
        ("poisoned", poisoned),
    ]
}

fn facing_after(state: &GameState, x: i32, y: i32) -> Option<Direction> {
    unit(&play(state, [mv("n1", x, y)]), "n1").facing
}

/// 4.1: a unit may end on any empty tile within its Movement
#[test]
fn r4_1_a_unit_may_end_on_any_empty_tile_within_its_movement() {
    let state = arena([p(Knight, 5, 5)], [p(Knight, 2, 10)]);
    expect_tiles(movable_tiles(&state, "n1"), ring(5, 5, 1, 3));
    assert_unit(
        &play(&state, [mv("n1", 7, 6)]),
        "n1",
        json!({ "x": 7, "y": 6 }),
    );
}

/// 4.1: a unit cannot move farther than its Movement
#[test]
fn r4_1_a_unit_cannot_move_farther_than_its_movement() {
    let state = arena([p(Knight, 5, 5)], [p(Knight, 2, 10)]);
    expect_refused(try_apply(&state, &mv("n1", 5, 9)), "4.1");
}

/// 4.1: a %s cannot move
#[test]
fn r4_1_a_ward_cannot_move() {
    for ward in [LightningWard, BarrierWard] {
        let state = arena([p(ward, 5, 2), p(Knight, 8, 0)], [p(Knight, 2, 10)]);
        assert_eq!(
            movable_tiles(&state, "n1"),
            no_tiles(),
            "{}",
            type_name(ward)
        );
        expect_refused_any(try_apply(&state, &mv("n1", 5, 3)));
    }
}

/// 4.2: a unit cannot enter a tile that holds an enemy
#[test]
fn r4_2_a_unit_cannot_enter_a_tile_that_holds_an_enemy() {
    let mut south = vec![p(Knight, 3, 0)];
    south.extend(enemy_at_2_1());
    let state = cornered(vec![], south, North);
    assert_eq!(movable_tiles(&state, "n1"), no_tiles());
    expect_refused(try_apply(&state, &mv("n1", 3, 0)), "4.2");
    expect_refused_any(try_apply(&state, &mv("n1", 4, 0)));
}

/// 4.2: a unit cannot end on a tile that holds a unit of its own team
#[test]
fn r4_2_a_unit_cannot_end_on_a_tile_that_holds_a_unit_of_its_own_team() {
    let state = cornered(vec![p(Cleric, 3, 0)], vec![p(Knight, 2, 10)], North);
    assert!(!movable_tiles(&state, "n1").contains(&tile(3, 0)));
    expect_refused(try_apply(&state, &mv("n1", 3, 0)), "4.2");
}

/// 4.3: a unit passes through friendly units, which step aside
#[test]
fn r4_3_a_unit_passes_through_friendly_units_which_step_aside() {
    let north = vec![p(Knight, 3, 0), p(Knight, 2, 1)];
    let state = cornered(north, vec![p(Knight, 2, 10)], North);
    let beyond = tiles(&[
        (4, 0),
        (3, 1),
        (2, 2),
        (1, 1),
        (5, 0),
        (4, 1),
        (3, 2),
        (2, 3),
        (1, 2),
    ]);
    expect_tiles(movable_tiles(&state, "n1"), beyond);
    assert_unit(
        &play(&state, [mv("n1", 5, 0)]),
        "n1",
        json!({ "x": 5, "y": 0, "facing": "E" }),
    );
}

/// 4.3: a friendly unit steps aside even with an enemy on the other way out
#[test]
fn r4_3_a_friendly_unit_steps_aside_even_with_an_enemy_on_the_other_way_out() {
    let state = cornered(vec![p(Cleric, 3, 0)], enemy_at_2_1(), North);
    expect_tiles(movable_tiles(&state, "n1"), through_3_0());
}

/// 4.4: a %s never steps aside
#[test]
fn r4_4_a_blocker_never_steps_aside() {
    for blocker in [
        BeastRider,
        Berserker,
        DragonTyrant,
        LightningWard,
        BarrierWard,
    ] {
        let state = cornered(vec![p(blocker, 3, 0)], enemy_at_2_1(), North);
        assert_eq!(
            movable_tiles(&state, "n1"),
            no_tiles(),
            "{}",
            type_name(blocker)
        );
    }
}

/// 4.4: a Shrub never steps aside
#[test]
fn r4_4_a_shrub_never_steps_aside() {
    let state = cornered(vec![p(Furgon, 5, 1)], vec![p(Knight, 2, 10)], North);
    let grown = play(&state, [attack("n2", 3, 1), PASS, PASS]);
    assert_eq!(grown.to_move, North);
    assert_eq!(movable_tiles(&grown, "n1"), no_tiles());
}

/// 4.4: the kinds that never step aside are the Beast Rider, Berserker, Dragon Tyrant, the two wards, and Shrubs
#[test]
fn r4_4_holds_ground_names_the_kinds_that_never_step_aside() {
    let holding = [
        BeastRider,
        Berserker,
        DragonTyrant,
        LightningWard,
        BarrierWard,
        Shrub,
    ];
    for kind in UnitType::ALL {
        let expected = holding.contains(&kind);
        assert_eq!(kind.traits().holds_ground, expected, "{}", type_name(kind));
    }
}

/// 4.5: a Frost Golem that is not focusing steps aside
#[test]
fn r4_5_a_frost_golem_that_is_not_focusing_steps_aside() {
    let state = cornered(vec![p(FrostGolem, 3, 0)], enemy_at_2_1(), North);
    expect_tiles(movable_tiles(&state, "n1"), through_3_0());
}

/// 4.5: a unit that is %s cannot step aside
#[test]
fn r4_5_a_unit_that_is_under_a_condition_cannot_step_aside() {
    for (condition, state) in stuck() {
        assert_matches(&state, json!({ "toMove": "north", "result": null }));
        assert_eq!(movable_tiles(&state, "n1"), no_tiles(), "{condition}");
    }
}

/// 4.6: a %s lands on any of the %i empty tiles in range
#[test]
fn r4_6_a_teleporter_lands_on_any_of_the_empty_tiles_in_range() {
    for (kind, count) in [(MudGolem, 24), (DragonTyrant, 16), (PoisonWisp, 33)] {
        let mut south = vec![p(Knight, 3, 0)];
        south.extend(enemy_at_2_1());
        let state = arena([p(kind, 2, 0), p(Knight, 8, 4)], south);
        let landings = movable_tiles(&state, "n1");
        let label = type_name(kind);
        assert_eq!(landings.len(), count, "{label}");
        assert!(landings.contains(&tile(4, 0)), "{label}");
        assert!(landings.contains(&tile(2, 2)), "{label}");
        assert!(!landings.contains(&tile(3, 0)), "{label}");
        assert!(!landings.contains(&tile(2, 1)), "{label}");
        assert!(!landings.contains(&tile(1, 0)), "{label}");
        assert_unit(
            &play(&state, [mv("n1", 4, 0)]),
            "n1",
            json!({ "x": 4, "y": 0 }),
        );
    }
}

/// 4.7: after a move the unit faces the way of its last step
#[test]
fn r4_7_after_a_move_the_unit_faces_the_way_of_its_last_step() {
    let state = arena([p(Knight, 5, 5)], [p(Knight, 2, 10)]);
    assert_eq!(facing_after(&state, 5, 4), Some(N));
    assert_eq!(facing_after(&state, 8, 5), Some(E));
    assert_eq!(facing_after(&state, 5, 8), Some(S));
    assert_eq!(facing_after(&state, 2, 5), Some(W));
}

/// 4.7: a teleporting unit faces toward its destination
#[test]
fn r4_7_a_teleporting_unit_faces_toward_its_destination() {
    let state = arena([p(MudGolem, 5, 5), north_spare()], [p(Knight, 2, 10)]);
    assert_eq!(facing_after(&state, 5, 2), Some(N));
    assert_eq!(facing_after(&state, 8, 6), Some(E));
    assert_eq!(facing_after(&state, 4, 8), Some(S));
    assert_eq!(facing_after(&state, 2, 4), Some(W));
}

/// 4.7: a unit facing %s that teleports diagonally to (%i, %i) keeps its facing
#[test]
fn r4_7_a_unit_facing_a_direction_that_teleports_diagonally_keeps_its_facing() {
    let cases = [
        (S, "S", 7, 7),
        (E, "E", 7, 7),
        (N, "N", 7, 3),
        (W, "W", 3, 7),
    ];
    for (facing, label, x, y) in cases {
        let state = arena(
            [
                p(MudGolem, 5, 5).with(json!({ "facing": label })),
                north_spare(),
            ],
            [p(Knight, 2, 10)],
        );
        assert_eq!(
            facing_after(&state, x, y),
            Some(facing),
            "facing {label} to ({x}, {y})"
        );
    }
}

/// 4.8: of two shortest paths, the one with no friendly unit on it is taken
#[test]
fn r4_8_of_two_shortest_paths_the_one_with_no_friendly_unit_on_it_is_taken() {
    let south = vec![p(Knight, 2, 10)];
    let friend_east = arena([p(Knight, 5, 5), p(Cleric, 6, 5)], south.clone());
    assert_eq!(facing_after(&friend_east, 6, 6), Some(E));

    let friend_south = arena([p(Knight, 5, 5), p(Cleric, 5, 6)], south);
    assert_eq!(facing_after(&friend_south, 6, 6), Some(S));
}

/// 4.8: a path an enemy stands on is not taken
#[test]
fn r4_8_a_path_an_enemy_stands_on_is_not_taken() {
    let state = arena([p(Knight, 5, 5)], [p(Knight, 6, 5), p(Knight, 2, 10)]);
    assert_eq!(facing_after(&state, 6, 6), Some(E));
}

/// The path of the one move event a command gives.
fn path_of(state: &GameState, command: Command) -> Vec<Tile> {
    let events = applied(state, &command).events;
    let paths: Vec<Vec<Tile>> = events
        .into_iter()
        .filter_map(|event| match event {
            GameEvent::Move { path, .. } => Some(path),
            _ => None,
        })
        .collect();
    assert_eq!(paths.len(), 1, "one move event");
    paths.into_iter().next().unwrap_or_default()
}

/// 4.8: the move event lists the tiles of the path taken
#[test]
fn r4_8_the_move_event_lists_the_tiles_of_the_path_taken() {
    let south = vec![p(Knight, 2, 10)];
    let friend_east = arena([p(Knight, 5, 5), p(Cleric, 6, 5)], south.clone());
    assert_eq!(
        path_of(&friend_east, mv("n1", 6, 6)),
        tiles(&[(5, 6), (6, 6)])
    );

    let friend_south = arena([p(Knight, 5, 5), p(Cleric, 5, 6)], south);
    assert_eq!(
        path_of(&friend_south, mv("n1", 6, 6)),
        tiles(&[(6, 5), (6, 6)])
    );
}

/// 4.3: a path through a friend lists the friend's tile
#[test]
fn r4_3_a_path_through_a_friend_lists_the_friends_tile() {
    let state = arena([p(Knight, 5, 5), p(Cleric, 5, 6)], [p(Knight, 2, 10)]);
    assert_eq!(path_of(&state, mv("n1", 5, 7)), tiles(&[(5, 6), (5, 7)]));
}

/// 4.6: a teleport's move event has no path
#[test]
fn r4_6_a_teleports_move_event_has_no_path() {
    let state = arena([p(MudGolem, 5, 5), north_spare()], [p(Knight, 2, 10)]);
    assert_eq!(path_of(&state, mv("n1", 7, 7)), no_tiles());
}

/// 7.4: a caster walks through friends its own spell held, since the command ends the spell
#[test]
fn r7_4_a_caster_walks_through_friends_its_own_spell_held_since_the_command_ends_the_spell() {
    let state = arena(
        [
            p(Enchantress, 5, 2),
            p(Knight, 5, 3),
            p(Knight, 4, 2),
            p(Knight, 6, 2),
            p(Cleric, 5, 1),
        ],
        [south_spare()],
    );
    // North's turns pass by themselves while she waits, so south passes until she is ready.
    let mut held = play(&state, [attack("n1", 5, 2)]);
    while held.to_move != North {
        held = play(&held, [PASS]);
    }
    assert!(effects(&held, "n2").paralyzed);
    assert!(movable_tiles(&held, "n1").contains(&tile(5, 4)));
    assert_unit(
        &play(&held, [mv("n1", 5, 4)]),
        "n1",
        json!({ "x": 5, "y": 4, "focus": null }),
    );
}
