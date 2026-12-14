//! Section 5, blocking: the Rust form of `engine/tests/blocking.test.ts`.

use serde_json::{Value, json};
use spirecrown_engine::{Refused, create_game};

use crate::helpers::*;

/// North's attacker n1 at (5,4), straight north of south's target s1 at (5,5).
pub fn face_off(attacker: UnitType, target: UnitType, fields: Value) -> GameState {
    arena(
        [p(attacker, 5, 4), north_spare()],
        [p(target, 5, 5).with(fields), south_spare()],
    )
}

fn strike() -> Command {
    attack("n1", 5, 5)
}

fn knight_chance(fields: Value) -> i32 {
    hit_chance(&face_off(Knight, Knight, fields), "n1", "s1")
}

/// A north Scout n1 and the south knight s1 it aims at, facing the way given.
fn shot(scout: (i32, i32), target: (i32, i32), facing: &str) -> GameState {
    arena(
        [p(Scout, scout.0, scout.1), north_spare()],
        [
            p(Knight, target.0, target.1).with(json!({ "facing": facing })),
            south_spare(),
        ],
    )
}

fn decayed(modifier: f64, turns: usize) -> f64 {
    let state = face_off(Knight, Knight, json!({ "blockModifier": modifier }));
    unit(&play(&state, passes_of(turns)), "s1").block_modifier
}

/// Each type that can block: its chance to be hit from the front and from the side.
const CHANCES: [(UnitType, i32, i32); 10] = [
    (Knight, 20, 60),
    (Scout, 40, 70),
    (Assassin, 30, 65),
    (Pyromancer, 67, 84),
    (DragonspeakerMage, 67, 84),
    (DarkMagicWitch, 80, 90),
    (DragonTyrant, 60, 80),
    (Berserker, 75, 88),
    (BeastRider, 55, 78),
    (Furgon, 50, 75),
];

const NO_BLOCKING: [UnitType; 7] = [
    Cleric,
    Enchantress,
    MudGolem,
    GolemAmbusher,
    FrostGolem,
    StoneGolem,
    PoisonWisp,
];

/// 5.11: a %s, with no Blocking, cannot block
#[test]
fn r5_11_a_kind_with_no_blocking_cannot_block() {
    for kind in NO_BLOCKING {
        let state = face_off(Knight, kind, json!({}));
        let label = type_name(kind);
        assert_eq!(hit_chance(&state, "n1", "s1"), 100, "{label}");
        assert_eq!(
            unit(&play(&state, [strike()]), "s1").block_modifier,
            0.0,
            "{label}"
        );
    }
}

/// 5.11: a paralyzed unit cannot block
#[test]
fn r5_11_a_paralyzed_unit_cannot_block() {
    let state = arena(
        [p(Knight, 5, 4), p(FrostGolem, 5, 2)],
        [p(Knight, 5, 5), south_spare()],
    );
    assert_eq!(hit_chance(&state, "n1", "s1"), 20);
    assert_eq!(
        hit_chance(&play(&state, [attack("n2", 5, 5)]), "n1", "s1"),
        100
    );
}

/// 5.11: a focusing unit cannot block
#[test]
fn r5_11_a_focusing_unit_cannot_block() {
    let state = arena_first(
        [p(Knight, 5, 4), north_spare()],
        [p(BarrierWard, 5, 5), p(Knight, 5, 7)],
        South,
    );
    assert_eq!(hit_chance(&state, "n1", "s1"), 0);
    assert_eq!(
        hit_chance(&play(&state, [attack("s1", 5, 7)]), "n1", "s1"),
        100
    );
}

/// 5.11: a poisoned unit can still block
#[test]
fn r5_11_a_poisoned_unit_can_still_block() {
    let state = arena(
        [p(Knight, 5, 4), p(PoisonWisp, 3, 5)],
        [p(Knight, 5, 5), south_spare()],
    );
    assert_eq!(
        hit_chance(&play(&state, [attack("n2", 3, 5)]), "n1", "s1"),
        20
    );
}

/// 5.12: the larger of the column gap and the row gap decides where an attack comes from
#[test]
fn r5_12_the_larger_of_the_column_gap_and_the_row_gap_decides_where_an_attack_comes_from() {
    assert_eq!(hit_chance(&shot((5, 1), (6, 5), "N"), "n1", "s1"), 20);
    assert_eq!(hit_chance(&shot((5, 1), (6, 5), "W"), "n1", "s1"), 60);
    assert_eq!(hit_chance(&shot((5, 1), (6, 5), "E"), "n1", "s1"), 60);
    assert_eq!(hit_chance(&shot((5, 1), (6, 5), "S"), "n1", "s1"), 100);

    assert_eq!(hit_chance(&shot((1, 4), (5, 5), "W"), "n1", "s1"), 20);
    assert_eq!(hit_chance(&shot((1, 4), (5, 5), "N"), "n1", "s1"), 60);
    assert_eq!(hit_chance(&shot((1, 4), (5, 5), "E"), "n1", "s1"), 100);
}

