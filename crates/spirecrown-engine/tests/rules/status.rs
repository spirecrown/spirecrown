//! Section 7, status effects: the Rust form of `engine/tests/status.test.ts`.

use serde_json::{Value, json};
use spirecrown_engine::FocusKind;

use crate::helpers::*;

/// A north Enchantress n1 at (5,4) that has paralyzed the south knight s1 at (5,6). It is
/// south's turn. Extra units are n3, n4, ... and s3, s4, ...
fn spellbound(south: Vec<Piece>, north: Vec<Piece>) -> GameState {
    let mut north_team = vec![p(Enchantress, 5, 4), north_spare()];
    north_team.extend(north);
    let mut south_team = vec![p(Knight, 5, 6), south_spare()];
    south_team.extend(south);
    let state = arena(north_team, south_team);
    play(&state, [attack("n1", 5, 4)])
}

/// A north Barrier Ward n1 at (5,2) that has put a Barrier on the north knight n2 at (5,4).
/// It is south's turn. Extra units are n3, ... and s1, ..., with south's spare last.
fn shielded(south: Vec<Piece>, north: Vec<Piece>, fields: Value) -> GameState {
    let mut north_team = vec![p(BarrierWard, 5, 2), p(Knight, 5, 4).with(fields)];
    north_team.extend(north);
    let mut south_team = south;
    south_team.push(south_spare());
    let state = arena(north_team, south_team);
    play(&state, [attack("n1", 5, 4)])
}

/// A south Poison Wisp s1 at (3,3) that has poisoned the north knight n1 at (5,3).
fn sickened(fields: Value) -> GameState {
    let state = arena_first(
        [p(Knight, 5, 3).with(fields), north_spare()],
        [p(PoisonWisp, 3, 3), p(Knight, 5, 4)],
        South,
    );
    play(&state, [attack("s1", 3, 3)])
}

/// Each caster n1 at (5,4), the tile it aims at to reach s1 at (5,6), and what it then holds.
const CASTERS: [(UnitType, FocusKind, i32, i32, &[&str]); 5] = [
    (Enchantress, FocusKind::Paralyze, 5, 4, &["s1"]),
    (FrostGolem, FocusKind::Paralyze, 5, 6, &["s1"]),
    (StoneGolem, FocusKind::Armor, 5, 5, &["n1", "s1"]),
    (BarrierWard, FocusKind::Barrier, 5, 6, &["s1"]),
    (PoisonWisp, FocusKind::Poison, 5, 4, &["s1"]),
];

fn cast(kind: UnitType, x: i32, y: i32) -> GameState {
    let state = arena(
        [p(kind, 5, 4), north_spare()],
        [p(Knight, 5, 6), south_spare()],
    );
    play(&state, [attack("n1", x, y)])
}

/// 7.1: a unit under no spell has no status effect
#[test]
fn r7_1_a_unit_under_no_spell_has_no_status_effect() {
    let state = arena([p(Knight, 5, 4)], [south_spare()]);
    assert_matches(
        &effects(&state, "n1"),
        json!({
            "paralyzed": false,
            "poisoned": false,
            "barriered": false,
            "focusing": false,
            "armorBonus": 0,
            "powerBonus": 0,
        }),
    );
}

/// 7.1: different status effects stack
#[test]
fn r7_1_different_status_effects_stack() {
    let held = play(&spellbound(vec![], vec![p(PoisonWisp, 7, 6)]), [PASS]);
    let both = play(&held, [attack("n3", 7, 6)]);
    assert_matches(
        &effects(&both, "s1"),
        json!({ "paralyzed": true, "poisoned": true }),
    );
}

