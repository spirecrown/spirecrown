//! Section 6, recovery: the Rust form of `engine/tests/recovery.test.ts`.

use serde_json::{Value, json};

use crate::helpers::*;

/// North's unit n1 at (5,4) with nothing near it.
fn lone(kind: UnitType, fields: Value) -> GameState {
    arena([p(kind, 5, 4).with(fields), north_spare()], [south_spare()])
}

#[derive(Clone, Copy, PartialEq)]
enum Did {
    Both,
    Moved,
    Attacked,
}

/// The wait n1 has once its turn is over. It moves one tile south, attacks the empty tile
/// `reach` tiles north of where it then stands, or does both.
fn wait_after(kind: UnitType, did: Did, reach: i32) -> i32 {
    let mut commands = Vec::new();
    if did != Did::Attacked {
        commands.push(mv("n1", 5, 5));
    }
    if did != Did::Moved {
        let row = if did == Did::Attacked { 4 } else { 5 };
        commands.push(attack("n1", 5, row - reach));
    }
    commands.push(PASS);
    unit(&play(&lone(kind, json!({})), commands), "n1").wait
}

/// Type, the reach of its test attack, and its wait after both, a move, and an attack.
const WAITS: [(UnitType, i32, i32, i32, i32); 4] = [
    (Knight, 1, 1, 0, 1),
    (Scout, 1, 2, 1, 1),
    (Pyromancer, 3, 3, 1, 2),
    (Cleric, 0, 5, 2, 3),
];

/// A north Berserker n1 beside the south knight s1.
fn brawl(fields: Value) -> GameState {
    arena(
        [p(Berserker, 5, 4), north_spare()],
        [p(Knight, 5, 5).with(fields), south_spare()],
    )
}

/// 6.1: after acting, a unit sits out as many of its owner's turns as its wait
#[test]
fn r6_1_after_acting_a_unit_sits_out_as_many_of_its_owners_turns_as_its_wait() {
    let third = play(&lone(Knight, json!({})), [attack("n1", 5, 3), PASS, PASS]);
    assert_eq!(third.to_move, North);
    assert_eq!(unit(&third, "n1").wait, 1);
    expect_refused(try_apply(&third, &mv("n1", 5, 5)), "3.7");

    let fifth = play(&third, [PASS, PASS]);
    assert_eq!(unit(&fifth, "n1").wait, 0);
    assert_unit(
        &play(&fifth, [mv("n1", 5, 5)]),
        "n1",
        json!({ "x": 5, "y": 5 }),
    );
}

/// 6.2: a %s that moved and attacked waits its Recovery
#[test]
fn r6_2_a_kind_that_moved_and_attacked_waits_its_recovery() {
    for (kind, reach, both, _, _) in WAITS {
        assert_eq!(
            wait_after(kind, Did::Both, reach),
            both,
            "{}",
            type_name(kind)
        );
    }
}

/// 6.2: a %s that only moved waits half its Recovery, rounded down
#[test]
fn r6_2_a_kind_that_only_moved_waits_half_its_recovery_rounded_down() {
    for (kind, reach, _, moved, _) in WAITS {
        assert_eq!(
            wait_after(kind, Did::Moved, reach),
            moved,
            "{}",
            type_name(kind)
        );
    }
}

/// 6.2: a %s that only attacked waits half its Recovery, rounded up
#[test]
fn r6_2_a_kind_that_only_attacked_waits_half_its_recovery_rounded_up() {
    for (kind, reach, _, _, attacked) in WAITS {
        assert_eq!(
            wait_after(kind, Did::Attacked, reach),
            attacked,
            "{}",
            type_name(kind)
        );
    }
}

/// 6.2: a unit that only changed direction, or did nothing, does not wait
#[test]
fn r6_2_a_unit_that_only_changed_direction_or_did_nothing_does_not_wait() {
    let turned = play(&lone(Pyromancer, json!({})), [face("n1", E)]);
    assert_eq!(unit(&turned, "n1").wait, 0);
    let idle = play(&lone(Pyromancer, json!({})), [PASS]);
    assert_eq!(unit(&idle, "n1").wait, 0);
}

/// 6.3: an immobile unit waits its full Recovery after attacking
#[test]
fn r6_3_an_immobile_unit_waits_its_full_recovery_after_attacking() {
    let struck = play(&lone(LightningWard, json!({})), [attack("n1", 5, 5)]);
    assert_eq!(struck.to_move, South);
    assert_eq!(unit(&struck, "n1").wait, 4);

    let shielded = play(&lone(BarrierWard, json!({})), [attack("n1", 5, 4)]);
    assert_eq!(shielded.to_move, South);
    assert_eq!(unit(&shielded, "n1").wait, 2);
}

/// 6.4: a wait counts down at the end of its owner's turns only
#[test]
fn r6_4_a_wait_counts_down_at_the_end_of_its_owners_turns_only() {
    let first = lone(Knight, json!({ "wait": 2 }));
    let second = play(&first, [PASS]);
    assert_eq!(unit(&second, "n1").wait, 1);
    let third = play(&second, [PASS]);
    assert_eq!(unit(&third, "n1").wait, 1);
    let fourth = play(&third, [PASS]);
    assert_eq!(unit(&fourth, "n1").wait, 0);
    assert_eq!(unit(&play(&fourth, [PASS]), "n1").wait, 0);
}

/// 6.4: the unit that acted takes its new wait and does not count it down that turn
#[test]
fn r6_4_the_unit_that_acted_takes_its_new_wait_and_does_not_count_it_down_that_turn() {
    let state = arena(
        [
            p(Pyromancer, 5, 4),
            p(Scout, 8, 0).with(json!({ "wait": 2 })),
            p(Knight, 2, 0),
        ],
        [south_spare()],
    );
    let second = play(&state, [mv("n1", 5, 5), attack("n1", 5, 2), PASS]);
    assert_eq!(unit(&second, "n1").wait, 3);
    assert_eq!(unit(&second, "n2").wait, 1);
}

/// 6.5: a stun adds 1 turn to the target's wait (9.11)
#[test]
fn r6_5_a_stun_adds_1_turn_to_the_targets_wait() {
    let fresh = applied(&brawl(json!({ "facing": "S" })), &attack("n1", 5, 5));
    assert_unit(&fresh.state, "s1", json!({ "hp": 33, "wait": 1 }));
    assert!(fresh.events.contains(&GameEvent::Stun { unit: id("s1") }));

    let waiting = play(
        &brawl(json!({ "facing": "S", "wait": 2 })),
        [attack("n1", 5, 5)],
    );
    assert_eq!(unit(&waiting, "s1").wait, 3);
}

/// 6.5: a stunned unit sits out its owner's next turn
#[test]
fn r6_5_a_stunned_unit_sits_out_its_owners_next_turn() {
    let second = play(&brawl(json!({ "facing": "S" })), [attack("n1", 5, 5), PASS]);
    assert_eq!(second.to_move, South);
    expect_refused(try_apply(&second, &mv("s1", 5, 6)), "3.7");
    assert_eq!(unit(&play(&second, [PASS]), "s1").wait, 0);
}

/// 6.5: a blocked attack does not stun (9.11)
#[test]
fn r6_5_a_blocked_attack_does_not_stun() {
    let blocked = play_rolls(&brawl(json!({})), attack("n1", 5, 5), &[0.0]);
    assert_unit(&blocked, "s1", json!({ "hp": 50, "wait": 0 }));

    let hit = play_rolls(&brawl(json!({})), attack("n1", 5, 5), &[99.0]);
    assert_unit(&hit, "s1", json!({ "hp": 33, "wait": 1 }));
}
