//! Section 9, the units: the Rust form of `engine/tests/units.test.ts`.

use serde_json::json;
use spirecrown_engine::{AttackKind, UnitState, create_game};

use crate::helpers::*;

/// Type, Hit Points, Power, Armor, Blocking, Recovery, Movement, teleports, kind of attack.
#[allow(clippy::type_complexity)]
const STATS: [(UnitType, i32, i32, i32, i32, i32, i32, bool, AttackKind); 20] = [
    (Knight, 50, 22, 25, 80, 1, 3, false, AttackKind::Blockable),
    (Scout, 40, 18, 8, 60, 2, 4, false, AttackKind::Blockable),
    (Assassin, 35, 18, 12, 70, 1, 4, false, AttackKind::Blockable),
    (Cleric, 24, 12, 0, 0, 5, 3, false, AttackKind::Heal),
    (
        Pyromancer,
        30,
        15,
        0,
        33,
        3,
        3,
        false,
        AttackKind::Unblockable,
    ),
    (Enchantress, 35, 0, 0, 0, 3, 3, false, AttackKind::Focus),
    (
        DragonspeakerMage,
        30,
        15,
        0,
        33,
        3,
        3,
        false,
        AttackKind::Unblockable,
    ),
    (
        DarkMagicWitch,
        28,
        24,
        0,
        20,
        3,
        3,
        false,
        AttackKind::Unblockable,
    ),
    (
        LightningWard,
        56,
        30,
        18,
        100,
        4,
        0,
        false,
        AttackKind::Unblockable,
    ),
    (BarrierWard, 32, 0, 0, 100, 2, 0, false, AttackKind::Focus),
    (MudGolem, 60, 20, 0, 0, 2, 5, true, AttackKind::Blockable),
    (
        GolemAmbusher,
        60,
        20,
        0,
        0,
        3,
        2,
        false,
        AttackKind::Blockable,
    ),
    (FrostGolem, 60, 0, 0, 0, 2, 2, false, AttackKind::Focus),
    (StoneGolem, 60, 0, 30, 0, 4, 2, false, AttackKind::Focus),
    (
        DragonTyrant,
        68,
        28,
        16,
        40,
        3,
        4,
        true,
        AttackKind::Unblockable,
    ),
    (Berserker, 42, 22, 0, 25, 1, 3, false, AttackKind::Blockable),
    (
        BeastRider,
        38,
        19,
        15,
        45,
        1,
        4,
        false,
        AttackKind::Blockable,
    ),
    (PoisonWisp, 30, 4, 0, 0, 2, 6, true, AttackKind::Focus),
    (Furgon, 48, 0, 0, 50, 1, 3, false, AttackKind::Summon),
    (Shrub, 0, 0, 0, 0, 0, 0, false, AttackKind::None),
];

/// North's unit n1 alone at (5,5).
fn alone(kind: UnitType) -> GameState {
    arena([p(kind, 5, 5)], [south_spare()])
}

fn adjacent() -> Vec<Tile> {
    tiles(&[(5, 4), (6, 5), (5, 6), (4, 5)])
}

/// A north Furgon n1 at (5,4) that has grown Shrubs around (5,6); it is still north's turn.
fn grove(south: Vec<Piece>, north: Vec<Piece>) -> GameState {
    let mut north_team = vec![p(Furgon, 5, 4), north_spare()];
    north_team.extend(north);
    let mut south_team = south;
    south_team.push(south_spare());
    let state = arena(north_team, south_team);
    play(&state, [attack("n1", 5, 6)])
}

fn grove_tiles() -> Vec<Tile> {
    tiles(&[(5, 6), (5, 5), (4, 6), (6, 6), (5, 7)])
}

/// A lone north Assassin n1 at (5,5) with the Hit Points given.
fn desperate(hp: i32, south: Vec<Piece>, north: Vec<Piece>) -> GameState {
    let mut north_team = vec![p(Assassin, 5, 5).with(json!({ "hp": hp })), north_spare()];
    north_team.extend(north);
    let mut south_team = south;
    south_team.push(south_spare());
    arena_first(north_team, south_team, South)
}

/// The Power n1, n2, ... attack with, read as their damage to the armorless Cleric s1.
fn powers(state: &GameState, count: usize) -> Vec<i32> {
    (1..=count)
        .map(|number| damage(state, &format!("n{number}"), "s1"))
        .collect()
}

fn bonuses(state: &GameState, count: usize) -> Vec<i32> {
    (1..=count)
        .map(|number| effects(state, &format!("n{number}")).power_bonus)
        .collect()
}

/// North's units on every other tile of row 2, five to a row and the rest on row 4 (each with
/// its Hit Points set, if given), a south Cleric s1, and a south knight s2 at (4,1).
fn dragonspeak(north: &[(UnitType, Option<i32>)]) -> GameState {
    let team: Vec<Piece> = north
        .iter()
        .enumerate()
        .map(|(index, &(kind, hp))| {
            let piece = p(kind, 2 + 2 * (index % 5) as i32, 2 + 2 * (index / 5) as i32);
            match hp {
                Some(hp) => piece.with(json!({ "hp": hp })),
                None => piece,
            }
        })
        .collect();
    arena_first(team, [p(Cleric, 5, 8), p(Knight, 4, 1)], South)
}

/// A north Furgon n1 at (5,2) inside a ring of its own Shrubs. South's knight s1 has just
/// destroyed north's knight n2, and it is north's turn. South's s2 is a knight at (8,7) and
/// s3 a Lightning Ward at (2,8).
fn ringed() -> GameState {
    let state = arena(
        [p(Furgon, 5, 2), p(Knight, 2, 2).with(json!({ "hp": 1 }))],
        [p(Knight, 2, 1), p(Knight, 8, 7), p(LightningWard, 2, 8)],
    );
    play(&state, [attack("n1", 5, 2), PASS, attack("s1", 2, 2), PASS])
}

