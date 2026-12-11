//! Section 3, a turn: the Rust form of `engine/tests/turn.test.ts`.

use serde_json::json;
use spirecrown_engine::create_game;

use crate::helpers::*;

/// A knight each at (5,4) and (5,6), and a spare knight each far away.
fn duel() -> GameState {
    arena(
        [p(Knight, 5, 4), p(Knight, 8, 0)],
        [p(Knight, 5, 6), p(Knight, 2, 10)],
    )
}

/// A north Enchantress that has paralyzed the south knight s1.
fn held() -> GameState {
    let state = arena(
        [p(Enchantress, 5, 4), p(Knight, 8, 0)],
        [p(Knight, 5, 6), p(Knight, 2, 10)],
    );
    play(&state, [attack("n1", 5, 4)])
}

const OPENS_WAITING: [UnitType; 8] = [
    Scout,
    Pyromancer,
    DragonspeakerMage,
    DarkMagicWitch,
    MudGolem,
    GolemAmbusher,
    DragonTyrant,
    PoisonWisp,
];

fn opening_wait(kind: UnitType, first: Side) -> i32 {
    let north = formation(&[kind, Cleric]);
    let state = create_game(&north, &formation(&[Knight]), first).unwrap();
    unit(&state, "n1").wait
}

/// 3.1: the game opens on the first turn of %s
#[test]
fn r3_1_the_game_opens_on_the_first_turn_of_a_side() {
    for (first, label) in [(North, "north"), (South, "south")] {
        let team = formation(&[Knight]);
        let state = create_game(&team, &team, first).unwrap();
        assert_matches(
            &state,
            json!({ "toMove": label, "turn": 1, "acted": null, "result": null }),
        );
    }
}

/// 3.2: a second unit cannot be commanded in the same turn
#[test]
fn r3_2_a_second_unit_cannot_be_commanded_in_the_same_turn() {
    let moved = play(&duel(), [mv("n1", 5, 5)]);
    assert_eq!(moved.acted, acted("n1", true, false));
    expect_refused(try_apply(&moved, &mv("n2", 8, 1)), "3.2");
    expect_refused(try_apply(&moved, &attack("n2", 8, 1)), "3.2");
    expect_refused(try_apply(&moved, &face("n2", E)), "3.2");
}

/// 3.3: a unit may move and then attack, and the state given is left as it was
#[test]
fn r3_3_a_unit_may_move_and_then_attack_and_the_state_given_is_left_as_it_was() {
    let state = duel();
    let before = state.clone();
    let done = play(&state, [mv("n1", 5, 5), attack("n1", 4, 5)]);
    assert_eq!(state, before);
    assert_unit(&done, "n1", json!({ "x": 5, "y": 5 }));
    assert_eq!(done.acted, acted("n1", true, true));
    assert_eq!(done.to_move, North);
}

/// 3.3: a unit may attack and then move
#[test]
fn r3_3_a_unit_may_attack_and_then_move() {
    let done = play(&duel(), [attack("n1", 4, 4), mv("n1", 5, 5)]);
    assert_unit(&done, "n1", json!({ "x": 5, "y": 5 }));
    assert_eq!(done.acted, acted("n1", true, true));
}

/// 3.3: a unit cannot move twice in a turn
#[test]
fn r3_3_a_unit_cannot_move_twice_in_a_turn() {
    let moved = play(&duel(), [mv("n1", 5, 5)]);
    expect_refused(try_apply(&moved, &mv("n1", 5, 4)), "3.3");
}

/// 3.3: a unit cannot attack twice in a turn
#[test]
fn r3_3_a_unit_cannot_attack_twice_in_a_turn() {
    let attacked = play(&duel(), [attack("n1", 4, 4)]);
    expect_refused_any(try_apply(&attacked, &attack("n1", 6, 4)));
}

/// 3.4: changing direction ends the turn at once
#[test]
fn r3_4_changing_direction_ends_the_turn_at_once() {
    let turned = play(&duel(), [face("n1", E)]);
    assert_eq!(unit(&turned, "n1").facing, Some(E));
    assert_matches(
        &turned,
        json!({ "toMove": "south", "turn": 2, "acted": null }),
    );
}

/// 3.4: choosing the direction the unit already faces also ends the turn
#[test]
fn r3_4_choosing_the_direction_the_unit_already_faces_also_ends_the_turn() {
    let turned = play(&duel(), [face("n1", S)]);
    assert_eq!(unit(&turned, "n1").facing, Some(S));
    assert_eq!(turned.to_move, South);
}

/// 3.4: a unit may change direction after moving and attacking
#[test]
fn r3_4_a_unit_may_change_direction_after_moving_and_attacking() {
    let turned = play(&duel(), [mv("n1", 5, 5), attack("n1", 4, 5), face("n1", N)]);
    assert_unit(&turned, "n1", json!({ "x": 5, "y": 5, "facing": "N" }));
    assert_eq!(turned.to_move, South);
}

