//! Section 3, the turn timer: the Rust form of `engine/tests/timer.test.ts`.

use serde_json::json;
use spirecrown_engine::{GameResult, WinBy, create_game, turn_time_limit};

use crate::helpers::*;

/// North's knight n1 stands behind south's knight s1, which one hit destroys.
fn one_hit_away(spare_north: bool) -> GameState {
    let north = if spare_north {
        vec![p(Knight, 5, 4), p(Knight, 8, 0)]
    } else {
        vec![p(Knight, 5, 4)]
    };
    arena(
        north,
        [
            p(Knight, 5, 5).with(json!({ "facing": "S", "hp": 1 })),
            p(Knight, 2, 10),
        ],
    )
}

/// 3.14: every turn is timed, from 120 seconds at full strength down to 60 as units are lost
#[test]
fn r3_14_every_turn_is_timed_from_120_seconds_down_to_60_as_units_are_lost() {
    let first = create_game(&DEFAULT_TEAM, &DEFAULT_TEAM, North).unwrap();
    let mut state = play(&first, [PASS, PASS]);
    let mut limit = turn_time_limit(&state);
    assert_eq!(limit, 120);
    for side in [South, North].into_iter().cycle().take(18) {
        let lost = state
            .units
            .iter()
            .position(|each| each.side == side)
            .unwrap();
        state.units.remove(lost);
        let next = turn_time_limit(&state);
        assert!((60..=limit).contains(&next), "{next} seconds after {limit}");
        limit = next;
    }
    assert_eq!(state.units.len(), 2);
    assert_eq!(limit, 60);
}

/// 3.16: each player's first turn has a limit of 300 seconds
#[test]
fn r3_16_each_players_first_turn_has_a_limit_of_300_seconds() {
    let first = create_game(&DEFAULT_TEAM, &DEFAULT_TEAM, North).unwrap();
    assert_eq!(turn_time_limit(&first), 300);
    assert_eq!(turn_time_limit(&play(&first, [PASS])), 300);
}

/// 3.15: ten against ten gives 120 seconds
#[test]
fn r3_15_ten_against_ten_gives_120_seconds() {
    let first = create_game(&DEFAULT_TEAM, &DEFAULT_TEAM, North).unwrap();
    assert_eq!(turn_time_limit(&play(&first, [PASS, PASS])), 120);
}

/// 3.15: the limit falls as units are lost
// Two against two: i = 4. With one unit lost c = 2, and 120 × (2 + 4 − 2) / (8 − 2) = 80.
#[test]
fn r3_15_the_limit_falls_as_units_are_lost() {
    let third = play(&one_hit_away(true), [PASS, PASS]);
    assert_eq!(turn_time_limit(&third), 120);

    let fourth = play(&third, [attack("n1", 5, 5), PASS]);
    assert!(!has(&fourth, "s1"));
    assert_eq!(turn_time_limit(&fourth), 80);
}

/// 3.15: one against one gives 60 seconds
// One against two: i = 2. With one unit each c = 1, and 120 × (1 + 2 − 2) / (4 − 2) = 60.
#[test]
fn r3_15_one_against_one_gives_60_seconds() {
    let third = play(&one_hit_away(false), [PASS, PASS]);
    assert_eq!(turn_time_limit(&third), 120);

    let fourth = play(&third, [attack("n1", 5, 5), PASS]);
    assert_eq!(fourth.result, None);
    assert_eq!(turn_time_limit(&fourth), 60);
}

/// 3.15: Shrubs are not counted
#[test]
fn r3_15_shrubs_are_not_counted() {
    let state = arena(
        [p(Furgon, 5, 2), p(Knight, 8, 0)],
        [p(Knight, 5, 8), p(Knight, 2, 10)],
    );
    let fourth = play(&state, [PASS, PASS, attack("n1", 5, 2), PASS]);
    assert_eq!(fourth.units.len(), 8);
    assert_eq!(turn_time_limit(&fourth), 120);
}

/// 3.17: when time runs out after a command, the turn ends
#[test]
fn r3_17_when_time_runs_out_after_a_command_the_turn_ends() {
    let state = play(&one_hit_away(true), [mv("n2", 8, 1)]);
    let done = applied(&state, &TIMEOUT);
    assert_matches(
        &done.state,
        json!({ "toMove": "south", "turn": 2, "result": null }),
    );
    assert!(done.events.contains(&GameEvent::TurnEnd { side: North }));
}

/// 3.17: when time runs out with no command given, the player surrenders
#[test]
fn r3_17_when_time_runs_out_with_no_command_given_the_player_surrenders() {
    let done = applied(&one_hit_away(true), &TIMEOUT);
    assert_eq!(
        done.state.result,
        Some(GameResult::Win {
            winner: South,
            by: WinBy::Surrender
        })
    );
}
