//! Section 5, targeting and the kinds of attack: the Rust form of `engine/tests/attacks.test.ts`.

use serde_json::json;

use crate::helpers::*;

/// A north Scout n1 at (5,5) and south Clerics s1, s2, ... on the tiles given.
fn archery(clerics: &[(i32, i32)]) -> GameState {
    let south: Vec<Piece> = clerics
        .iter()
        .map(|&(x, y)| p(Cleric, x, y))
        .chain([south_spare()])
        .collect();
    arena([p(Scout, 5, 5), north_spare()], south)
}

fn facing_after_attack(attacker: Piece, x: i32, y: i32) -> Option<Direction> {
    let state = arena([attacker, north_spare()], [south_spare()]);
    unit(&play(&state, [attack("n1", x, y)]), "n1").facing
}

/// The chance that n1, north of it, hits a south knight that faces north.
fn chance_from_the_front(kind: UnitType, y: i32) -> i32 {
    let state = arena(
        [p(kind, 5, y), north_spare()],
        [p(Knight, 5, 5), south_spare()],
    );
    hit_chance(&state, "n1", "s1")
}

const BLOCKABLE: [(UnitType, i32); 7] = [
    (Knight, 4),
    (Assassin, 4),
    (MudGolem, 4),
    (Berserker, 4),
    (BeastRider, 4),
    (Scout, 1),
    (GolemAmbusher, 1),
];

const UNBLOCKABLE: [(UnitType, i32); 5] = [
    (Pyromancer, 3),
    (DragonspeakerMage, 3),
    (DarkMagicWitch, 3),
    (LightningWard, 3),
    (DragonTyrant, 3),
];

const FOCUS: [(UnitType, i32); 5] = [
    (Enchantress, 3),
    (FrostGolem, 3),
    (BarrierWard, 3),
    (StoneGolem, 4),
    (PoisonWisp, 3),
];

/// 5.1: an attack may be aimed at an empty tile
#[test]
fn r5_1_an_attack_may_be_aimed_at_an_empty_tile() {
    let state = arena([p(Knight, 5, 5)], [south_spare()]);
    let after = play(&state, [attack("n1", 6, 5)]);
    assert_eq!(after.acted, acted("n1", false, true));
    assert_eq!(unit(&after, "n1").hp, 50);
    assert_eq!(unit(&after, "s1").hp, 50);
}

/// 5.1: an attack cannot be aimed outside its reach
#[test]
fn r5_1_an_attack_cannot_be_aimed_outside_its_reach() {
    let state = arena([p(Knight, 5, 5)], [p(Knight, 5, 7), south_spare()]);
    expect_refused(try_apply(&state, &attack("n1", 5, 7)), "5.1");
    expect_refused(try_apply(&state, &attack("n1", 6, 6)), "5.1");
}

/// 5.2: an attack hurts the attacker's own team as well
#[test]
fn r5_2_an_attack_hurts_the_attackers_own_team_as_well() {
    let state = arena(
        [p(Pyromancer, 5, 2), p(Cleric, 5, 4)],
        [p(Cleric, 5, 6), south_spare()],
    );
    let after = play(&state, [attack("n1", 5, 5)]);
    assert_eq!(unit(&after, "n2").hp, 9);
    assert_eq!(unit(&after, "s1").hp, 9);
}

/// 5.2: an attack aimed at the attacker's own tile hurts the attacker
#[test]
fn r5_2_an_attack_aimed_at_the_attackers_own_tile_hurts_the_attacker() {
    let state = arena([p(Pyromancer, 5, 2), north_spare()], [south_spare()]);
    assert_eq!(unit(&play(&state, [attack("n1", 5, 2)]), "n1").hp, 15);
}

/// 5.2: the Cleric's heal reaches only its own team
#[test]
fn r5_2_the_clerics_heal_reaches_only_its_own_team() {
    let state = arena(
        [p(Cleric, 5, 2), p(Knight, 5, 3).with(json!({ "hp": 20 }))],
        [p(Knight, 5, 4).with(json!({ "hp": 20 })), south_spare()],
    );
    let after = play(&state, [attack("n1", 5, 2)]);
    assert_eq!(unit(&after, "n2").hp, 32);
    assert_eq!(unit(&after, "s1").hp, 20);
}