/// 5.13: an attack from the front or the side can be blocked, and one from the back cannot
#[test]
fn r5_13_an_attack_from_the_front_or_the_side_can_be_blocked_and_one_from_the_back_cannot() {
    assert_eq!(knight_chance(json!({ "facing": "N" })), 20);
    assert_eq!(knight_chance(json!({ "facing": "E" })), 60);
    assert_eq!(knight_chance(json!({ "facing": "W" })), 60);
    assert_eq!(knight_chance(json!({ "facing": "S" })), 100);
}

/// 5.13: on an exact diagonal an attack is from the back or the front, never the side
#[test]
fn r5_13_on_an_exact_diagonal_an_attack_is_from_the_back_or_the_front_never_the_side() {
    assert_eq!(hit_chance(&shot((3, 3), (5, 5), "E"), "n1", "s1"), 100);
    assert_eq!(hit_chance(&shot((3, 3), (5, 5), "S"), "n1", "s1"), 100);
    assert_eq!(hit_chance(&shot((3, 3), (5, 5), "N"), "n1", "s1"), 20);
    assert_eq!(hit_chance(&shot((3, 3), (5, 5), "W"), "n1", "s1"), 20);
}

/// 5.14: a %s is hit %i times in 100 from the front and %i from the side
#[test]
fn r5_14_a_kind_is_hit_so_many_times_in_100_from_the_front_and_from_the_side() {
    for (kind, front, side) in CHANCES {
        let label = type_name(kind);
        let from = |facing: &str| {
            hit_chance(
                &face_off(Knight, kind, json!({ "facing": facing })),
                "n1",
                "s1",
            )
        };
        assert_eq!(from("N"), front, "{label} from the front");
        assert_eq!(from("E"), side, "{label} from the side");
    }
}

/// 5.14: the modifier is added before the side's half is taken, rounded down
#[test]
fn r5_14_the_modifier_is_added_before_the_sides_half_is_taken_rounded_down() {
    assert_eq!(
        knight_chance(json!({ "facing": "N", "blockModifier": -15 })),
        35
    );
    assert_eq!(
        knight_chance(json!({ "facing": "E", "blockModifier": -15 })),
        68
    );
    assert_eq!(
        knight_chance(json!({ "facing": "N", "blockModifier": 10 })),
        10
    );
    assert_eq!(
        knight_chance(json!({ "facing": "E", "blockModifier": 10 })),
        55
    );
}

/// 5.14: the chance to block is held between 0 and 100
#[test]
fn r5_14_the_chance_to_block_is_held_between_0_and_100() {
    assert_eq!(
        knight_chance(json!({ "facing": "N", "blockModifier": 80 })),
        0
    );
    assert_eq!(
        knight_chance(json!({ "facing": "N", "blockModifier": -100 })),
        100
    );
    assert_eq!(
        knight_chance(json!({ "facing": "E", "blockModifier": -100 })),
        100
    );
    assert_eq!(
        knight_chance(json!({ "facing": "S", "blockModifier": 80 })),
        100
    );
}

/// 5.14: a Knight at +48 blocks every attack from the front and 64 in 100 from the side
// Seed's reply below "TAO Blocking System" (B): from the front 80 + 48 = 128, and from the side
// "you can just divided 128% by 2".
#[test]
fn r5_14_a_knight_at_plus_48_blocks_everything_from_the_front_and_64_in_100_from_the_side() {
    assert_eq!(
        knight_chance(json!({ "facing": "N", "blockModifier": 48 })),
        0,
        "from the front, 128 held at 100 (B)"
    );
    assert_eq!(
        knight_chance(json!({ "facing": "E", "blockModifier": 48 })),
        36,
        "from the side, 128 halved to 64 (B)"
    );
}

/// 5.15: the attack is blocked when the number drawn is below the chance to block
#[test]
fn r5_15_the_attack_is_blocked_when_the_number_drawn_is_below_the_chance_to_block() {
    let front = face_off(Knight, Knight, json!({}));
    assert_eq!(unit(&play_rolls(&front, strike(), &[79.0]), "s1").hp, 50);
    assert_eq!(unit(&play_rolls(&front, strike(), &[80.0]), "s1").hp, 33);

    let side = face_off(Knight, Knight, json!({ "facing": "E" }));
    assert_eq!(unit(&play_rolls(&side, strike(), &[39.0]), "s1").hp, 50);
    assert_eq!(unit(&play_rolls(&side, strike(), &[40.0]), "s1").hp, 33);
}