/// South's knight s1 destroys a north unit n2 while north's Furgon n1 still has a wait.
fn bereaved(victim: UnitType, killer: Piece) -> GameState {
    let state = arena_first(
        [
            p(Furgon, 5, 2).with(json!({ "wait": 3 })),
            p(victim, 2, 2).with(json!({ "hp": 1 })),
            p(Knight, 8, 0),
        ],
        [killer, south_spare()],
        South,
    );
    play(&state, [attack("s1", 2, 2)])
}

/// 9: the stats of a %s
#[test]
fn r9_the_stats_of_a_kind() {
    for (kind, hp, power, armor, blocking, recovery, movement, teleports, kind_of_attack) in STATS {
        let stats = kind.stats();
        let label = type_name(kind);
        assert_eq!(stats.hp, hp, "{label} hp");
        assert_eq!(stats.power, power, "{label} power");
        assert_eq!(stats.armor, armor, "{label} armor");
        assert_eq!(stats.blocking, blocking, "{label} blocking");
        assert_eq!(stats.recovery, recovery, "{label} recovery");
        assert_eq!(stats.movement, movement, "{label} movement");
        assert_eq!(stats.teleports, teleports, "{label} teleports");
        assert_eq!(stats.attack, kind_of_attack, "{label} attack");
    }
}

/// 9: every unit starts with its type's Hit Points
#[test]
fn r9_every_unit_starts_with_its_types_hit_points() {
    for &(kind, hp, ..) in &STATS[..19] {
        let north = formation(&[kind, Cleric]);
        let state = create_game(&north, &formation(&[Knight]), North).unwrap();
        assert_eq!(unit(&state, "n1").hp, hp, "{}", type_name(kind));
    }
}

/// 9: a %s attacks one adjacent tile
#[test]
fn r9_a_kind_attacks_one_adjacent_tile() {
    for kind in [Knight, MudGolem, Berserker] {
        expect_tiles(attackable_tiles(&alone(kind), "n1"), adjacent());
    }
}

/// 9: a %s has no choice of target
#[test]
fn r9_a_kind_has_no_choice_of_target() {
    for kind in [Assassin, Cleric, Enchantress, PoisonWisp] {
        assert_eq!(
            attackable_tiles(&alone(kind), "n1"),
            no_tiles(),
            "{}",
            type_name(kind)
        );
    }
}

/// 9: a %s aims at a tile within distance 3, its own included
#[test]
fn r9_a_kind_aims_at_a_tile_within_distance_3_its_own_included() {
    for kind in [Pyromancer, DragonspeakerMage] {
        expect_tiles(attackable_tiles(&alone(kind), "n1"), ring(5, 5, 0, 3));
    }
}

/// 9: a Golem Ambusher aims at a tile at distance 4 or 5
#[test]
fn r9_a_golem_ambusher_aims_at_a_tile_at_distance_4_or_5() {
    expect_tiles(
        attackable_tiles(&alone(GolemAmbusher), "n1"),
        ring(5, 5, 4, 5),
    );
}

/// 9: a Stone Golem aims at its own tile or an adjacent one
#[test]
fn r9_a_stone_golem_aims_at_its_own_tile_or_an_adjacent_one() {
    expect_tiles(attackable_tiles(&alone(StoneGolem), "n1"), ring(5, 5, 0, 1));
}

/// 9: a Furgon aims at a tile within distance 2, its own included
#[test]
fn r9_a_furgon_aims_at_a_tile_within_distance_2_its_own_included() {
    expect_tiles(attackable_tiles(&alone(Furgon), "n1"), ring(5, 5, 0, 2));
}

/// 9: a Scout aims at a tile within distance 6
#[test]
fn r9_a_scout_aims_at_a_tile_within_distance_6() {
    let reach = attackable_tiles(&alone(Scout), "n1");
    for near in tiles(&[(5, 4), (8, 8), (0, 4), (5, 10)]) {
        assert!(reach.contains(&near), "{near:?}");
    }
    for far in tiles(&[(9, 8), (0, 3), (1, 2)]) {
        assert!(!reach.contains(&far), "{far:?}");
    }
}

/// 9: a Lightning Ward aims at a tile within distance 3
#[test]
fn r9_a_lightning_ward_aims_at_a_tile_within_distance_3() {
    let state = arena([p(LightningWard, 5, 5), north_spare()], [south_spare()]);
    let reach = attackable_tiles(&state, "n1");
    for near in tiles(&[(5, 4), (5, 2), (7, 4), (4, 7)]) {
        assert!(reach.contains(&near), "{near:?}");
    }
    for far in tiles(&[(5, 1), (7, 3), (9, 5)]) {
        assert!(!reach.contains(&far), "{far:?}");
    }
}

/// 9: a %s aims along one of the 4 straight lines
#[test]
fn r9_a_kind_aims_along_one_of_the_4_straight_lines() {
    for kind in [DarkMagicWitch, DragonTyrant, BeastRider] {
        let reach = attackable_tiles(&alone(kind), "n1");
        let label = type_name(kind);
        for near in adjacent() {
            assert!(reach.contains(&near), "{label} {near:?}");
        }
        for off in tiles(&[(6, 6), (4, 4), (7, 6)]) {
            assert!(!reach.contains(&off), "{label} {off:?}");
        }
    }
}

/// 9: a Barrier Ward aims at a unit within distance 6, or at itself
#[test]
fn r9_a_barrier_ward_aims_at_a_unit_within_distance_6_or_at_itself() {
    let state = arena(
        [p(BarrierWard, 5, 2), p(Knight, 5, 8), p(Cleric, 5, 9)],
        [south_spare()],
    );
    let reach = attackable_tiles(&state, "n1");
    assert!(reach.contains(&tile(5, 2)));
    assert!(reach.contains(&tile(5, 8)));
    assert!(!reach.contains(&tile(5, 9)));

    assert!(effects(&play(&state, [attack("n1", 5, 8)]), "n2").barriered);
    expect_refused(try_apply(&state, &attack("n1", 5, 9)), "5.1");
}