/// 5.3: after attacking a tile, the attacker faces it
#[test]
fn r5_3_after_attacking_a_tile_the_attacker_faces_it() {
    assert_eq!(facing_after_attack(p(Knight, 5, 5), 4, 5), Some(W));
    assert_eq!(facing_after_attack(p(Knight, 5, 5), 5, 4), Some(N));
    assert_eq!(facing_after_attack(p(Pyromancer, 5, 5), 7, 6), Some(E));
    assert_eq!(facing_after_attack(p(Pyromancer, 5, 5), 4, 3), Some(N));
}

/// 5.3: an attacker aiming along an exact diagonal keeps a facing that points that way
#[test]
fn r5_3_an_attacker_aiming_along_an_exact_diagonal_keeps_a_facing_that_points_that_way() {
    let facing = |facing: &str, x, y| {
        facing_after_attack(p(Pyromancer, 5, 5).with(json!({ "facing": facing })), x, y)
    };
    assert_eq!(facing("S", 6, 6), Some(S));
    assert_eq!(facing("E", 6, 6), Some(E));
    assert_eq!(facing("N", 4, 4), Some(N));
    assert_eq!(facing("W", 4, 4), Some(W));
}

/// 5.4: the Scout's arrow hits the first unit on its line, friend or enemy
#[test]
fn r5_4_the_scouts_arrow_hits_the_first_unit_on_its_line_friend_or_enemy() {
    let state = arena(
        [p(Scout, 5, 1), p(Cleric, 5, 3)],
        [p(Cleric, 5, 6), south_spare()],
    );
    let after = play(&state, [attack("n1", 5, 6)]);
    assert_eq!(unit(&after, "n2").hp, 6);
    assert_eq!(unit(&after, "s1").hp, 24);
}

/// 5.4: the Dragon Tyrant's fireball hits the first unit on its line, friend or enemy
#[test]
fn r5_4_the_dragon_tyrants_fireball_hits_the_first_unit_on_its_line_friend_or_enemy() {
    let state = arena(
        [p(DragonTyrant, 5, 2), p(MudGolem, 5, 3), north_spare()],
        [p(Cleric, 5, 4), south_spare()],
    );
    let after = play(&state, [attack("n1", 5, 3)]);
    assert_eq!(unit(&after, "n2").hp, 32);
    assert_eq!(unit(&after, "s1").hp, 24);
}

/// 5.4: no other attack needs a clear line
#[test]
fn r5_4_no_other_attack_needs_a_clear_line() {
    let state = arena(
        [p(GolemAmbusher, 5, 1), p(Cleric, 5, 3)],
        [p(Cleric, 5, 5), south_spare()],
    );
    let after = play(&state, [attack("n1", 5, 5)]);
    assert_eq!(unit(&after, "n2").hp, 24);
    assert_eq!(unit(&after, "s1").hp, 4);
}

/// 5.5: the Dragon Tyrant fires only along a row or column
#[test]
fn r5_5_the_dragon_tyrant_fires_only_along_a_row_or_column() {
    let state = arena(
        [p(DragonTyrant, 5, 5), north_spare()],
        [p(Cleric, 6, 6), south_spare()],
    );
    expect_refused(try_apply(&state, &attack("n1", 6, 6)), "5.1");
}

/// 5.5: the Scout may aim off its row and column
#[test]
fn r5_5_the_scout_may_aim_off_its_row_and_column() {
    let after = play(&archery(&[(8, 7)]), [attack("n1", 8, 7)]);
    assert_eq!(unit(&after, "s1").hp, 6);
}

/// 5.5: the arrow stops at the tile it is aimed at
#[test]
fn r5_5_the_arrow_stops_at_the_tile_it_is_aimed_at() {
    let after = play(&archery(&[(5, 8)]), [attack("n1", 5, 7)]);
    assert_eq!(unit(&after, "s1").hp, 24);
}