/// 7.1: two Armor bonuses stack
// With +60 Armor the knight has 85 and the Golem 90: 22 × 15 / 100 = 3.3, 22 × 10 / 100 = 2.2.
#[test]
fn r7_1_two_armor_bonuses_stack() {
    let state = arena(
        [p(StoneGolem, 5, 4), p(Knight, 5, 5)],
        [p(StoneGolem, 5, 6), south_spare()],
    );
    let twice = play(&state, [attack("n1", 5, 5), attack("s1", 5, 5)]);
    assert_eq!(effects(&twice, "n2").armor_bonus, 60);
    assert_eq!(effects(&twice, "n1").armor_bonus, 60);
    assert_eq!(effects(&twice, "s1").armor_bonus, 60);
    assert_eq!(damage(&twice, "s2", "n2"), 3);
    assert_eq!(damage(&twice, "s2", "n1"), 2);
}

/// 7.2: the spell of a %s lasts while it focuses, with no count of turns
#[test]
fn r7_2_the_spell_of_a_kind_lasts_while_it_focuses_with_no_count_of_turns() {
    for (kind, focus, x, y, held) in CASTERS {
        let label = type_name(kind);
        let begun = cast(kind, x, y);
        assert_eq!(
            unit(&begun, "n1").focus.as_ref().map(|each| each.kind),
            Some(focus),
            "{label}"
        );
        assert_eq!(holds(&begun, "n1"), held, "{label}");
        assert!(effects(&begun, "n1").focusing, "{label}");

        let later = play(&begun, passes_of(4));
        assert_eq!(holds(&later, "n1"), held, "{label}");
        assert!(effects(&later, "n1").focusing, "{label}");
    }
}

/// 7.3: the turn of a %s ends when it begins to focus
#[test]
fn r7_3_the_turn_of_a_kind_ends_when_it_begins_to_focus() {
    for (kind, _, x, y, _) in CASTERS {
        assert_matches(
            &cast(kind, x, y),
            json!({ "toMove": "south", "turn": 2, "acted": null }),
        );
    }
}

/// 7.4: focus ends when the caster is damaged
#[test]
fn r7_4_focus_ends_when_the_caster_is_damaged() {
    let burned = play(
        &spellbound(vec![p(Pyromancer, 8, 4)], vec![]),
        [attack("s3", 5, 4)],
    );
    assert_unit(&burned, "n1", json!({ "hp": 20, "focus": null }));
    assert!(!effects(&burned, "n1").focusing);
    assert!(!effects(&burned, "s1").paralyzed);
}

/// 7.4: focus ends when the caster is paralyzed
#[test]
fn r7_4_focus_ends_when_the_caster_is_paralyzed() {
    let frozen = play(
        &spellbound(vec![p(FrostGolem, 5, 8)], vec![]),
        [attack("s3", 5, 4)],
    );
    assert_matches(
        &effects(&frozen, "n1"),
        json!({ "paralyzed": true, "focusing": false }),
    );
    assert!(!effects(&frozen, "s1").paralyzed);
}

/// 7.4: focus ends when the caster is given any command, a change of direction included
#[test]
fn r7_4_focus_ends_when_the_caster_is_given_any_command_a_change_of_direction_included() {
    let fifth = play(&cast(FrostGolem, 5, 6), passes_of(3));
    assert_eq!(fifth.to_move, North);
    assert_eq!(unit(&fifth, "n1").wait, 0);
    assert!(effects(&fifth, "s1").paralyzed);

    let turned = play(&fifth, [face("n1", E)]);
    assert_eq!(unit(&turned, "n1").focus, None);
    assert!(!effects(&turned, "s1").paralyzed);

    let moved = play(&fifth, [mv("n1", 5, 3)]);
    assert_eq!(unit(&moved, "n1").focus, None);
    assert!(!effects(&moved, "s1").paralyzed);
}

/// 7.4: focus ends when its targets are gone (5.26)
#[test]
fn r7_4_focus_ends_when_its_targets_are_gone() {
    let state = arena(
        [p(FrostGolem, 5, 4), north_spare(), p(Knight, 6, 6)],
        [p(Knight, 5, 6).with(json!({ "hp": 1 })), south_spare()],
    );
    let after = play(&state, [attack("n1", 5, 6), PASS, attack("n3", 5, 6)]);
    assert!(!has(&after, "s1"));
    assert_eq!(unit(&after, "n1").focus, None);
    assert!(!effects(&after, "n1").focusing);
}