/// 9: a Frost Golem aims at a unit within distance 4
#[test]
fn r9_a_frost_golem_aims_at_a_unit_within_distance_4() {
    let state = arena([p(FrostGolem, 5, 4)], [p(Knight, 5, 8), p(Knight, 5, 9)]);
    let reach = attackable_tiles(&state, "n1");
    assert!(reach.contains(&tile(5, 8)));
    assert!(!reach.contains(&tile(5, 9)));

    assert!(effects(&play(&state, [attack("n1", 5, 8)]), "s1").paralyzed);
    expect_refused(try_apply(&state, &attack("n1", 5, 9)), "5.1");
}

/// 9: the Knight's sword does 22 to a unit with no Armor
#[test]
fn r9_the_knights_sword_does_22_to_a_unit_with_no_armor() {
    let state = arena([p(Knight, 5, 4)], [p(Cleric, 5, 5), south_spare()]);
    assert_eq!(unit(&play(&state, [attack("n1", 5, 5)]), "s1").hp, 2);
}

/// 9: the Mud Golem's punch does 20 to a unit with no Armor
#[test]
fn r9_the_mud_golems_punch_does_20_to_a_unit_with_no_armor() {
    let state = arena(
        [p(MudGolem, 5, 4), north_spare()],
        [p(Cleric, 5, 5), south_spare()],
    );
    assert_eq!(unit(&play(&state, [attack("n1", 5, 5)]), "s1").hp, 4);
    expect_refused(try_apply(&state, &attack("n1", 5, 6)), "5.1");
}

/// 9: the Scout's arrow reaches a unit at distance 6
#[test]
fn r9_the_scouts_arrow_reaches_a_unit_at_distance_6() {
    let state = arena(
        [p(Scout, 5, 1), north_spare()],
        [p(Cleric, 5, 7), south_spare()],
    );
    assert_eq!(unit(&play(&state, [attack("n1", 5, 7)]), "s1").hp, 6);
}

/// 9.1: the arrow is blocked or not by the unit it hits, judged from the Scout's tile
#[test]
fn r9_1_the_arrow_is_blocked_or_not_by_the_unit_it_hits_judged_from_the_scouts_tile() {
    let state = arena(
        [p(Scout, 5, 1), north_spare()],
        [p(Knight, 5, 4), p(Cleric, 5, 6)],
    );
    let shoot = attack("n1", 5, 6);
    assert_unit(
        &play_rolls(&state, shoot.clone(), &[79.0]),
        "s1",
        json!({ "hp": 50, "blockModifier": -20 }),
    );

    let hit = play_rolls(&state, shoot, &[80.0]);
    assert_unit(&hit, "s1", json!({ "hp": 36, "blockModifier": 80 }));
    assert_eq!(unit(&hit, "s2").hp, 24);
}

/// 9: the Assassin strikes all 4 adjacent tiles at once, friend and enemy
// 18 to the Clerics and 18 × 75 / 100 = 13.5, so 14, to the knight.
#[test]
fn r9_the_assassin_strikes_all_4_adjacent_tiles_at_once_friend_and_enemy() {
    let state = arena(
        [p(Assassin, 5, 5), p(Cleric, 5, 4)],
        [
            p(Cleric, 5, 6),
            p(Knight, 4, 5).with(json!({ "facing": "W" })),
            p(Cleric, 6, 6),
        ],
    );
    let after = play(&state, [attack("n1", 5, 5)]);
    assert_eq!(unit(&after, "n2").hp, 6);
    assert_eq!(unit(&after, "s1").hp, 6);
    assert_eq!(unit(&after, "s2").hp, 36);
    assert_eq!(unit(&after, "s3").hp, 24);
}

/// 9.2: the Desperation Attack needs fewer than 5 Hit Points
#[test]
fn r9_2_the_desperation_attack_needs_fewer_than_5_hit_points() {
    let weak = desperate(4, vec![], vec![]);
    assert!(can_special(&play(&weak, [PASS]), "n1"));

    let hale = play(&desperate(5, vec![], vec![]), [PASS]);
    assert!(!can_special(&hale, "n1"));
    expect_refused(try_apply(&hale, &special("n1")), "9.2");
}

/// 9.2: the Desperation Attack needs the team to have exactly one Assassin
#[test]
fn r9_2_the_desperation_attack_needs_the_team_to_have_exactly_one_assassin() {
    let state = play(&desperate(4, vec![], vec![p(Assassin, 2, 2)]), [PASS]);
    assert!(!can_special(&state, "n1"));
    expect_refused(try_apply(&state, &special("n1")), "9.2");
}

/// 9.2: the Assassin is destroyed and every unit on the 4 adjacent tiles takes 99
#[test]
fn r9_2_the_assassin_is_destroyed_and_every_unit_on_the_4_adjacent_tiles_takes_99() {
    let south = vec![
        p(Knight, 5, 6),
        p(LightningWard, 4, 5),
        p(DragonTyrant, 6, 5),
        p(Cleric, 6, 6),
    ];
    let state = play(&desperate(4, south, vec![p(Cleric, 5, 4)]), [PASS]);
    let after = play(&state, [special("n1")]);
    for gone in ["n1", "n3", "s1", "s2", "s3"] {
        assert!(!has(&after, gone), "{gone}");
    }
    assert_eq!(unit(&after, "s4").hp, 24);
    assert_eq!(after.result, None);
}

/// 9.2: Armor does not reduce the Desperation Attack
// With +30 Armor the Golem has 60, which would cut 99 to 39.6 and let it live.
#[test]
fn r9_2_armor_does_not_reduce_the_desperation_attack() {
    let state = desperate(4, vec![p(StoneGolem, 5, 6)], vec![]);
    let armored = play(&state, [attack("s1", 5, 6)]);
    assert_eq!(effects(&armored, "s1").armor_bonus, 30);
    assert!(!has(&play(&armored, [special("n1")]), "s1"));
}

/// 9.2: a Barrier stops the Desperation Attack
#[test]
fn r9_2_a_barrier_stops_the_desperation_attack() {
    let south = vec![p(BarrierWard, 5, 8), p(Knight, 5, 6)];
    let shielded = play(&desperate(4, south, vec![]), [attack("s1", 5, 6)]);
    let after = play(&shielded, [special("n1")]);
    assert!(!has(&after, "n1"));
    assert_eq!(unit(&after, "s2").hp, 50);
}

