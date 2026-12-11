//! Section 5, damage and healing: the Rust form of `engine/tests/damage.test.ts`.

use serde_json::json;

use crate::helpers::*;

/// Attacker, target, and Power × (100 − Armor) / 100 before and after rounding.
const DAMAGE: [(UnitType, UnitType, f64, i32); 23] = [
    (Knight, Knight, 16.5, 17),
    (Knight, Scout, 20.24, 20),
    (Knight, Assassin, 19.36, 19),
    (Knight, Cleric, 22.0, 22),
    (Knight, LightningWard, 18.04, 18),
    (Knight, StoneGolem, 15.4, 15),
    (Knight, DragonTyrant, 18.48, 18),
    (Knight, BeastRider, 18.7, 19),
    (Scout, Knight, 13.5, 14),
    (Assassin, Knight, 13.5, 14),
    (Pyromancer, Knight, 11.25, 11),
    (Pyromancer, LightningWard, 12.3, 12),
    (DragonspeakerMage, Knight, 11.25, 11),
    (DarkMagicWitch, Knight, 18.0, 18),
    (LightningWard, Knight, 22.5, 23),
    (LightningWard, BeastRider, 25.5, 26),
    (LightningWard, LightningWard, 24.6, 25),
    (MudGolem, Knight, 15.0, 15),
    (GolemAmbusher, Knight, 15.0, 15),
    (DragonTyrant, Knight, 21.0, 21),
    (DragonTyrant, DragonTyrant, 23.52, 24),
    (Berserker, Knight, 16.5, 17),
    (BeastRider, Knight, 14.25, 14),
];

/// 5.22: a %s does a %s %d damage, which rounds to %i
#[test]
fn r5_22_a_kind_does_a_kind_damage_which_rounds_to_a_whole_number() {
    for (attacker, target, exact, whole) in DAMAGE {
        let y = if attacker == GolemAmbusher { 1 } else { 4 };
        let state = arena(
            [p(attacker, 5, y), north_spare()],
            [p(target, 5, 5), south_spare()],
        );
        assert_eq!(
            damage(&state, "n1", "s1"),
            whole,
            "a {} does a {} {exact} damage",
            type_name(attacker),
            type_name(target)
        );
    }
}

/// 5.22: the halves in Mnrogar's damage chart round up
// 15 × 70 / 100 = 10.5, and the quake's 5 at distance 3 gives 5 × 70 / 100 = 3.5. The chart's
// other halves, a Scout and a Knight on a Knight (13.5 and 16.5), are rows of `DAMAGE` above.
// The Stone Golem faces away from the Pyromancer, so nothing is blocked.
#[test]
fn r5_22_the_damage_charts_halves_round_up() {
    let fire = arena(
        [p(Pyromancer, 5, 4), north_spare()],
        [
            p(StoneGolem, 5, 5).with(json!({ "facing": "S" })),
            south_spare(),
        ],
    );
    let quake = arena(
        [p(MudGolem, 5, 2), north_spare()],
        [p(StoneGolem, 5, 5), south_spare()],
    );
    let cases = [
        (
            "a Pyromancer on a Stone Golem",
            fire,
            attack("n1", 5, 5),
            11,
        ),
        (
            "the quake at distance 3 on a Stone Golem",
            quake,
            special("n1"),
            4,
        ),
    ];
    for (case, state, command, taken) in cases {
        let after = play(&state, [command]);
        assert_eq!(
            unit(&state, "s1").hp - unit(&after, "s1").hp,
            taken,
            "{case} (P, Mnrogar's damage chart)"
        );
    }
}

/// 5.22: an Armor bonus is added to Armor
// With +30 Armor a knight has 55: 22 × 45 / 100 = 9.9 and 15 × 45 / 100 = 6.75.
// The Golem itself has 60: 22 × 40 / 100 = 8.8.
#[test]
fn r5_22_an_armor_bonus_is_added_to_armor() {
    let state = arena(
        [p(StoneGolem, 5, 4), p(Knight, 4, 4)],
        [p(Knight, 4, 5), p(Pyromancer, 4, 6), south_spare()],
    );
    let armored = play(&state, [attack("n1", 5, 4)]);
    assert_eq!(damage(&armored, "s1", "n2"), 10);
    assert_eq!(damage(&armored, "s2", "n2"), 7);
    assert_eq!(damage(&armored, "s1", "n1"), 9);
}

