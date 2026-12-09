//! The roll: a draw the caller cannot give ends the command, and the engine asks for a number
//! once for each draw and no more.

use serde_json::json;
use spirecrown_engine::{Refused, apply};

use crate::helpers::*;

/// North's knight n1 attacks the knight s1 in front of it: one draw, as the chance to block is 20.
fn one_draw() -> (GameState, Command) {
    let state = arena(
        [p(Knight, 5, 4), north_spare()],
        [p(Knight, 5, 5), south_spare()],
    );
    (state, attack("n1", 5, 5))
}

/// North's Beast Rider n1 hits the knights s1 and s2 in a line: one draw for each.
fn two_draws() -> (GameState, Command) {
    let state = arena(
        [p(BeastRider, 5, 3), north_spare()],
        [p(Knight, 5, 4), p(Knight, 5, 5), south_spare()],
    );
    (state, attack("n1", 5, 4))
}

/// roll: a roll that gives no number ends the command with NoDraw and leaves the input unchanged
#[test]
fn roll_a_roll_that_gives_no_number_ends_the_command_with_no_draw_and_leaves_the_input_unchanged() {
    for (state, command) in [one_draw(), two_draws()] {
        let before = state.clone();
        let done = apply(&state, &command, &mut || None);
        assert!(matches!(done, Err(Refused::NoDraw)), "{done:?}");
        assert_eq!(state, before);
    }
}

/// roll: the roll is called once per draw and no more
#[test]
fn roll_the_roll_is_called_once_per_draw_and_no_more() {
    let (state, command) = one_draw();
    let mut calls = 0;
    let done = apply(&state, &command, &mut || {
        calls += 1;
        Some(79.0)
    });
    assert!(done.is_ok());
    assert_eq!(calls, 1, "one target");

    let (state, command) = two_draws();
    let mut calls = 0;
    let done = apply(&state, &command, &mut || {
        calls += 1;
        Some(90.0)
    });
    assert!(done.is_ok());
    assert_eq!(calls, 2, "two targets");

    // A command that needs no draw never calls the roll.
    let state = arena(
        [p(Pyromancer, 5, 3), north_spare()],
        [p(Knight, 5, 5), south_spare()],
    );
    for command in [attack("n1", 5, 5), mv("n2", 8, 1), face("n2", E), PASS] {
        let mut calls = 0;
        let done = apply(&state, &command, &mut || {
            calls += 1;
            None
        });
        assert!(done.is_ok(), "{command:?}: {done:?}");
        assert_eq!(calls, 0, "{command:?}");
    }
}

/// roll: a roll that fails stops the command at that draw
#[test]
fn roll_a_roll_that_fails_stops_the_command_at_that_draw() {
    let (state, command) = two_draws();
    let before = state.clone();

    let mut calls = 0;
    let done = apply(&state, &command, &mut || {
        calls += 1;
        None
    });
    assert!(matches!(done, Err(Refused::NoDraw)), "{done:?}");
    assert_eq!(calls, 1, "the first draw fails");

    let mut calls = 0;
    let done = apply(&state, &command, &mut || {
        calls += 1;
        if calls == 1 { Some(90.0) } else { None }
    });
    assert!(matches!(done, Err(Refused::NoDraw)), "{done:?}");
    assert_eq!(calls, 2, "the second draw fails");
    assert_eq!(state, before);
}

/// roll: a rule broken is refused before any draw is asked for
#[test]
fn roll_a_rule_broken_is_refused_before_any_draw_is_asked_for() {
    let (state, _) = one_draw();
    let mut calls = 0;
    let done = apply(&state, &attack("n1", 5, 9), &mut || {
        calls += 1;
        Some(0.0)
    });
    expect_refused(done, "5.1");
    assert_eq!(calls, 0);
    // The state is untouched either way.
    assert_matches(&state, json!({ "toMove": "north", "turn": 1 }));
}