/// 9.2: a unit with no special attack cannot make one
#[test]
fn r9_2_a_unit_with_no_special_attack_cannot_make_one() {
    let state = alone(Knight);
    assert!(!can_special(&state, "n1"));
    expect_refused_any(try_apply(&state, &special("n1")));
}

/// 9.3: the heal restores 12 to every hurt unit of the team, the Cleric included
#[test]
fn r9_3_the_heal_restores_12_to_every_hurt_unit_of_the_team_the_cleric_included() {
    let state = arena(
        [
            p(Cleric, 5, 2).with(json!({ "hp": 5 })),
            p(Knight, 5, 3).with(json!({ "hp": 20 })),
            p(Knight, 8, 0),
        ],
        [south_spare()],
    );
    let after = play(&state, [attack("n1", 5, 2)]);
    assert_eq!(unit(&after, "n1").hp, 17);
    assert_eq!(unit(&after, "n2").hp, 32);
    assert_eq!(unit(&after, "n3").hp, 50);
}

/// 9.3: the Cleric may heal when nobody is hurt
#[test]
fn r9_3_the_cleric_may_heal_when_nobody_is_hurt() {
    let state = arena([p(Cleric, 5, 2), north_spare()], [south_spare()]);
    let after = play(&state, [attack("n1", 5, 2)]);
    assert_eq!(after.acted, acted("n1", false, true));
    assert_eq!(unit(&after, "n1").hp, 24);
    assert_eq!(unit(&after, "n2").hp, 50);
}

/// 9: the fire of a %s burns the tile aimed at and its 4 neighbors
#[test]
fn r9_the_fire_of_a_kind_burns_the_tile_aimed_at_and_its_4_neighbors() {
    for kind in [Pyromancer, DragonspeakerMage] {
        let state = arena(
            [p(kind, 5, 2), p(Cleric, 5, 4)],
            [
                p(Cleric, 5, 5),
                p(Cleric, 5, 6),
                p(Knight, 4, 5),
                p(Cleric, 6, 6),
            ],
        );
        let label = type_name(kind);
        let after = play(&state, [attack("n1", 5, 5)]);
        assert_eq!(unit(&after, "n2").hp, 9, "{label}");
        assert_eq!(unit(&after, "s1").hp, 9, "{label}");
        assert_eq!(unit(&after, "s2").hp, 9, "{label}");
        assert_eq!(unit(&after, "s3").hp, 39, "{label}");
        assert_eq!(unit(&after, "s4").hp, 24, "{label}");
        expect_refused(try_apply(&state, &attack("n1", 5, 6)), "5.1");
    }
}

/// 9: the Enchantress paralyzes every other unit within distance 2, friend and enemy
#[test]
fn r9_the_enchantress_paralyzes_every_other_unit_within_distance_2_friend_and_enemy() {
    let state = arena(
        [p(Enchantress, 5, 4), p(Cleric, 5, 3)],
        [p(Knight, 5, 6), p(Cleric, 6, 5), p(Knight, 5, 7)],
    );
    let after = play(&state, [attack("n1", 5, 4)]);
    assert_eq!(holds(&after, "n1"), ["n2", "s1", "s2"]);
    for held in ["n2", "s1", "s2"] {
        assert!(effects(&after, held).paralyzed, "{held}");
    }
    for free in ["n1", "s3"] {
        assert!(!effects(&after, free).paralyzed, "{free}");
    }
    assert_eq!(after.result, None);
}

/// 9.5: dark energy hits all 4 tiles of its line, and no unit shields another
// 24 to the units with no Armor and 24 × 75 / 100 = 18 to the knight.
#[test]
fn r9_5_dark_energy_hits_all_4_tiles_of_its_line_and_no_unit_shields_another() {
    let state = arena(
        [p(DarkMagicWitch, 5, 1), p(Pyromancer, 5, 2), north_spare()],
        [
            p(Knight, 5, 3),
            p(Enchantress, 5, 4),
            p(Cleric, 5, 5),
            p(Cleric, 5, 6),
            p(Cleric, 6, 2),
        ],
    );
    let after = play(&state, [attack("n1", 5, 2)]);
    assert_eq!(unit(&after, "n2").hp, 6);
    assert_eq!(unit(&after, "s1").hp, 32);
    assert_eq!(unit(&after, "s2").hp, 11);
    assert!(!has(&after, "s3"));
    assert_eq!(unit(&after, "s4").hp, 24);
    assert_eq!(unit(&after, "s5").hp, 24);
}

/// 9.6: the Lightning Ward strikes one tile within distance 3, and its turn ends
// 30 × 75 / 100 = 22.5, so 23.
#[test]
fn r9_6_the_lightning_ward_strikes_one_tile_within_distance_3_and_its_turn_ends() {
    let state = arena(
        [p(LightningWard, 5, 2), north_spare()],
        [p(Knight, 5, 5), south_spare()],
    );
    let after = play(&state, [attack("n1", 5, 5)]);
    assert_eq!(unit(&after, "s1").hp, 27);
    assert_eq!(after.to_move, South);
    expect_refused(try_apply(&state, &attack("n1", 5, 6)), "5.1");
}

/// 9.7: a Barrier Ward holding a Barrier can be hit, which ends the Barrier
#[test]
fn r9_7_a_barrier_ward_holding_a_barrier_can_be_hit_which_ends_the_barrier() {
    let state = arena_first(
        [p(Knight, 5, 4), north_spare()],
        [p(BarrierWard, 5, 5), p(Knight, 5, 7)],
        South,
    );
    let shielded = play(&state, [attack("s1", 5, 7)]);
    assert!(effects(&shielded, "s2").barriered);

    let struck = play(&shielded, [attack("n1", 5, 5)]);
    assert_unit(&struck, "s1", json!({ "hp": 10, "focus": null }));
    assert!(!effects(&struck, "s2").barriered);
}