/// 7.5: being poisoned ends a caster's focus
#[test]
fn r7_5_being_poisoned_ends_a_casters_focus() {
    let state = spellbound(vec![p(PoisonWisp, 5, 8)], vec![]);
    let poisoned = play(&state, [mv("s3", 5, 2), attack("s3", 5, 2)]);
    assert_matches(
        &effects(&poisoned, "n1"),
        json!({ "poisoned": true, "focusing": false }),
    );
    assert!(!effects(&poisoned, "s1").paralyzed);
}

/// 7.6: when focus ends, its effect leaves every unit it was holding
#[test]
fn r7_6_when_focus_ends_its_effect_leaves_every_unit_it_was_holding() {
    let state = spellbound(vec![p(Knight, 4, 5), p(Pyromancer, 8, 4)], vec![]);
    assert_eq!(holds(&state, "n1"), ["s1", "s3"]);

    let burned = play(&state, [attack("s4", 5, 4)]);
    assert!(!effects(&burned, "s1").paralyzed);
    assert!(!effects(&burned, "s3").paralyzed);
}

/// 7.6: a unit held by two casters stays affected until the second lets go
#[test]
fn r7_6_a_unit_held_by_two_casters_stays_affected_until_the_second_lets_go() {
    let state = spellbound(vec![p(Pyromancer, 8, 4)], vec![p(FrostGolem, 8, 6)]);
    let twice = play(&state, [PASS, attack("n3", 5, 6)]);
    let once = play(&twice, [attack("s3", 5, 4)]);
    assert!(!effects(&once, "n1").focusing);
    assert!(effects(&once, "s1").paralyzed);

    let ready = patched(&play(&once, [PASS]), json!({ "n3": { "wait": 0 } }));
    assert!(!effects(&play(&ready, [face("n3", N)]), "s1").paralyzed);
}

/// 7.7: a paralyzed unit's wait still counts down
#[test]
fn r7_7_a_paralyzed_units_wait_still_counts_down() {
    let state = arena(
        [p(Enchantress, 5, 4), north_spare()],
        [p(Knight, 5, 6).with(json!({ "wait": 2 })), south_spare()],
    );
    let third = play(&state, [attack("n1", 5, 4), PASS]);
    assert!(effects(&third, "s1").paralyzed);
    assert_eq!(unit(&third, "s1").wait, 1);
}

/// 7.8: a unit under a Barrier is untouched by an unblockable attack
#[test]
fn r7_8_a_unit_under_a_barrier_is_untouched_by_an_unblockable_attack() {
    let state = shielded(vec![p(Pyromancer, 5, 7)], vec![], json!({}));
    assert!(effects(&state, "n2").barriered);
    assert_eq!(hit_chance(&state, "s1", "n2"), 0);
    assert_eq!(unit(&play(&state, [attack("s1", 5, 4)]), "n2").hp, 50);
}

/// 7.8: a unit under a Barrier is untouched by a blockable attack
#[test]
fn r7_8_a_unit_under_a_barrier_is_untouched_by_a_blockable_attack() {
    let state = shielded(vec![p(Knight, 5, 3)], vec![], json!({}));
    assert_eq!(hit_chance(&state, "s1", "n2"), 0);
    assert_eq!(unit(&play(&state, [attack("s1", 5, 4)]), "n2").hp, 50);
}

/// 7.8: a unit under a Barrier is untouched by healing
#[test]
fn r7_8_a_unit_under_a_barrier_is_untouched_by_healing() {
    let state = shielded(
        vec![],
        vec![p(Cleric, 2, 2).with(json!({ "hp": 10 }))],
        json!({ "hp": 30 }),
    );
    let healed = play(&state, [PASS, attack("n3", 2, 2)]);
    assert_eq!(unit(&healed, "n2").hp, 30);
    assert_eq!(unit(&healed, "n3").hp, 22);
}