/// 5.15: no number is drawn when the chance to block is 0 or 100
#[test]
fn r5_15_no_number_is_drawn_when_the_chance_to_block_is_0_or_100() {
    let back = face_off(Knight, Knight, json!({ "facing": "S" }));
    assert_eq!(unit(&play_rolls(&back, strike(), &[]), "s1").hp, 33);

    let certain = face_off(Knight, Knight, json!({ "blockModifier": 20 }));
    assert_eq!(unit(&play_rolls(&certain, strike(), &[]), "s1").hp, 50);
}

/// 5.15: an attack that needs a draw cannot be applied without one
#[test]
fn r5_15_an_attack_that_needs_a_draw_cannot_be_applied_without_one() {
    let state = face_off(Knight, Knight, json!({}));
    assert!(matches!(try_apply(&state, &strike()), Err(Refused::NoDraw)));
}

/// 5.15: each target of one attack gets its own draw
#[test]
fn r5_15_each_target_of_one_attack_gets_its_own_draw() {
    let state = arena(
        [p(BeastRider, 5, 3), north_spare()],
        [p(Knight, 5, 4), p(Knight, 5, 5), south_spare()],
    );
    let hit = play_rolls(&state, attack("n1", 5, 4), &[90.0, 90.0]);
    assert_eq!(unit(&hit, "s1").hp, 36);
    assert_eq!(unit(&hit, "s2").hp, 36);

    let blocked = play_rolls(&state, attack("n1", 5, 4), &[10.0, 10.0]);
    assert_eq!(unit(&blocked, "s1").hp, 50);
    assert_eq!(unit(&blocked, "s2").hp, 50);
}

/// 5.16: a blocked attack does no damage, and a unit that blocks from the front stays put
#[test]
fn r5_16_a_blocked_attack_does_no_damage_and_a_unit_that_blocks_from_the_front_stays_put() {
    let done = apply_always(&face_off(Knight, Knight, json!({})), &strike(), 0.0);
    assert_unit(&done.state, "s1", json!({ "hp": 50, "facing": "N" }));
    assert!(done.events.contains(&GameEvent::Block { unit: id("s1") }));
}

/// 5.16: a unit that blocks from the side turns to face its attacker
#[test]
fn r5_16_a_unit_that_blocks_from_the_side_turns_to_face_its_attacker() {
    let from_north = play_rolls(
        &face_off(Knight, Knight, json!({ "facing": "E" })),
        strike(),
        &[0.0],
    );
    assert_unit(&from_north, "s1", json!({ "hp": 50, "facing": "N" }));

    let from_west = play_rolls(&shot((1, 5), (5, 5), "S"), attack("n1", 5, 5), &[0.0]);
    assert_unit(&from_west, "s1", json!({ "hp": 50, "facing": "W" }));
}

/// 5.16: a unit facing %s that blocks an attack from the north-west keeps its facing
#[test]
fn r5_16_a_unit_facing_a_direction_that_blocks_an_attack_from_the_north_west_keeps_its_facing() {
    for facing in ["N", "W"] {
        let blocked = play_rolls(&shot((3, 3), (5, 5), facing), attack("n1", 5, 5), &[0.0]);
        assert_unit(&blocked, "s1", json!({ "hp": 50, "facing": facing }));
    }
}

/// 5.17: every unit starts with a blocking modifier of 0
#[test]
fn r5_17_every_unit_starts_with_a_blocking_modifier_of_0() {
    let state = create_game(&DEFAULT_TEAM, &DEFAULT_TEAM, North).unwrap();
    assert_eq!(state.units.len(), 20);
    for each in &state.units {
        assert_eq!(each.block_modifier, 0.0, "{}", name(each.id));
    }
}

/// 5.18: a hit from the front raises the modifier by the target's Blocking
#[test]
fn r5_18_a_hit_from_the_front_raises_the_modifier_by_the_targets_blocking() {
    let hit = play_rolls(&face_off(Knight, Knight, json!({})), strike(), &[99.0]);
    assert_unit(&hit, "s1", json!({ "hp": 33, "blockModifier": 80 }));
    assert_eq!(hit_chance(&hit, "n1", "s1"), 0);

    let scorched = play_rolls(&face_off(Knight, Pyromancer, json!({})), strike(), &[33.0]);
    assert_unit(&scorched, "s1", json!({ "hp": 8, "blockModifier": 33 }));
}