/// 9: the Golem Ambusher's boulder lands at distance 4 or 5, over any unit between
#[test]
fn r9_the_golem_ambushers_boulder_lands_at_distance_4_or_5_over_any_unit_between() {
    let state = arena(
        [p(GolemAmbusher, 5, 1), north_spare()],
        [
            p(Cleric, 5, 4),
            p(Cleric, 5, 5),
            p(Cleric, 5, 6),
            p(Cleric, 5, 7),
        ],
    );
    let near = play(&state, [attack("n1", 5, 5)]);
    assert_eq!(unit(&near, "s1").hp, 24);
    assert_eq!(unit(&near, "s2").hp, 4);
    assert_eq!(unit(&near, "s3").hp, 24);

    let far = play(&state, [attack("n1", 5, 6)]);
    assert_eq!(unit(&far, "s2").hp, 24);
    assert_eq!(unit(&far, "s3").hp, 4);
    assert_eq!(unit(&far, "s4").hp, 24);

    expect_refused(try_apply(&state, &attack("n1", 5, 4)), "5.1");
    expect_refused(try_apply(&state, &attack("n1", 5, 7)), "5.1");
}

/// 9.8: the quake needs the team to have exactly one Mud Golem
#[test]
fn r9_8_the_quake_needs_the_team_to_have_exactly_one_mud_golem() {
    let one = arena([p(MudGolem, 5, 5), north_spare()], [p(MudGolem, 5, 9)]);
    assert!(can_special(&one, "n1"));

    let two = arena(
        [p(MudGolem, 5, 5), p(MudGolem, 8, 0), p(Knight, 2, 0)],
        [south_spare()],
    );
    assert!(!can_special(&two, "n1"));
    expect_refused(try_apply(&two, &special("n1")), "9.8");
}

/// 9.8: the quake hits every unit within distance 3 with Power 15, 10, or 5 (9.12)
// A knight takes 15, 10, and 5 less a quarter: 11.25, 7.5, and 3.75, so 11, 8, and 4.
#[test]
fn r9_8_the_quake_hits_every_unit_within_distance_3_with_power_15_10_or_5() {
    let state = arena(
        [p(MudGolem, 5, 5), p(Cleric, 5, 4)],
        [
            p(Cleric, 5, 7),
            p(Cleric, 5, 8),
            p(Cleric, 5, 9),
            p(Knight, 4, 5),
            p(Knight, 3, 5),
            p(Knight, 2, 5),
            p(PoisonWisp, 6, 5),
            p(Cleric, 6, 6),
        ],
    );
    let after = play(&state, [special("n1")]);
    assert_eq!(unit(&after, "n1").hp, 60);
    assert_eq!(unit(&after, "n2").hp, 9);
    assert_eq!(unit(&after, "s1").hp, 14);
    assert_eq!(unit(&after, "s2").hp, 19);
    assert_eq!(unit(&after, "s3").hp, 24);
    assert_unit(&after, "s4", json!({ "hp": 39, "blockModifier": 0 }));
    assert_eq!(unit(&after, "s5").hp, 42);
    assert_eq!(unit(&after, "s6").hp, 46);
    assert_eq!(unit(&after, "s7").hp, 30);
    assert_eq!(unit(&after, "s8").hp, 14);
}

/// 9.12: a Poison Wisp is immune to the Mud Golem's quake
// The knight beside it takes 15 less a quarter, 11.25, so 11.
#[test]
fn r9_12_a_poison_wisp_is_immune_to_the_mud_golems_quake() {
    let state = arena(
        [p(MudGolem, 5, 5), north_spare()],
        [p(PoisonWisp, 5, 6), p(Knight, 4, 5)],
    );
    let after = play(&state, [special("n1")]);
    assert_eq!(unit(&after, "s1").hp, 30);
    assert_eq!(unit(&after, "s2").hp, 39);
}

/// 9.9: the Stone Golem's units keep +30 Armor while it focuses, even after moving away
#[test]
fn r9_9_the_stone_golems_units_keep_30_armor_while_it_focuses_even_after_moving_away() {
    let state = arena([p(StoneGolem, 5, 4), p(Knight, 4, 4)], [south_spare()]);
    let armored = play(&state, [attack("n1", 5, 4)]);
    assert_matches(
        &effects(&armored, "n1"),
        json!({ "armorBonus": 30, "focusing": true }),
    );
    assert_eq!(effects(&armored, "n2").armor_bonus, 30);

    let away = play(&armored, [PASS, mv("n2", 4, 1)]);
    assert_eq!(effects(&away, "n2").armor_bonus, 30);
    assert!(effects(&away, "n1").focusing);
}

/// 9.10: with one caster the Dragon has 16 Power and the caster 27
#[test]
fn r9_10_with_one_caster_the_dragon_has_16_power_and_the_caster_27() {
    let state = dragonspeak(&[(DragonspeakerMage, None), (DragonTyrant, None)]);
    assert_eq!(powers(&state, 2), [27, 16]);
    assert_eq!(bonuses(&state, 2), [12, -12]);
}

/// 9.10: with two casters the Dragon has 4 Power and the casters 27 each
#[test]
fn r9_10_with_two_casters_the_dragon_has_4_power_and_the_casters_27_each() {
    let mixed = dragonspeak(&[
        (DragonspeakerMage, None),
        (Pyromancer, None),
        (DragonTyrant, None),
    ]);
    assert_eq!(powers(&mixed, 3), [27, 27, 4]);
    assert_eq!(bonuses(&mixed, 3), [12, 12, -24]);

    let mages = dragonspeak(&[
        (DragonspeakerMage, None),
        (DragonspeakerMage, None),
        (DragonTyrant, None),
    ]);
    assert_eq!(powers(&mages, 3), [27, 27, 4]);
}

/// 9.10: with three casters the Dragon has no Power and the casters 24 each
#[test]
fn r9_10_with_three_casters_the_dragon_has_no_power_and_the_casters_24_each() {
    let state = dragonspeak(&[
        (DragonspeakerMage, None),
        (Pyromancer, None),
        (Pyromancer, None),
        (DragonTyrant, None),
    ]);
    assert_eq!(powers(&state, 4), [24, 24, 24, 0]);
    assert_eq!(bonuses(&state, 4), [9, 9, 9, -28]);
}