/// 5.5: the Scout cannot aim past distance 6
#[test]
fn r5_5_the_scout_cannot_aim_past_distance_6() {
    let state = archery(&[(9, 8)]);
    expect_refused(try_apply(&state, &attack("n1", 9, 8)), "5.1");
}

/// 5.6: a unit whose tile the line crosses takes the arrow
#[test]
fn r5_6_a_unit_whose_tile_the_line_crosses_takes_the_arrow() {
    let after = play(&archery(&[(6, 6), (7, 7)]), [attack("n1", 7, 7)]);
    assert_eq!(unit(&after, "s1").hp, 6);
    assert_eq!(unit(&after, "s2").hp, 24);
}

/// 5.6: a tile the line only touches at a corner is not crossed
#[test]
fn r5_6_a_tile_the_line_only_touches_at_a_corner_is_not_crossed() {
    let after = play(&archery(&[(6, 5), (5, 6), (7, 7)]), [attack("n1", 7, 7)]);
    assert_eq!(unit(&after, "s1").hp, 24);
    assert_eq!(unit(&after, "s2").hp, 24);
    assert_eq!(unit(&after, "s3").hp, 6);
}

/// 5.6: a line two columns over and one row down crosses the nearer tile first
// The line from (5,5) to (7,6) crosses (6,5), then (6,6), and never enters (5,6) or (7,5).
#[test]
fn r5_6_a_line_two_columns_over_and_one_row_down_crosses_the_nearer_tile_first() {
    let nearer = play(&archery(&[(6, 5), (6, 6), (7, 6)]), [attack("n1", 7, 6)]);
    assert_eq!(unit(&nearer, "s1").hp, 6);
    assert_eq!(unit(&nearer, "s2").hp, 24);
    assert_eq!(unit(&nearer, "s3").hp, 24);

    let farther = play(&archery(&[(6, 6), (7, 6)]), [attack("n1", 7, 6)]);
    assert_eq!(unit(&farther, "s1").hp, 6);
    assert_eq!(unit(&farther, "s2").hp, 24);

    let beside = play(&archery(&[(5, 6), (7, 5), (7, 6)]), [attack("n1", 7, 6)]);
    assert_eq!(unit(&beside, "s1").hp, 24);
    assert_eq!(unit(&beside, "s2").hp, 24);
    assert_eq!(unit(&beside, "s3").hp, 6);
}

/// 5.7: the attack of a %s can be blocked
#[test]
fn r5_7_the_attack_of_a_kind_can_be_blocked() {
    for (kind, y) in BLOCKABLE {
        assert_eq!(chance_from_the_front(kind, y), 20, "{}", type_name(kind));
    }
}

/// 5.8: the attack of a %s cannot be blocked
#[test]
fn r5_8_the_attack_of_a_kind_cannot_be_blocked() {
    for (kind, y) in UNBLOCKABLE {
        assert_eq!(chance_from_the_front(kind, y), 100, "{}", type_name(kind));
    }
}

/// 5.8: an unblockable attack draws no number
#[test]
fn r5_8_an_unblockable_attack_draws_no_number() {
    let state = arena(
        [p(Pyromancer, 5, 3), north_spare()],
        [p(Knight, 5, 5), south_spare()],
    );
    assert_eq!(unit(&play(&state, [attack("n1", 5, 5)]), "s1").hp, 39);
}

/// 5.9: the focus spell of a %s always takes effect
#[test]
fn r5_9_the_focus_spell_of_a_kind_always_takes_effect() {
    for (kind, y) in FOCUS {
        assert_eq!(chance_from_the_front(kind, y), 100, "{}", type_name(kind));
    }
}

/// 5.9: a focus spell passes through a Barrier
#[test]
fn r5_9_a_focus_spell_passes_through_a_barrier() {
    let state = arena(
        [p(BarrierWard, 5, 2), p(Knight, 5, 4), north_spare()],
        [p(FrostGolem, 5, 7), south_spare()],
    );
    let shielded = play(&state, [attack("n1", 5, 4)]);
    assert_eq!(hit_chance(&shielded, "s1", "n2"), 100);

    let frozen = play(&shielded, [attack("s1", 5, 4)]);
    assert_matches(
        &effects(&frozen, "n2"),
        json!({ "barriered": true, "paralyzed": true }),
    );
}

