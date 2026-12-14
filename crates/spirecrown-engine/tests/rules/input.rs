//! Input the engine must refuse, or take without a panic. Built to WebAssembly, a panic aborts the
//! instance, so a state edited by hand or a malformed message must never cause one.

use spirecrown_engine::{Level, Mulberry32, UnitId, choose_command, turn_time_limit};

use crate::blocking::face_off;
use crate::helpers::*;

/// unit ids: only an id's own spelling is read, so "n01", "n+1", "n", and "x1" are refused
#[test]
fn unit_ids_only_an_ids_own_spelling_is_read() {
    for text in [
        "n01", "n04", "n+1", "s007", "n", "x1", "N1", " n1", "n1 ", "",
    ] {
        let read = serde_json::from_value::<UnitId>(serde_json::Value::String(text.into()));
        assert!(read.is_err(), "{text:?} was read as {read:?}");
    }
    for text in ["n1", "s2", "n10", "s0"] {
        assert_eq!(name(id(text)), text);
    }
}

/// A north knight n1 off the grid at (-1,5), beside the board's tile (0,5), and a north knight n2
/// far off it at (20,20), with south's knight in the middle.
fn strays() -> GameState {
    arena(
        [p(Knight, -1, 5), p(Knight, 20, 20), north_spare()],
        [p(Knight, 5, 6), south_spare()],
    )
}

/// off-board units: a unit off the grid moves, is asked about, and is planned for without a panic
#[test]
fn off_board_units_a_unit_off_the_grid_moves_is_asked_about_and_is_planned_for_without_a_panic() {
    let state = strays();
    // As in TypeScript, the walk starts from the unit's tile and steps onto the board.
    assert!(movable_tiles(&state, "n1").contains(&tile(0, 5)));
    assert_eq!(movable_tiles(&state, "n2"), no_tiles());
    assert!(abilities(&state, "n1").r#move);
    assert!(!abilities(&state, "n2").r#move);
    let moved = applied(&state, &mv("n1", 0, 5)).state;
    assert_unit(&moved, "n1", serde_json::json!({ "x": 0, "y": 5 }));
    expect_refused_any(try_apply(&state, &mv("n2", 19, 20)));
    for level in Level::ALL {
        let mut random = Mulberry32::new(1);
        let command = choose_command(&state, level, &mut || random.draw(), &mut || false);
        assert!(command.is_ok(), "{level:?}: {command:?}");
    }
}

/// edited counts: the next unit number and the starting counts at the top of their range do not overflow
#[test]
fn edited_counts_the_next_unit_number_and_the_starting_counts_at_the_top_of_their_range_do_not_overflow()
 {
    let mut state = arena(
        [p(Furgon, 5, 4), north_spare()],
        [p(Knight, 2, 6), south_spare()],
    );
    state.next_number.north = u32::MAX;
    let grown = applied(&state, &attack("n1", 5, 6)).state;
    assert!(!shrub_tiles(&grown).is_empty());

    let mut late = play(&state, [PASS, PASS]);
    for (north, south) in [(i32::MAX, i32::MAX), (i32::MIN, i32::MAX), (0, 0), (-1, 1)] {
        late.starting_units.north = north;
        late.starting_units.south = south;
        turn_time_limit(&late);
    }
}

/// far aims: forecast and attack_area give nothing for a tile off the board, however far
#[test]
fn far_aims_forecast_and_attack_area_give_nothing_for_a_tile_off_the_board_however_far() {
    let attackers = [
        Scout,
        DarkMagicWitch,
        Pyromancer,
        BeastRider,
        Assassin,
        PoisonWisp,
        Cleric,
        Furgon,
    ];
    let state = arena(
        attackers
            .iter()
            .enumerate()
            .map(|(index, &kind)| p(kind, 1 + index as i32, 3))
            .collect::<Vec<_>>(),
        [p(Knight, 5, 6), south_spare()],
    );
    let far = [
        tile(i32::MAX, i32::MAX),
        tile(i32::MIN, i32::MIN),
        tile(i32::MAX, i32::MIN),
        tile(5, i32::MAX),
        tile(i32::MIN, 3),
        tile(0, 0),
        tile(-1, 5),
    ];
    for (index, &kind) in attackers.iter().enumerate() {
        let unit_id = format!("n{}", index + 1);
        for aimed in far {
            let label = format!("{} aimed at {aimed:?}", type_name(kind));
            assert!(forecast(&state, &unit_id, aimed).is_empty(), "{label}");
            assert_eq!(attack_area(&state, &unit_id, aimed), no_tiles(), "{label}");
        }
    }
}

/// edited modifiers: a blocking modifier past the range of a whole number is worked out, attacked,
/// and planned for without a panic
#[test]
fn edited_modifiers_a_blocking_modifier_past_the_range_of_a_whole_number_is_worked_out_attacked_and_planned_for_without_a_panic()
 {
    for (modifier, chance) in [(-1e300, 100), (1e300, 0)] {
        let state = face_off(
            Knight,
            Knight,
            serde_json::json!({ "blockModifier": modifier }),
        );
        let label = format!("modifier {modifier}");
        assert_eq!(hit_chance(&state, "n1", "s1"), chance, "{label}");
        assert_eq!(
            forecast(&state, "n1", tile(5, 5))[0].chance,
            chance,
            "{label}"
        );
        applied(&state, &attack("n1", 5, 5));
        let mut random = Mulberry32::new(1);
        let command = choose_command(&state, Level::Hard, &mut || random.draw(), &mut || false);
        assert!(command.is_ok(), "{label}: {command:?}");
    }
}

/// unknown targets: hit_chance and damage refuse a target that is not there, for every kind of
/// attack
#[test]
fn unknown_targets_hit_chance_and_damage_refuse_a_target_that_is_not_there_for_every_kind_of_attack()
 {
    let attackers = [Knight, Pyromancer, Cleric, PoisonWisp, Furgon];
    let state = arena(
        attackers
            .iter()
            .enumerate()
            .map(|(index, &kind)| p(kind, 1 + index as i32, 3))
            .collect::<Vec<_>>(),
        [p(Knight, 5, 6), south_spare()],
    );
    let gone = id("s9");
    for (index, &kind) in attackers.iter().enumerate() {
        let attacker = id(&format!("n{}", index + 1));
        let label = type_name(kind);
        assert!(
            spirecrown_engine::hit_chance(&state, attacker, gone).is_err(),
            "{label}"
        );
        assert!(
            spirecrown_engine::damage(&state, attacker, gone).is_err(),
            "{label}"
        );
    }
}