/// 9.10: with four casters the 28 is shared as 7 each
#[test]
fn r9_10_with_four_casters_the_28_is_shared_as_7_each() {
    let state = dragonspeak(&[
        (DragonspeakerMage, None),
        (Pyromancer, None),
        (Pyromancer, None),
        (Pyromancer, None),
        (DragonTyrant, None),
    ]);
    assert_eq!(powers(&state, 5), [22, 22, 22, 22, 0]);
}

/// 9.10: with five, six, seven, and eight casters each has 21, 20, 19, and 19 Power
// The 28 shared five to eight ways is 5.6, 4.67, 4, and 3.5, so 6, 5, 4, and 4 (P, Mnrogar's
// chart): eight casters is the half, and it rounds up.
#[test]
fn r9_10_with_five_to_eight_casters_each_has_21_20_19_and_19() {
    for (pyromancers, each) in [(4, 21), (5, 20), (6, 19), (7, 19)] {
        let mut team = vec![(DragonspeakerMage, None)];
        team.extend(vec![(Pyromancer, None); pyromancers]);
        team.push((DragonTyrant, None));
        let mut expected = vec![each; pyromancers + 1];
        expected.push(0);
        assert_eq!(
            powers(&dragonspeak(&team), pyromancers + 2),
            expected,
            "{} casters (P, Mnrogar's chart)",
            pyromancers + 1
        );
    }
}

/// 9.10: Dragonspeak needs a Dragonspeaker Mage and a Dragon Tyrant on the same team
#[test]
fn r9_10_dragonspeak_needs_a_dragonspeaker_mage_and_a_dragon_tyrant_on_the_same_team() {
    assert_eq!(
        powers(&dragonspeak(&[(Pyromancer, None), (DragonTyrant, None)]), 2),
        [15, 28]
    );
    assert_eq!(
        powers(
            &dragonspeak(&[(DragonspeakerMage, None), (Pyromancer, None)]),
            2
        ),
        [15, 15]
    );

    let apart = arena(
        [p(DragonspeakerMage, 5, 2)],
        [p(Cleric, 5, 8), p(DragonTyrant, 2, 8)],
    );
    assert_eq!(damage(&apart, "n1", "s1"), 15);
    assert_eq!(damage(&apart, "s2", "s1"), 28);
    assert_eq!(effects(&apart, "n1").power_bonus, 0);
}

/// 9.10: the bonus is worked out again when a caster is destroyed
#[test]
fn r9_10_the_bonus_is_worked_out_again_when_a_caster_is_destroyed() {
    let state = dragonspeak(&[
        (DragonspeakerMage, None),
        (Pyromancer, Some(1)),
        (Pyromancer, None),
        (DragonTyrant, None),
    ]);
    let after = play(&state, [attack("s2", 4, 2)]);
    assert!(!has(&after, "n2"));
    assert_eq!(damage(&after, "n1", "s1"), 27);
    assert_eq!(damage(&after, "n3", "s1"), 27);
    assert_eq!(damage(&after, "n4", "s1"), 4);
}

/// 9.10: the bonus ends when the last Dragonspeaker Mage or the Dragon is destroyed
#[test]
fn r9_10_the_bonus_ends_when_the_last_dragonspeaker_mage_or_the_dragon_is_destroyed() {
    let no_dragon = play(
        &dragonspeak(&[(DragonspeakerMage, None), (DragonTyrant, Some(1))]),
        [attack("s2", 4, 2)],
    );
    assert_eq!(damage(&no_dragon, "n1", "s1"), 15);

    let no_mage = play(
        &dragonspeak(&[
            (Pyromancer, None),
            (DragonspeakerMage, Some(1)),
            (DragonTyrant, None),
        ]),
        [attack("s2", 4, 2)],
    );
    assert_eq!(damage(&no_mage, "n1", "s1"), 15);
    assert_eq!(damage(&no_mage, "n3", "s1"), 28);
}

/// 9.10: the bonus Power is what the attacks do
#[test]
fn r9_10_the_bonus_power_is_what_the_attacks_do() {
    let state = arena(
        [
            p(DragonspeakerMage, 5, 2),
            p(DragonTyrant, 8, 2),
            north_spare(),
        ],
        [p(MudGolem, 5, 5), p(Cleric, 8, 4), south_spare()],
    );
    assert_eq!(unit(&play(&state, [attack("n1", 5, 5)]), "s1").hp, 33);
    assert_eq!(unit(&play(&state, [attack("n2", 8, 3)]), "s2").hp, 8);
}

/// 9: the Dragon Tyrant's fireball reaches up to 3 tiles along its line
// 28 × 75 / 100 = 21.
#[test]
fn r9_the_dragon_tyrants_fireball_reaches_up_to_3_tiles_along_its_line() {
    let close = arena(
        [p(DragonTyrant, 5, 2), north_spare()],
        [p(Knight, 5, 5), p(Cleric, 5, 6)],
    );
    let burned = play(&close, [attack("n1", 5, 3)]);
    assert_eq!(unit(&burned, "s1").hp, 29);
    assert_eq!(unit(&burned, "s2").hp, 24);

    let distant = arena(
        [p(DragonTyrant, 5, 2), north_spare()],
        [p(Cleric, 5, 6), south_spare()],
    );
    assert_eq!(unit(&play(&distant, [attack("n1", 5, 3)]), "s1").hp, 24);
}

/// 9.11: the Berserker's claws do their damage and add 1 turn to the target's wait
#[test]
fn r9_11_the_berserkers_claws_do_their_damage_and_add_1_turn_to_the_targets_wait() {
    let state = arena([p(Berserker, 5, 4)], [p(Cleric, 5, 5), south_spare()]);
    assert_unit(
        &play(&state, [attack("n1", 5, 5)]),
        "s1",
        json!({ "hp": 2, "wait": 1 }),
    );
}