/// 5.18: a hit from the side raises the modifier by the target's Blocking
#[test]
fn r5_18_a_hit_from_the_side_raises_the_modifier_by_the_targets_blocking() {
    let hit = play_rolls(
        &face_off(Knight, Knight, json!({ "facing": "E" })),
        strike(),
        &[40.0],
    );
    assert_unit(
        &hit,
        "s1",
        json!({ "hp": 33, "blockModifier": 80, "facing": "E" }),
    );
}

/// 5.18: a hit from behind leaves the modifier alone
#[test]
fn r5_18_a_hit_from_behind_leaves_the_modifier_alone() {
    let hit = play_rolls(
        &face_off(Knight, Knight, json!({ "facing": "S" })),
        strike(),
        &[],
    );
    assert_unit(&hit, "s1", json!({ "hp": 33, "blockModifier": 0 }));
}

/// 5.18: a block from the front lowers the modifier by 100 less the target's Blocking
#[test]
fn r5_18_a_block_from_the_front_lowers_the_modifier_by_100_less_the_targets_blocking() {
    let blocked = play_rolls(&face_off(Knight, Knight, json!({})), strike(), &[0.0]);
    assert_unit(&blocked, "s1", json!({ "hp": 50, "blockModifier": -20 }));
    assert_eq!(hit_chance(&blocked, "n1", "s1"), 40);

    let parried = play_rolls(&face_off(Knight, Pyromancer, json!({})), strike(), &[32.0]);
    assert_unit(&parried, "s1", json!({ "hp": 30, "blockModifier": -67 }));
}

/// 5.18: a block from the side lowers the modifier by 200 less the target's Blocking
#[test]
fn r5_18_a_block_from_the_side_lowers_the_modifier_by_200_less_the_targets_blocking() {
    let blocked = play_rolls(
        &face_off(Knight, Knight, json!({ "facing": "E" })),
        strike(),
        &[39.0],
    );
    assert_unit(&blocked, "s1", json!({ "hp": 50, "blockModifier": -120 }));

    let parried = play_rolls(
        &face_off(Knight, Pyromancer, json!({ "facing": "W" })),
        strike(),
        &[15.0],
    );
    assert_unit(&parried, "s1", json!({ "hp": 30, "blockModifier": -167 }));
}

/// 5.18: at a unit's own chance to block, a hit's rise and a block's fall cancel out on average
// B: a Knight "should be constrained to blocking 8 out of every 10 consecutive attacks". A unit
// that blocks p of attacks gains `rise` on the 1 − p it is hit and loses `fall` on the p it
// blocks, so the modifier holds still when (1 − p) × rise = p × fall.
#[test]
fn r5_18_a_hits_rise_and_a_blocks_fall_cancel_out_at_the_units_own_chance() {
    for (kind, _, _) in CHANCES {
        let blocking = f64::from(kind.stats().blocking);
        for (way, facing, share) in [("front", "N", 100.0), ("side", "E", 200.0)] {
            let state = face_off(Knight, kind, json!({ "facing": facing }));
            let rise = unit(&play_rolls(&state, strike(), &[99.0]), "s1").block_modifier;
            let fall = -unit(&play_rolls(&state, strike(), &[0.0]), "s1").block_modifier;
            let p = blocking / share;
            assert_close_because(
                (1.0 - p) * rise,
                p * fall,
                format_args!(
                    "{} from the {way}: a hit adds {rise} and a block takes {fall}, which doesn't \
                     keep {p} of attacks blocked on average",
                    type_name(kind)
                ),
            );
        }
    }
}

/// 5.19: at the end of every turn, either player's, each modifier is multiplied by 0.9
#[test]
fn r5_19_at_the_end_of_every_turn_either_players_each_modifier_is_multiplied_by_0_9() {
    assert_close(decayed(80.0, 1), 72.0);
    assert_close(decayed(80.0, 2), 64.8);
    assert_close(decayed(-20.0, 1), -18.0);
    assert_close(decayed(10.0, 1), 9.0);
}

/// 5.19: a modifier nearer to 0 than 2 becomes 0
#[test]
fn r5_19_a_modifier_nearer_to_0_than_2_becomes_0() {
    assert_eq!(decayed(1.0, 1).abs(), 0.0);
    assert_eq!(decayed(-1.0, 1).abs(), 0.0);
    assert_eq!(decayed(2.0, 2).abs(), 0.0);
}