/// 5.10: every result is worked out from the board as it stood before the attack
// The Golem's armor ends when the fire hurts it, but the knight's damage is worked out with
// the armor still on: 15 × (100 − 55) / 100 = 6.75. The Golem takes 15 × (100 − 60) / 100.
#[test]
fn r5_10_every_result_is_worked_out_from_the_board_as_it_stood_before_the_attack() {
    let state = arena(
        [p(StoneGolem, 5, 4), p(Knight, 4, 4), north_spare()],
        [p(Pyromancer, 4, 6), south_spare()],
    );
    let armored = play(&state, [attack("n1", 5, 4)]);
    assert_eq!(effects(&armored, "n2").armor_bonus, 30);

    let burned = play(&armored, [attack("s1", 4, 4)]);
    assert_eq!(unit(&burned, "n2").hp, 43);
    assert_eq!(unit(&burned, "n1").hp, 54);
    assert!(!effects(&burned, "n1").focusing);
    assert_eq!(effects(&burned, "n2").armor_bonus, 0);
}

/// 9: a Pyromancer's area is the tile aimed at and its 4 neighbors
#[test]
fn r9_a_pyromancers_area_is_the_tile_aimed_at_and_its_4_neighbors() {
    let state = arena([p(Pyromancer, 5, 3), north_spare()], [south_spare()]);
    assert_eq!(
        attack_area(&state, "n1", tile(5, 5)),
        tiles(&[(5, 5), (5, 4), (6, 5), (5, 6), (4, 5)])
    );
}

/// 9: the Scout's arrow reaches only the first unit on its line
#[test]
fn r9_the_scouts_arrow_reaches_only_the_first_unit_on_its_line() {
    let state = archery(&[(5, 6), (5, 7)]);
    let reached = forecast(&state, "n1", tile(5, 7));
    let (hit, rest) = reached.split_first().expect("the arrow reaches a unit");
    assert_eq!(
        *hit,
        Reach {
            unit: "s1".into(),
            chance: hit_chance(&state, "n1", "s1"),
            damage: 18,
            heal: 0,
        }
    );
    assert!(rest.is_empty());
}

/// 9.3: the Cleric's heal is aimed at itself and forecasts what it restores to each unit
#[test]
fn r9_3_the_clerics_heal_is_aimed_at_itself_and_forecasts_what_it_restores_to_each_unit() {
    let state = arena(
        [p(Cleric, 5, 3), p(Knight, 8, 0).with(json!({ "hp": 44 }))],
        [south_spare()],
    );
    assert!(aims_at_self(&state, "n1"));
    assert!(!aims_at_self(&state, "n2"));
    let heals: Vec<(String, i32)> = forecast(&state, "n1", tile(5, 3))
        .into_iter()
        .map(|each| (each.unit, each.heal))
        .collect();
    assert_eq!(heals, [("n1".to_string(), 0), ("n2".to_string(), 6)]);
}

/// 9.13: a Summon forecasts no unit, since it touches none
#[test]
fn r9_13_a_summon_forecasts_no_unit_since_it_touches_none() {
    let state = arena(
        [p(Furgon, 5, 3), north_spare()],
        [p(Knight, 5, 4), south_spare()],
    );
    assert!(forecast(&state, "n1", tile(5, 4)).is_empty());
}

/// 9.14: a focus spell's forecast leaves out the Shrubs it reaches
#[test]
fn r9_14_a_focus_spells_forecast_leaves_out_the_shrubs_it_reaches() {
    let state = arena(
        [p(Enchantress, 5, 3), north_spare()],
        [
            p(Knight, 5, 4),
            p(Knight, 6, 3).with(json!({ "type": "shrub", "facing": null })),
            south_spare(),
        ],
    );
    let units: Vec<String> = forecast(&state, "n1", tile(5, 3))
        .into_iter()
        .map(|each| each.unit)
        .collect();
    assert_eq!(units, ["s1"]);
}