/// 9.4: the polearm reaches the second unit even when the first blocks
// 19 to the Cleric and 19 × 75 / 100 = 14.25, so 14, to the knight.
#[test]
fn r9_4_the_polearm_reaches_the_second_unit_even_when_the_first_blocks() {
    let state = arena(
        [p(BeastRider, 5, 3), north_spare()],
        [
            p(Knight, 5, 4),
            p(Knight, 5, 5).with(json!({ "facing": "S" })),
            p(Cleric, 5, 6),
        ],
    );
    let after = play_rolls(&state, attack("n1", 5, 4), &[0.0]);
    assert_eq!(unit(&after, "s1").hp, 50);
    assert_eq!(unit(&after, "s2").hp, 36);
    assert_eq!(unit(&after, "s3").hp, 24);
}

/// 9: the polearm hits both of the next 2 tiles of its line
#[test]
fn r9_the_polearm_hits_both_of_the_next_2_tiles_of_its_line() {
    let state = arena(
        [p(BeastRider, 5, 3)],
        [p(Cleric, 5, 4), p(Cleric, 5, 5), p(Cleric, 5, 6)],
    );
    let after = play(&state, [attack("n1", 5, 4)]);
    assert_eq!(unit(&after, "s1").hp, 5);
    assert_eq!(unit(&after, "s2").hp, 5);
    assert_eq!(unit(&after, "s3").hp, 24);
}

/// 9: the Poison Wisp poisons all 4 straight lines at once, 2 tiles each
#[test]
fn r9_the_poison_wisp_poisons_all_4_straight_lines_at_once_2_tiles_each() {
    let state = arena(
        [p(PoisonWisp, 5, 5), p(Knight, 4, 5)],
        [
            p(Knight, 5, 6),
            p(Knight, 5, 7),
            p(Cleric, 7, 5),
            p(Knight, 5, 8),
            p(Cleric, 6, 6),
        ],
    );
    let after = play(&state, [attack("n1", 5, 5)]);
    assert_eq!(holds(&after, "n1"), ["n2", "s1", "s2", "s3"]);
    for sick in ["n2", "s1", "s2", "s3"] {
        assert!(effects(&after, sick).poisoned, "{sick}");
    }
    for well in ["n1", "s4", "s5"] {
        assert!(!effects(&after, well).poisoned, "{well}");
    }
}

/// 9.13: a Shrub grows on every empty tile of the area
#[test]
fn r9_13_a_shrub_grows_on_every_empty_tile_of_the_area() {
    let state = grove(vec![p(Knight, 5, 7)], vec![]);
    let grown: Vec<&UnitState> = state
        .units
        .iter()
        .filter(|each| each.kind == Shrub)
        .collect();
    expect_tiles(
        shrub_tiles(&state),
        tiles(&[(5, 6), (5, 5), (4, 6), (6, 6)]),
    );
    let mut ids: Vec<String> = grown.iter().map(|each| name(each.id)).collect();
    ids.sort();
    assert_eq!(ids, ["n3", "n4", "n5", "n6"]);
    for shrub in grown {
        assert_matches(shrub, json!({ "side": "north", "hp": 0, "facing": null }));
    }
    assert_unit(&state, "s1", json!({ "x": 5, "y": 7, "hp": 50 }));
}

/// 9.13: summoning needs no focus
#[test]
fn r9_13_summoning_needs_no_focus() {
    let state = grove(vec![], vec![]);
    expect_tiles(shrub_tiles(&state), grove_tiles());
    assert_eq!(unit(&state, "n1").focus, None);
    assert!(!effects(&state, "n1").focusing);
    assert_eq!(state.to_move, North);
}

/// 9.13: the area must have at least one empty tile
#[test]
fn r9_13_the_area_must_have_at_least_one_empty_tile() {
    let state = arena(
        [p(Furgon, 2, 0), p(Cleric, 3, 0), p(Cleric, 2, 1)],
        [south_spare()],
    );
    expect_refused_any(try_apply(&state, &attack("n1", 2, 0)));
}

/// 9.13: the Furgon cannot summon past distance 2
#[test]
fn r9_13_the_furgon_cannot_summon_past_distance_2() {
    let state = arena([p(Furgon, 5, 4), north_spare()], [south_spare()]);
    expect_refused(try_apply(&state, &attack("n1", 5, 7)), "5.1");
}

/// 9.14: a Shrub cannot act
#[test]
fn r9_14_a_shrub_cannot_act() {
    let state = play(&grove(vec![], vec![]), [PASS, PASS]);
    let shrub = state
        .units
        .iter()
        .find(|each| each.kind == Shrub)
        .expect("a Shrub has grown");
    let shrub_id = name(shrub.id);
    assert_eq!(state.to_move, North);
    assert_eq!(movable_tiles(&state, &shrub_id), no_tiles());
    expect_refused_any(try_apply(&state, &mv(&shrub_id, shrub.x + 1, shrub.y + 1)));
    expect_refused_any(try_apply(&state, &attack(&shrub_id, shrub.x, shrub.y)));
    expect_refused_any(try_apply(&state, &face(&shrub_id, N)));
}

/// 9.14: a Shrub blocks movement
#[test]
fn r9_14_a_shrub_blocks_movement() {
    let state = play(&grove(vec![p(Knight, 5, 8)], vec![]), [PASS]);
    let reach = movable_tiles(&state, "s1");
    for shrub in grove_tiles() {
        assert!(!reach.contains(&shrub), "{shrub:?}");
    }
    assert!(reach.contains(&tile(4, 7)));
    expect_refused(try_apply(&state, &mv("s1", 5, 7)), "4.2");
}

/// 9.14: a Shrub blocks line of sight and falls to a blockable attack
#[test]
fn r9_14_a_shrub_blocks_line_of_sight_and_falls_to_a_blockable_attack() {
    let state = play(&grove(vec![p(Scout, 5, 9)], vec![]), [PASS]);
    let after = play(&state, [attack("s1", 5, 4)]);
    expect_tiles(
        shrub_tiles(&after),
        tiles(&[(5, 6), (5, 5), (4, 6), (6, 6)]),
    );
    assert_eq!(unit(&after, "n1").hp, 48);
}