/// 5.18, 5.19: a Knight that blocks once from the side cannot block from the front until the fourth turn ends
// A blog comment under B: "your knight blocks from the side once, and he can't block at all for
// many turns". 80 − 200 = −120 decays to −108, −97.2, −87.48, and −78.732: 80 − 78.732 = 1.268.
#[test]
fn r5_18_a_knight_that_blocks_from_the_side_cannot_block_from_the_front_for_three_turns() {
    for (turns, chance) in [(1, 100), (2, 100), (3, 100), (4, 99)] {
        assert_eq!(
            knight_chance(json!({ "facing": "N", "blockModifier": decayed(-120.0, turns) })),
            chance,
            "{turns} turn ends after a side block (P, a blog comment under B)"
        );
    }
}

/// 5.18, 5.19: a unit hit during a turn has its new modifier decayed at that turn's end
// A player under B raised an Assassin's blocking "from -15 to +50" with one hit: −15 + 70 = 55,
// and the turn's end makes it 49.5.
#[test]
fn r5_19_a_unit_hit_during_a_turn_has_its_new_modifier_decayed_at_that_turns_end() {
    let state = face_off(
        Knight,
        Assassin,
        json!({ "facing": "N", "blockModifier": -15 }),
    );
    let hit = play_rolls(&state, strike(), &[99.0]);
    assert_eq!(
        unit(&hit, "s1").block_modifier,
        55.0,
        "the Assassin hit at -15 (P, a blog comment under B)"
    );
    assert_close(unit(&play(&hit, [PASS]), "s1").block_modifier, 49.5);
}

/// 5.20: a %s that is not focusing blocks every blockable attack
#[test]
fn r5_20_a_ward_that_is_not_focusing_blocks_every_blockable_attack() {
    for ward in [LightningWard, BarrierWard] {
        let state = face_off(Knight, ward, json!({}));
        assert_eq!(hit_chance(&state, "n1", "s1"), 0, "{}", type_name(ward));

        let after = play_rolls(&state, strike(), &[]);
        assert_unit(
            &after,
            "s1",
            json!({
                "hp": unit(&state, "s1").hp,
                "blockModifier": 0,
                "facing": null,
            }),
        );
    }
}

/// 5.20: a ward blocks equally from every side
#[test]
fn r5_20_a_ward_blocks_equally_from_every_side() {
    let state = arena(
        [
            p(Knight, 5, 4),
            p(Berserker, 4, 5),
            p(MudGolem, 6, 5),
            p(Scout, 5, 9),
        ],
        [p(LightningWard, 5, 5), south_spare()],
    );
    for attacker in ["n1", "n2", "n3", "n4"] {
        assert_eq!(hit_chance(&state, attacker, "s1"), 0, "{attacker}");
    }
}

/// 5.20: for a ward a hit adds nothing to the modifier and a block takes nothing from it
// 22 × (100 − 18) / 100 = 18.04.
#[test]
fn r5_20_for_a_ward_a_hit_adds_nothing_to_the_modifier_and_a_block_takes_nothing_from_it() {
    let state = face_off(Knight, LightningWard, json!({ "blockModifier": -30 }));
    assert_eq!(hit_chance(&state, "n1", "s1"), 30);
    assert_unit(
        &play_rolls(&state, strike(), &[70.0]),
        "s1",
        json!({ "hp": 38, "blockModifier": -30 }),
    );
    assert_unit(
        &play_rolls(&state, strike(), &[69.0]),
        "s1",
        json!({ "hp": 56, "blockModifier": -30 }),
    );
}

/// 5.21: the damage and the chance to hit can be read before the attack is made
#[test]
fn r5_21_the_damage_and_the_chance_to_hit_can_be_read_before_the_attack_is_made() {
    let state = face_off(Knight, Knight, json!({}));
    let before = state.clone();
    assert_eq!(damage(&state, "n1", "s1"), 17);
    assert_eq!(hit_chance(&state, "n1", "s1"), 20);
    assert_eq!(state, before);
}

/// 5.18: a hit on a unit that cannot block leaves its modifier unchanged
#[test]
fn r5_18_a_hit_on_a_unit_that_cannot_block_leaves_its_modifier_unchanged() {
    let state = arena(
        [p(Knight, 5, 4), p(FrostGolem, 5, 2), north_spare()],
        [p(Knight, 5, 5), south_spare()],
    );
    let hit = play(&state, [attack("n2", 5, 5), PASS, attack("n1", 5, 5)]);
    assert_eq!(unit(&hit, "s1").block_modifier, 0.0);
}