/// 7.9: changing direction keeps a Barrier
#[test]
fn r7_9_changing_direction_keeps_a_barrier() {
    let turned = play(&shielded(vec![], vec![], json!({})), [PASS, face("n2", E)]);
    assert!(effects(&turned, "n2").barriered);
}

/// 7.9: a unit that moves loses its Barrier
#[test]
fn r7_9_a_unit_that_moves_loses_its_barrier() {
    let moved = play(&shielded(vec![], vec![], json!({})), [PASS, mv("n2", 5, 5)]);
    assert!(!effects(&moved, "n2").barriered);
}

/// 7.9: a unit that attacks loses its Barrier
#[test]
fn r7_9_a_unit_that_attacks_loses_its_barrier() {
    let attacked = play(
        &shielded(vec![], vec![], json!({})),
        [PASS, attack("n2", 5, 5)],
    );
    assert!(!effects(&attacked, "n2").barriered);
}

/// 7.9: the Barrier Ward keeps its own Barrier until its focus ends
#[test]
fn r7_9_the_barrier_ward_keeps_its_own_barrier_until_its_focus_ends() {
    let state = arena(
        [p(BarrierWard, 5, 2), north_spare()],
        [p(Pyromancer, 5, 5), p(FrostGolem, 5, 6), south_spare()],
    );
    let walled = play(&state, [attack("n1", 5, 2)]);
    assert_matches(
        &effects(&walled, "n1"),
        json!({ "barriered": true, "focusing": true }),
    );

    let burned = play(&walled, [attack("s1", 5, 2)]);
    assert_eq!(unit(&burned, "n1").hp, 32);
    assert_matches(
        &effects(&burned, "n1"),
        json!({ "barriered": true, "focusing": true }),
    );

    let frozen = play(&walled, [attack("s2", 5, 2)]);
    assert_matches(
        &effects(&frozen, "n1"),
        json!({ "paralyzed": true, "barriered": false, "focusing": false }),
    );
}

/// 7.10: a poisoned unit cannot attack
#[test]
fn r7_10_a_poisoned_unit_cannot_attack() {
    let state = sickened(json!({}));
    assert!(effects(&state, "n1").poisoned);
    expect_refused(try_apply(&state, &attack("n1", 4, 3)), "7.10");
}

/// 7.10: a poisoned unit can move and can block
#[test]
fn r7_10_a_poisoned_unit_can_move_and_can_block() {
    let state = sickened(json!({}));
    assert_eq!(hit_chance(&state, "s2", "n1"), 20);
    assert_unit(
        &play(&state, [mv("n1", 6, 3)]),
        "n1",
        json!({ "x": 6, "y": 3 }),
    );
}

/// 7.11: poison does 4 damage when it lands and 4 more at the end of that turn
#[test]
fn r7_11_poison_does_4_damage_when_it_lands_and_4_more_at_the_end_of_that_turn() {
    assert_eq!(unit(&sickened(json!({})), "n1").hp, 42);
}

/// 7.11: poison does 4 damage at the end of every turn, either player's
#[test]
fn r7_11_poison_does_4_damage_at_the_end_of_every_turn_either_players() {
    let second = sickened(json!({}));
    let third = play(&second, [PASS]);
    assert_eq!(third.to_move, South);
    assert_eq!(unit(&third, "n1").hp, unit(&second, "n1").hp - 4);

    let fourth = play(&third, [PASS]);
    assert_eq!(fourth.to_move, North);
    assert_eq!(unit(&fourth, "n1").hp, unit(&second, "n1").hp - 8);
}

/// 7.11: poison cannot take a unit with %i Hit Points below 1
#[test]
fn r7_11_poison_cannot_take_a_unit_with_few_hit_points_below_1() {
    for hp in [3, 4, 5] {
        let second = sickened(json!({ "hp": hp }));
        assert_eq!(unit(&second, "n1").hp, 1, "{hp} Hit Points");
        assert_eq!(
            unit(&play(&second, passes_of(2)), "n1").hp,
            1,
            "{hp} Hit Points"
        );
    }
}