/// 9.14: a Shrub falls to an unblockable attack
#[test]
fn r9_14_a_shrub_falls_to_an_unblockable_attack() {
    let state = play(&grove(vec![p(Pyromancer, 5, 9)], vec![]), [PASS]);
    assert_eq!(shrub_tiles(&play(&state, [attack("s1", 5, 6)])), no_tiles());
}

/// 9.14: focus spells ignore Shrubs
#[test]
fn r9_14_focus_spells_ignore_shrubs() {
    let state = play(
        &grove(vec![p(Enchantress, 5, 8)], vec![p(Cleric, 6, 8)]),
        [PASS],
    );
    let after = play(&state, [attack("s1", 5, 8)]);
    assert_eq!(holds(&after, "s1"), ["n3"]);
    for shrub in after.units.iter().filter(|each| each.kind == Shrub) {
        let shrub_id = name(shrub.id);
        assert!(!effects(&after, &shrub_id).paralyzed, "{shrub_id}");
    }
}

/// 9.14: Shrubs do not wilt
#[test]
fn r9_14_shrubs_do_not_wilt() {
    let later = play(&grove(vec![], vec![]), passes_of(4));
    expect_tiles(shrub_tiles(&later), grove_tiles());
}

/// 9.15: an enemy attack that destroys a mobile unit enrages the Furgon and clears its wait
#[test]
fn r9_15_an_enemy_attack_that_destroys_a_mobile_unit_enrages_the_furgon_and_clears_its_wait() {
    let state = bereaved(Cleric, p(Knight, 2, 1));
    assert!(!has(&state, "n2"));
    assert_unit(&state, "n1", json!({ "enraged": true, "wait": 0 }));
}

/// 9.15: the rage lasts until the end of the Furgon's owner's next turn
#[test]
fn r9_15_the_rage_lasts_until_the_end_of_the_furgons_owners_next_turn() {
    let second = play(&bereaved(Cleric, p(Knight, 2, 1)), [PASS]);
    assert_eq!(second.to_move, North);
    assert!(unit(&second, "n1").enraged);
    assert!(!unit(&play(&second, [PASS]), "n1").enraged);
}

/// 9.15: the loss of an immobile unit does not enrage the Furgon
#[test]
fn r9_15_the_loss_of_an_immobile_unit_does_not_enrage_the_furgon() {
    let state = bereaved(BarrierWard, p(Pyromancer, 2, 4));
    assert!(!has(&state, "n2"));
    assert_unit(&state, "n1", json!({ "enraged": false, "wait": 3 }));
}

/// 9.15: a unit destroyed by its own team does not enrage the Furgon
#[test]
fn r9_15_a_unit_destroyed_by_its_own_team_does_not_enrage_the_furgon() {
    let state = arena(
        [
            p(Furgon, 5, 2).with(json!({ "wait": 3 })),
            p(Cleric, 2, 2).with(json!({ "hp": 1 })),
            p(Knight, 2, 1),
        ],
        [south_spare()],
    );
    let after = play(&state, [attack("n3", 2, 2)]);
    assert!(!has(&after, "n2"));
    assert_unit(&after, "n1", json!({ "enraged": false, "wait": 3 }));
}

/// 9.16: the Enraged Attack needs the Furgon to be enraged
#[test]
fn r9_16_the_enraged_attack_needs_the_furgon_to_be_enraged() {
    let state = arena([p(Furgon, 5, 2), north_spare()], [south_spare()]);
    let calm = play(&state, [attack("n1", 5, 2), PASS, PASS, PASS, PASS]);
    assert_unit(&calm, "n1", json!({ "enraged": false, "wait": 0 }));
    expect_tiles(shrub_tiles(&calm), ring(5, 2, 1, 1));
    assert!(!can_special(&calm, "n1"));
    expect_refused(try_apply(&calm, &special("n1")), "9.16");
}

/// 9.16: the Enraged Attack needs Shrubs on all 4 tiles next to the Furgon
#[test]
fn r9_16_the_enraged_attack_needs_shrubs_on_all_4_tiles_next_to_the_furgon() {
    let bare = play(&bereaved(Cleric, p(Knight, 2, 1)), [PASS]);
    assert!(!can_special(&bare, "n1"));
    expect_refused(try_apply(&bare, &special("n1")), "9.16");

    assert!(can_special(&ringed(), "n1"));
}

/// 9.16: a Shrub grows on every empty tile next to every enemy unit that can move
#[test]
fn r9_16_a_shrub_grows_on_every_empty_tile_next_to_every_enemy_unit_that_can_move() {
    let after = play(&ringed(), [special("n1")]);
    let grown = shrub_tiles(&after);
    for beside in tiles(&[(8, 6), (7, 7), (9, 7), (8, 8)]) {
        assert!(grown.contains(&beside), "{beside:?}");
    }
    for beside in tiles(&[(2, 7), (1, 8), (3, 8), (2, 9)]) {
        assert!(!grown.contains(&beside), "{beside:?}");
    }
    assert_unit(&after, "s2", json!({ "x": 8, "y": 7, "hp": 50 }));
    assert_eq!(movable_tiles(&play(&after, [PASS]), "s2"), no_tiles());
}

/// 9.16: the Furgon is then exhausted: it waits 6 and cannot block
#[test]
fn r9_16_the_furgon_is_then_exhausted_it_waits_6_and_cannot_block() {
    let before = ringed();
    assert_eq!(hit_chance(&before, "s1", "n1"), 75);

    let after = play(&before, [special("n1")]);
    assert_unit(
        &after,
        "n1",
        json!({ "exhausted": true, "wait": 6, "enraged": false }),
    );
    assert_eq!(hit_chance(&after, "s1", "n1"), 100);
}

/// 3.10: after the Enraged Attack the Furgon's turn is over
#[test]
fn r3_10_after_the_enraged_attack_the_furgons_turn_is_over() {
    let state = ringed();
    assert_ne!(play(&state, [special("n1")]).to_move, state.to_move);
}