/// 5.23: a unit whose Hit Points reach 0 is destroyed
#[test]
fn r5_23_a_unit_whose_hit_points_reach_0_is_destroyed() {
    let state = arena(
        [p(Knight, 5, 4)],
        [
            p(Knight, 5, 5).with(json!({ "facing": "S", "hp": 17 })),
            south_spare(),
        ],
    );
    let done = applied(&state, &attack("n1", 5, 5));
    assert!(!has(&done.state, "s1"));
    assert!(
        done.events
            .contains(&GameEvent::Destroyed { unit: id("s1") })
    );
}

/// 5.23: a unit with Hit Points left stays on the board
#[test]
fn r5_23_a_unit_with_hit_points_left_stays_on_the_board() {
    let state = arena(
        [p(Knight, 5, 4)],
        [
            p(Knight, 5, 5).with(json!({ "facing": "S", "hp": 18 })),
            south_spare(),
        ],
    );
    assert_eq!(unit(&play(&state, [attack("n1", 5, 5)]), "s1").hp, 1);
}

/// 5.24: Armor does not reduce healing
#[test]
fn r5_24_armor_does_not_reduce_healing() {
    let state = arena(
        [
            p(Cleric, 5, 2),
            p(StoneGolem, 5, 3).with(json!({ "hp": 40 })),
        ],
        [south_spare()],
    );
    assert_eq!(unit(&play(&state, [attack("n1", 5, 2)]), "n2").hp, 52);
}

/// 5.24: Armor does not reduce poison
#[test]
fn r5_24_armor_does_not_reduce_poison() {
    let state = arena(
        [p(PoisonWisp, 5, 5), north_spare()],
        [p(StoneGolem, 5, 6), south_spare()],
    );
    let poisoned = play(&state, [attack("n1", 5, 5)]);
    let later = play(&poisoned, [PASS]);
    assert_eq!(unit(&later, "s1").hp, unit(&poisoned, "s1").hp - 4);
}

/// 5.25: healing stops at the unit's starting Hit Points
#[test]
fn r5_25_healing_stops_at_the_units_starting_hit_points() {
    let state = arena(
        [
            p(Cleric, 5, 2).with(json!({ "hp": 20 })),
            p(Knight, 5, 3).with(json!({ "hp": 45 })),
            p(Knight, 5, 4).with(json!({ "hp": 38 })),
        ],
        [south_spare()],
    );
    let after = play(&state, [attack("n1", 5, 2)]);
    assert_eq!(unit(&after, "n1").hp, 24);
    assert_eq!(unit(&after, "n2").hp, 50);
    assert_eq!(unit(&after, "n3").hp, 50);
}

/// 5.26: when a unit is destroyed, every focus it held ends
#[test]
fn r5_26_when_a_unit_is_destroyed_every_focus_it_held_ends() {
    let state = arena(
        [p(Enchantress, 5, 4).with(json!({ "hp": 1 })), north_spare()],
        [p(Knight, 5, 6), p(Pyromancer, 8, 4), south_spare()],
    );
    let held = play(&state, [attack("n1", 5, 4)]);
    assert!(effects(&held, "s1").paralyzed);

    let freed = play(&held, [attack("s2", 5, 4)]);
    assert!(!has(&freed, "n1"));
    assert!(!effects(&freed, "s1").paralyzed);
}

/// 5.26: when a unit is destroyed, every focus on it ends
#[test]
fn r5_26_when_a_unit_is_destroyed_every_focus_on_it_ends() {
    let state = arena(
        [p(Enchantress, 5, 4), p(Knight, 3, 5)],
        [
            p(Cleric, 5, 6),
            p(Cleric, 4, 5).with(json!({ "hp": 1 })),
            south_spare(),
        ],
    );
    let held = play(&state, [attack("n1", 5, 4), PASS]);
    assert_eq!(holds(&held, "n1"), ["s1", "s2"]);

    let after = play(&held, [attack("n2", 4, 5)]);
    assert!(!has(&after, "s2"));
    assert_eq!(holds(&after, "n1"), ["s1"]);
    assert!(effects(&after, "s1").paralyzed);
}