/// 7.12: a poisoned unit that moves leaves the poison but cannot attack that turn
#[test]
fn r7_12_a_poisoned_unit_that_moves_leaves_the_poison_but_cannot_attack_that_turn() {
    let second = sickened(json!({}));
    let moved = play(&second, [mv("n1", 6, 3)]);
    assert!(!effects(&moved, "n1").poisoned);
    assert!(!holds(&moved, "s1").contains(&"n1".to_string()));
    expect_refused_any(try_apply(&moved, &attack("n1", 7, 3)));

    let fourth = play(&moved, passes_of(2));
    assert_eq!(unit(&fourth, "n1").hp, unit(&second, "n1").hp);
}

/// 7.13: a Power bonus raises a caster's Power and lowers the Dragon's
// Dragonspeak with two casters: the Pyromancer's 15 becomes 27 and the Dragon's 28 becomes 4.
// Less the knight's quarter, 20.25 and 3, so 20 and 3.
#[test]
fn r7_13_a_power_bonus_raises_a_casters_power_and_lowers_the_dragons() {
    let state = arena(
        [
            p(Pyromancer, 5, 3),
            p(DragonspeakerMage, 4, 0),
            p(DragonTyrant, 6, 0),
        ],
        [p(Knight, 5, 5)],
    );
    assert_eq!(effects(&state, "n1").power_bonus, 12);
    assert_eq!(effects(&state, "n3").power_bonus, -24);
    assert_eq!(damage(&state, "n1", "s1"), 20);
    assert_eq!(damage(&state, "n3", "s1"), 3);
}

/// 7.13: an Armor bonus lowers the damage a unit takes
// 22 × (100 − 25) / 100 = 16.5, so 17. With the Golem's 30 more, 22 × 45 / 100 = 9.9, so 10.
#[test]
fn r7_13_an_armor_bonus_lowers_the_damage_a_unit_takes() {
    let golem = |fields: Value| {
        arena(
            [p(Knight, 5, 4)],
            [p(Knight, 5, 5), p(StoneGolem, 5, 7).with(fields)],
        )
    };
    let armor = json!({ "focus": { "kind": "armor", "targets": ["s1"] } });
    assert_eq!(damage(&golem(json!({})), "n1", "s1"), 17);
    assert_eq!(damage(&golem(armor), "n1", "s1"), 10);
}

/// 7.13: a Power bonus has no effect on a unit with no damaging or healing Power
#[test]
fn r7_13_a_power_bonus_has_no_effect_on_a_unit_with_no_damaging_or_healing_power() {
    let state = arena(
        [
            p(Enchantress, 5, 4),
            p(DragonspeakerMage, 4, 0),
            p(DragonTyrant, 6, 0),
        ],
        [p(Knight, 5, 6)],
    );
    assert_eq!(effects(&state, "n1").power_bonus, 0);
    let reached = forecast(&state, "n1", tile(5, 4));
    assert!(!reached.is_empty());
    assert!(reached.iter().all(|each| each.damage == 0), "{reached:?}");
}

/// 7.1: two Poison Wisps holding a unit do 4 each at the end of every turn
#[test]
fn r7_1_two_poison_wisps_holding_a_unit_do_4_each_at_the_end_of_every_turn() {
    let state = arena_first(
        [p(Knight, 5, 5), north_spare()],
        [p(PoisonWisp, 5, 3), p(PoisonWisp, 5, 7), south_spare()],
        South,
    );
    let once = play(&state, [attack("s1", 5, 3), PASS]);
    assert_eq!(unit(&once, "n1").hp, 38);
    // 4 when the second poison lands, then 8 at the end of the turn.
    let twice = play(&once, [attack("s2", 5, 7)]);
    assert_eq!(unit(&twice, "n1").hp, 26);
}