/// 3.5: a %s cannot change direction
#[test]
fn r3_5_a_ward_cannot_change_direction() {
    for ward in [LightningWard, BarrierWard] {
        let state = arena([p(ward, 5, 2), p(Knight, 8, 0)], [p(Knight, 2, 10)]);
        expect_refused_any(try_apply(&state, &face("n1", S)));
    }
}

/// 3.6: a player may pass without acting
#[test]
fn r3_6_a_player_may_pass_without_acting() {
    let state = duel();
    let passed = play(&state, [PASS]);
    assert_matches(
        &passed,
        json!({ "toMove": "south", "turn": 2, "acted": null, "result": null }),
    );
    assert_eq!(passed.units, state.units);
}

/// 3.6: a player may pass after acting
#[test]
fn r3_6_a_player_may_pass_after_acting() {
    let passed = play(&duel(), [mv("n1", 5, 5), PASS]);
    assert_unit(&passed, "n1", json!({ "x": 5, "y": 5 }));
    assert_matches(
        &passed,
        json!({ "toMove": "south", "turn": 2, "acted": null }),
    );
}

/// 3.7: a unit with wait left cannot be commanded
#[test]
fn r3_7_a_unit_with_wait_left_cannot_be_commanded() {
    let team = formation(&[Scout, Knight]);
    let state = create_game(&team, &formation(&[Knight]), North).unwrap();
    expect_refused(try_apply(&state, &mv("n1", 2, 1)), "3.7");
    expect_refused(try_apply(&state, &attack("n1", 2, 1)), "3.7");
    expect_refused(try_apply(&state, &face("n1", E)), "3.7");
}

/// 3.7: a paralyzed unit cannot be commanded
#[test]
fn r3_7_a_paralyzed_unit_cannot_be_commanded() {
    let state = held();
    assert_eq!(state.to_move, South);
    expect_refused(try_apply(&state, &mv("s1", 5, 7)), "3.7");
    expect_refused(try_apply(&state, &attack("s1", 5, 5)), "3.7");
    expect_refused(try_apply(&state, &face("s1", E)), "3.7");
}

/// 3.8: a unit that has moved cannot move back, so a move cannot be taken back
#[test]
fn r3_8_a_unit_that_has_moved_cannot_move_back_so_a_move_cannot_be_taken_back() {
    let moved = play(&duel(), [mv("n1", 4, 4)]);
    expect_refused(try_apply(&moved, &mv("n1", 5, 4)), "3.3");
    assert_unit(&moved, "n1", json!({ "x": 4, "y": 4 }));
}

/// 3.8: a block draw stands: after a blocked attack the unit cannot attack again
#[test]
fn r3_8_a_block_draw_stands_after_a_blocked_attack_the_unit_cannot_attack_again() {
    let state = patched(&duel(), json!({ "s1": { "y": 5, "facing": "N" } }));
    // A draw of 10 is below the knight's chance to block from the front, 80.
    let blocked = play_rolls(&state, attack("n1", 5, 5), &[10.0]);
    assert_unit(&blocked, "s1", json!({ "hp": 50, "blockModifier": -20 }));
    // No draw is given, so the attack is refused as breaking 3.3 only if none is asked for.
    expect_refused(try_apply(&blocked, &attack("n1", 5, 5)), "3.3");
}

/// 3.9: a special attack is the unit's one attack for the turn
#[test]
fn r3_9_a_special_attack_is_the_units_one_attack_for_the_turn() {
    let state = arena(
        [p(MudGolem, 5, 4), p(Knight, 8, 0)],
        [p(Cleric, 5, 6), p(Knight, 2, 10)],
    );
    let quaked = play(&state, [special("n1")]);
    assert_eq!(quaked.acted, acted("n1", false, true));
    expect_refused_any(try_apply(&quaked, &attack("n1", 5, 3)));
    expect_refused_any(try_apply(
        &play(&state, [attack("n1", 5, 3)]),
        &special("n1"),
    ));
}

/// 3.9: a unit may still move after its special attack
#[test]
fn r3_9_a_unit_may_still_move_after_its_special_attack() {
    let state = arena([p(MudGolem, 5, 4), north_spare()], [p(Cleric, 5, 6)]);
    let done = play(&state, [special("n1"), mv("n1", 5, 2)]);
    assert_eq!(done.acted, acted("n1", true, true));
}

/// 3.10: the turn goes on after a mobile unit has moved and attacked, for it can turn
#[test]
fn r3_10_the_turn_goes_on_after_a_mobile_unit_has_moved_and_attacked_for_it_can_turn() {
    let done = play(&duel(), [mv("n1", 5, 5), attack("n1", 4, 5)]);
    assert_matches(&done, json!({ "toMove": "north", "turn": 1 }));
}

/// 3.10: the turn ends by itself when an immobile unit has attacked
#[test]
fn r3_10_the_turn_ends_by_itself_when_an_immobile_unit_has_attacked() {
    let state = arena(
        [p(LightningWard, 5, 2), p(Knight, 8, 0)],
        [p(Knight, 5, 5), p(Knight, 2, 10)],
    );
    let done = applied(&state, &attack("n1", 5, 5));
    assert_matches(
        &done.state,
        json!({ "toMove": "south", "turn": 2, "acted": null }),
    );
    assert!(done.events.contains(&GameEvent::TurnEnd { side: North }));
}

/// 3.10: the turn ends by itself when the unit begins to focus
#[test]
fn r3_10_the_turn_ends_by_itself_when_the_unit_begins_to_focus() {
    assert_matches(
        &held(),
        json!({ "toMove": "south", "turn": 2, "acted": null }),
    );
}

/// 3.10: the turn ends by itself when the unit has died
#[test]
fn r3_10_the_turn_ends_by_itself_when_the_unit_has_died() {
    let state = arena(
        [p(Assassin, 5, 4).with(json!({ "hp": 4 })), p(Knight, 8, 0)],
        [p(Cleric, 5, 5), p(Knight, 2, 10)],
    );
    let after = play(&state, [special("n1")]);
    assert!(!has(&after, "n1"));
    assert_matches(
        &after,
        json!({ "toMove": "south", "turn": 2, "result": null }),
    );
}

/// 3.11: a turn passes by itself when its player has no unit to command
#[test]
fn r3_11_a_turn_passes_by_itself_when_its_player_has_no_unit_to_command() {
    let start = arena(
        [p(Knight, 5, 4)],
        [p(Knight, 5, 6).with(json!({ "wait": 2 }))],
    );

    let done = applied(&start, &PASS);
    let ends: Vec<GameEvent> = done
        .events
        .iter()
        .filter(|event| matches!(event, GameEvent::TurnEnd { .. }))
        .cloned()
        .collect();
    assert_eq!(
        ends,
        [
            GameEvent::TurnEnd { side: North },
            GameEvent::TurnEnd { side: South }
        ]
    );
    let third = done.state;
    assert_matches(
        &third,
        json!({ "toMove": "north", "turn": 3, "result": null }),
    );
    assert_eq!(unit(&third, "s1").wait, 1);

    let fifth = play(&third, [PASS]);
    assert_matches(
        &fifth,
        json!({ "toMove": "north", "turn": 5, "result": null }),
    );
    assert_eq!(unit(&fifth, "s1").wait, 0);

    assert_matches(
        &play(&fifth, [PASS]),
        json!({ "toMove": "south", "turn": 6, "result": null }),
    );
}

/// 3.12: a %s on the side that moves first opens with its wait
#[test]
fn r3_12_a_kind_on_the_side_that_moves_first_opens_with_its_wait() {
    for kind in TYPES {
        let expected = if OPENS_WAITING.contains(&kind) { 1 } else { 0 };
        assert_eq!(opening_wait(kind, North), expected, "{}", type_name(kind));
    }
}

/// 3.12: opens_waiting is true for exactly the eight kinds that open waiting
#[test]
fn r3_12_opens_waiting_names_the_kinds_that_open_waiting() {
    for kind in UnitType::ALL {
        let expected = OPENS_WAITING.contains(&kind);
        assert_eq!(kind.opens_waiting(), expected, "{}", type_name(kind));
        assert_eq!(kind.traits().opens_waiting, expected, "{}", type_name(kind));
    }
}

/// 3.13: a %s on the side that moves second opens ready
#[test]
fn r3_13_a_kind_on_the_side_that_moves_second_opens_ready() {
    for kind in OPENS_WAITING {
        assert_eq!(opening_wait(kind, South), 0, "{}", type_name(kind));
    }
}

/// 3.2: a command to a unit that is not on the board is refused
#[test]
fn r3_2_a_command_to_a_unit_that_is_not_on_the_board_is_refused() {
    let state = arena([p(Knight, 5, 4), north_spare()], [south_spare()]);
    expect_refused(try_apply(&state, &mv("n9", 5, 5)), "3.2");
}

/// 1.3: a change to a direction that is not north, east, south, or west is refused
// Rust's Direction has four values, so a fifth cannot be built; the refusal comes where a
// command is read from JSON, which is the only way one could arrive.
#[test]
fn r1_3_a_change_to_a_direction_that_is_not_north_east_south_or_west_is_refused() {
    let sideways = json!({ "type": "face", "unit": "n1", "direction": "NE" });
    assert!(serde_json::from_value::<Command>(sideways).is_err());
}
