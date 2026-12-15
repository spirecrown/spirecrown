//! Rule 5.21, the working: what `forecast` says of how each chance and each damage is worked out.
//! The crate's own tests, with no TypeScript form. Each is numbered as the aim explainer's plan
//! numbers it.

use serde_json::json;
use spirecrown_engine::{
    Approach, AttackKind, Forecast, Guard, Harm, NoBlock, UnitState, is_tile, js_round,
};

use crate::blocking::face_off;
use crate::helpers::*;

/// A Knight's block from the front, with no modifier.
const FRONT: Guard = Guard {
    approach: Approach::Front,
    no_block: None,
    blocking: 80,
    modifier: 0,
    sum: 80,
    half: None,
    chance: 80,
};

/// A Knight's blow on a Knight: 22 × (100 − 25) ÷ 100 = 16.5.
const BLOW: Harm = Harm {
    power: 22,
    power_bonus: 0,
    total_power: 22,
    armor: 25,
    armor_bonus: 0,
    total_armor: 25,
    exact: 16.5,
    damage: 17,
};

/// What the attacker's attack, aimed at this tile, would do to the target, if it reaches it.
fn reaching(state: &GameState, attacker: &str, target: &str, aimed: Tile) -> Option<Forecast> {
    spirecrown_engine::forecast(state, id(attacker), aimed)
        .expect("the attacker is there")
        .into_iter()
        .find(|each| each.unit == id(target))
}

/// What the attacker's attack, aimed at the target's tile, would do to the target.
#[track_caller]
fn working(state: &GameState, attacker: &str, target: &str) -> Forecast {
    reaching(state, attacker, target, unit(state, target).tile())
        .unwrap_or_else(|| panic!("{attacker} does not reach {target}"))
}

/// The block's working when n1 attacks s1.
#[track_caller]
fn guard_of(state: &GameState) -> Guard {
    working(state, "n1", "s1")
        .guard
        .expect("a blockable attack on a unit under no Barrier has a guard")
}

/// North's Knight n1 attacks the south Knight s1 from the side, with a modifier of 48:
/// (80 + 48) ÷ 2 = 64.
fn side_on() -> GameState {
    face_off(
        Knight,
        Knight,
        json!({ "facing": "E", "blockModifier": 48 }),
    )
}

/// North's attacker n1 at (5,4), beside the south Knight s1 at (5,5), with the south Barrier Ward
/// s2 to move first.
pub fn unwarded(attacker: UnitType) -> GameState {
    arena_first(
        [p(attacker, 5, 4), north_spare()],
        [p(Knight, 5, 5), p(BarrierWard, 5, 7)],
        South,
    )
}

/// The Barrier Ward s2 puts s1 under its Barrier.
pub fn ward() -> Command {
    attack("s2", 5, 5)
}

/// The position of `unwarded` once s2 holds s1 under a Barrier.
fn warded(attacker: UnitType) -> GameState {
    play(&unwarded(attacker), [ward()])
}

/// A Wyrmcaller n1 and an Elder Drake n2 north of the south Knight s1, which the Granite Titan s2's
/// armor focus holds: a Power bonus of 12 and an Armor bonus of 30.
fn armored() -> GameState {
    let state = arena_first(
        [p(DragonspeakerMage, 5, 2), p(DragonTyrant, 5, 3)],
        [p(Knight, 5, 5), p(StoneGolem, 5, 6)],
        South,
    );
    play(&state, [attack("s2", 5, 6)])
}

/// A Stone Golem beyond the one a team may field (rule 2.5), set on the board as the fixtures
/// set a Shrub.
fn golem(x: i32, y: i32) -> Piece {
    p(MudGolem, x, y).with(json!({ "type": "stone-golem" }))
}

/// 5.21: a forecast from the front carries its block and damage working
// Plan, test 1: "Its forecast has `barrier: false`, `guard` = {front, no reason, blocking 80,
// modifier 0, sum 80, half None, chance 80}, and `harm` = {22, 0, 22, 25, 0, 25, 16.5, 17};
// `chance` is 20 and `damage` 17, equal to `hit_chance` and `damage`."
#[test]
fn r5_21_a_forecast_from_the_front_carries_its_block_and_damage_working() {
    let state = face_off(Knight, Knight, json!({}));
    let found = working(&state, "n1", "s1");
    assert!(!found.barrier);
    assert_eq!(found.guard, Some(FRONT));
    assert_eq!(found.harm, Some(BLOW));
    assert_eq!((found.chance, found.damage), (20, 17));
    assert_eq!(found.chance, hit_chance(&state, "n1", "s1"));
    assert_eq!(found.damage, damage(&state, "n1", "s1"));
}

/// 5.14: the working adds the modifier before halving from the side
// Plan, test 2: "s1 with `blockModifier` 48, attacked from the side. Guard: modifier 48, sum 128,
// half Some(64), chance 64; `hit_chance` is 36."
#[test]
fn r5_14_the_working_adds_the_modifier_before_halving_from_the_side() {
    let state = side_on();
    let expected = Guard {
        approach: Approach::Side,
        modifier: 48,
        sum: 128,
        half: Some(64),
        chance: 64,
        ..FRONT
    };
    assert_eq!(guard_of(&state), expected);
    assert_eq!(hit_chance(&state, "n1", "s1"), 36);
}

/// 5.14: the working rounds a fractional modifier down
// Plan, test 3: "from the front, modifier −28.4 gives modifier −29 and sum 51; modifier 40.6 gives
// 40 and 120. Each guard's chance equals 100 − `hit_chance`."
#[test]
fn r5_14_the_working_rounds_a_fractional_modifier_down() {
    for (modifier, whole, sum) in [(-28.4, -29, 51), (40.6, 40, 120)] {
        let state = face_off(Knight, Knight, json!({ "blockModifier": modifier }));
        let guard = guard_of(&state);
        assert_eq!((guard.modifier, guard.sum), (whole, sum), "{modifier}");
        assert_eq!(
            guard.chance,
            100 - hit_chance(&state, "n1", "s1"),
            "{modifier}"
        );
    }
}

/// 5.14: the working holds the chance between 0 and 100
// Plan, test 4: "modifier 40 from the front gives sum 120 and chance 100 (`hit_chance` 0);
// modifier −150 gives sum −70 and chance 0 (`hit_chance` 100)."
#[test]
fn r5_14_the_working_holds_the_chance_between_0_and_100() {
    for (modifier, sum, chance) in [(40, 120, 100), (-150, -70, 0)] {
        let state = face_off(Knight, Knight, json!({ "blockModifier": modifier }));
        let expected = Guard {
            modifier,
            sum,
            chance,
            ..FRONT
        };
        assert_eq!(guard_of(&state), expected, "{modifier}");
        assert_eq!(hit_chance(&state, "n1", "s1"), 100 - chance, "{modifier}");
    }
}

/// 5.13: from behind the working says nothing blocks
// Plan, test 5: "s1 facing south, attacked from the north: approach back, reason `Behind`,
// chance 0, `hit_chance` 100."
#[test]
fn r5_13_from_behind_the_working_says_nothing_blocks() {
    let state = face_off(Knight, Knight, json!({ "facing": "S" }));
    let guard = guard_of(&state);
    assert_eq!(
        (guard.approach, guard.no_block, guard.chance),
        (Approach::Back, Some(NoBlock::Behind), 0)
    );
    assert_eq!(hit_chance(&state, "n1", "s1"), 100);
}

/// 5.11: a unit that cannot block is given its reason
// Plan, test 6: "a Mender (`ZeroBlock`), a Mender attacked from behind (still `ZeroBlock`, the
// first reason), a paralyzed Knight (`Paralyzed`), a focusing Aegis Spire (`Focusing`), and an
// exhausted Thornkeeper (`Exhausted`). Each has chance 0."
#[test]
fn r5_11_a_unit_that_cannot_block_is_given_its_reason() {
    let paralyzed = play(
        &arena(
            [p(Knight, 5, 4), p(FrostGolem, 5, 2)],
            [p(Knight, 5, 5), south_spare()],
        ),
        [attack("n2", 5, 5)],
    );
    let focusing = play(
        &arena_first(
            [p(Knight, 5, 4), north_spare()],
            [p(BarrierWard, 5, 5), p(Knight, 5, 7)],
            South,
        ),
        [attack("s1", 5, 7)],
    );
    let cases = [
        (
            "a Cleric",
            face_off(Knight, Cleric, json!({})),
            NoBlock::ZeroBlock,
        ),
        (
            "a Cleric from behind",
            face_off(Knight, Cleric, json!({ "facing": "S" })),
            NoBlock::ZeroBlock,
        ),
        ("a paralyzed Knight", paralyzed, NoBlock::Paralyzed),
        ("a focusing Barrier Ward", focusing, NoBlock::Focusing),
        (
            "an exhausted Furgon",
            face_off(Knight, Furgon, json!({ "exhausted": true })),
            NoBlock::Exhausted,
        ),
    ];
    for (label, state, reason) in cases {
        let guard = guard_of(&state);
        assert_eq!((guard.no_block, guard.chance), (Some(reason), 0), "{label}");
    }
}

/// 5.20: a Spire's working comes from around and is not halved
// Plan, test 7: "a Knight beside a Storm Spire: approach around, no reason, sum 100, half None,
// chance 100, `hit_chance` 0."
#[test]
fn r5_20_a_spires_working_comes_from_around_and_is_not_halved() {
    let state = face_off(Knight, LightningWard, json!({}));
    let expected = Guard {
        approach: Approach::Around,
        blocking: 100,
        sum: 100,
        chance: 100,
        ..FRONT
    };
    assert_eq!(guard_of(&state), expected);
    assert_eq!(hit_chance(&state, "n1", "s1"), 0);
}

/// 5.8: an unblockable attack has damage working and no block
// Plan, test 8: "a Flamecaster on a Knight: `guard` None, `harm` = {15, 0, 15, 25, 0, 25, 11.25,
// 11}, `chance` 100."
#[test]
fn r5_8_an_unblockable_attack_has_damage_working_and_no_block() {
    let found = working(&face_off(Pyromancer, Knight, json!({})), "n1", "s1");
    let expected = Harm {
        power: 15,
        total_power: 15,
        exact: 11.25,
        damage: 11,
        ..BLOW
    };
    assert_eq!(found.guard, None);
    assert_eq!(found.harm, Some(expected));
    assert_eq!(found.chance, 100);
}

/// 7.13: Power and Armor bonuses appear in the damage working
// Plan, test 9: "a Wyrmcaller n1 with an Elder Drake n2 fires at Knight s1 held by Granite Titan
// s2's armor focus: harm {15, 12, 27, 25, 30, 55, 12.15, 12}. The Elder Drake n2, placed in s1's
// column with a clear line, has a harm on s1 of power 28, bonus −12, total 16."
#[test]
fn r7_13_power_and_armor_bonuses_appear_in_the_damage_working() {
    let armored = armored();
    let expected = Harm {
        power: 15,
        power_bonus: 12,
        total_power: 27,
        armor: 25,
        armor_bonus: 30,
        total_armor: 55,
        exact: 12.15,
        damage: 12,
    };
    assert_eq!(working(&armored, "n1", "s1").harm, Some(expected));

    let dragon = working(&armored, "n2", "s1")
        .harm
        .expect("an unblockable attack has a harm");
    assert_eq!(
        (dragon.power, dragon.power_bonus, dragon.total_power),
        (28, -12, 16)
    );
}

/// 5.22: the damage working holds Armor at 100
// Plan, test 10: "a Granite Titan held by three other Granite Titans' armor: armor 30, bonus 90,
// total 100, exact 0, damage 0."
#[test]
fn r5_22_the_damage_working_holds_armor_at_100() {
    let state = arena_first(
        [p(Knight, 5, 4), north_spare()],
        [p(StoneGolem, 5, 5), golem(4, 5), golem(6, 5), golem(5, 6)],
        South,
    );
    let casts = [
        attack("s2", 4, 5),
        PASS,
        attack("s3", 6, 5),
        PASS,
        attack("s4", 5, 6),
    ];
    let expected = Harm {
        armor: 30,
        armor_bonus: 90,
        total_armor: 100,
        exact: 0.0,
        damage: 0,
        ..BLOW
    };
    assert_eq!(
        working(&play(&state, casts), "n1", "s1").harm,
        Some(expected)
    );
}

/// 5.9: a focus spell has no block or damage working
// Plan, test 11: "a Blight Moth on a Knight: `guard` and `harm` None, `chance` 100, `damage` 4; a
// Mesmer's: the same with `damage` 0; a Blight Moth on a unit under a Barrier: `barrier` true and
// `chance` still 100."
#[test]
fn r5_9_a_focus_spell_has_no_block_or_damage_working() {
    for (caster, poison) in [(PoisonWisp, 4), (Enchantress, 0)] {
        let found = working(&face_off(caster, Knight, json!({})), "n1", "s1");
        let label = type_name(caster);
        assert_eq!((found.guard, found.harm), (None, None), "{label}");
        assert_eq!((found.chance, found.damage), (100, poison), "{label}");
        assert!(!found.barrier, "{label}");
    }

    let found = working(&warded(PoisonWisp), "n1", "s1");
    assert!(found.barrier);
    assert_eq!(found.chance, 100);
}

/// 7.8: a unit under a Barrier is marked and has no block working
// Plan, test 12: "a Knight on a Knight held by an Aegis Spire's Barrier: `barrier` true, `guard`
// None, `chance` 0, and `harm.damage` equals `damage`."
#[test]
fn r7_8_a_unit_under_a_barrier_is_marked_and_has_no_block_working() {
    let state = warded(Knight);
    let found = working(&state, "n1", "s1");
    assert!(found.barrier);
    assert_eq!(found.guard, None);
    assert_eq!(found.chance, 0);
    assert_eq!(found.harm.map(|harm| harm.damage), Some(found.damage));
    assert_eq!(found.damage, damage(&state, "n1", "s1"));
}

/// 5.25: a heal has no block or damage working
// Plan, test 13: "a Mender's heal on a hurt friend: `guard` and `harm` None, `heal` as today."
#[test]
fn r5_25_a_heal_has_no_block_or_damage_working() {
    let state = arena(
        [p(Cleric, 5, 3), p(Knight, 8, 0).with(json!({ "hp": 44 }))],
        [south_spare()],
    );
    let found = working(&state, "n1", "n2");
    assert_eq!((found.guard, found.harm), (None, None));
    assert_eq!(found.heal, 6);
}

/// The tile the target of every pairing stands on.
const TARGET: Tile = Tile { x: 5, y: 5 };

/// The tiles next to the target or in line with it, straight and diagonal, as far as the board
/// goes: its front, its sides, its back, and the diagonals.
fn standpoints() -> Vec<Tile> {
    let steps = [-1, 0, 1];
    steps
        .into_iter()
        .flat_map(|dx| steps.into_iter().map(move |dy| (dx, dy)))
        .filter(|&way| way != (0, 0))
        .flat_map(|(dx, dy)| (1..=5).map(move |far| tile(TARGET.x + dx * far, TARGET.y + dy * far)))
        .filter(|at| is_tile(at.x, at.y))
        .collect()
}

/// North's attacker n1 on the tile given and its target on (5,5): the south unit s1, which faces
/// north if it faces at all, or for a heal the healer's own n4. The north Barrier Ward n2 is there
/// to hold the target under a Barrier.
fn pairing(attacker: UnitType, target: UnitType, from: Tile) -> (GameState, &'static str) {
    let mut north = vec![
        p(attacker, from.x, from.y),
        p(BarrierWard, 2, 0),
        north_spare(),
    ];
    let aimed = p(target, TARGET.x, TARGET.y);
    if attacker.stats().attack == AttackKind::Heal {
        north.push(aimed);
        (arena(north, [south_spare()]), "n4")
    } else {
        (arena(north, [aimed, south_spare()]), "s1")
    }
}

/// The first of n1's aims that reaches the target, if any does from where n1 stands.
fn aim(state: &GameState, target: &str) -> Option<Tile> {
    let aims = if aims_at_self(state, "n1") {
        vec![unit(state, "n1").tile()]
    } else {
        attackable_tiles(state, "n1")
    };
    aims.into_iter()
        .find(|&aimed| reaching(state, "n1", target, aimed).is_some())
}

/// Rule 5.14 in the guard's own numbers, and the chance they give.
fn assert_guard_adds_up(guard: Guard, target: &UnitState, label: &str) {
    if guard.no_block.is_some() {
        assert_eq!(guard.chance, 0, "{label}");
        return;
    }
    let blocking = target.kind.stats().blocking;
    let modifier = target.block_modifier.floor() as i32;
    let from_side = guard.approach == Approach::Side;
    assert_eq!(
        (guard.blocking, guard.modifier, guard.sum),
        (blocking, modifier, blocking + modifier),
        "{label}"
    );
    assert_eq!(
        guard.half,
        from_side.then(|| guard.sum.div_euclid(2)),
        "{label}"
    );
    assert_eq!(
        guard.chance,
        guard.half.unwrap_or(guard.sum).clamp(0, 100),
        "{label}"
    );
}

/// Rule 5.22 in the harm's own numbers.
fn assert_harm_adds_up(harm: Harm, label: &str) {
    assert_eq!(
        harm.total_power,
        (harm.power + harm.power_bonus).max(0),
        "{label}"
    );
    assert_eq!(
        harm.total_armor,
        (harm.armor + harm.armor_bonus).clamp(0, 100),
        "{label}"
    );
    assert_eq!(
        harm.exact,
        (harm.total_power * (100 - harm.total_armor)) as f64 / 100.0,
        "{label}"
    );
    assert_eq!(harm.damage, js_round(harm.exact) as i32, "{label}");
}

/// What n1's forecast for the target must be, whatever the pairing: each working is there for its
/// kind of attack, adds up, and gives the forecast's chance and damage, which are the engine's.
fn assert_forecast_adds_up(state: &GameState, target: &str, aimed: Tile, label: &str) {
    let kind = unit(state, "n1").kind.stats().attack;
    let found = reaching(state, "n1", target, aimed).expect("the aim reaches the target");
    let under_barrier = effects(state, target).barriered;
    assert_eq!(found.barrier, under_barrier, "{label}");
    assert_eq!(
        found.guard.is_some(),
        kind == AttackKind::Blockable && !under_barrier,
        "{label}"
    );
    assert_eq!(
        found.harm.is_some(),
        kind == AttackKind::Blockable || kind == AttackKind::Unblockable,
        "{label}"
    );

    let chance = if kind == AttackKind::Focus {
        100
    } else if found.barrier {
        0
    } else {
        found.guard.map_or(100, |guard| 100 - guard.chance)
    };
    assert_eq!(found.chance, chance, "{label}");
    if let Some(guard) = found.guard {
        assert_guard_adds_up(guard, unit(state, target), label);
    }
    if let Some(harm) = found.harm {
        assert_harm_adds_up(harm, label);
        assert_eq!(found.damage, harm.damage, "{label}");
    }
    assert_eq!(found.chance, hit_chance(state, "n1", target), "{label}");
    assert_eq!(found.damage, damage(state, "n1", target), "{label}");
}

/// 5.21: every forecast working gives the forecast's chance and damage
// Plan, test 14: "`chance` is 100 for a focus spell, else 0 under a Barrier, else 100 −
// `guard.chance` when there is a guard, else 100; `guard.chance` is 0 with a reason and otherwise
// `half.unwrap_or(sum)` held between 0 and 100; `damage` is `harm.damage` when there is a harm;
// and `chance` and `damage` equal `hit_chance` and `damage`." Each pairing is tried with and
// without a Barrier, since the plan counts an attack on a unit under one as a kind of its own,
// and a heal is aimed at the healer's own team, the only units it reaches.
#[test]
fn r5_21_every_forecast_working_gives_the_forecasts_chance_and_damage() {
    for attacker in TYPES {
        let mut reached = 0;
        for target in TYPES {
            for from in standpoints() {
                let (state, target_id) = pairing(attacker, target, from);
                let Some(aimed) = aim(&state, target_id) else {
                    continue;
                };
                reached += 1;
                for modifier in [-150.0, -28.4, 0.0, 48.0, 130.0] {
                    for barrier in [
                        json!(null),
                        json!({ "kind": "barrier", "targets": [target_id] }),
                    ] {
                        let state = patched(
                            &state,
                            json!({
                                target_id: { "blockModifier": modifier },
                                "n2": { "focus": barrier },
                            }),
                        );
                        let label = format!(
                            "a {} at {from:?} on a {}, modifier {modifier}, Barrier {barrier}",
                            type_name(attacker),
                            type_name(target)
                        );
                        assert_forecast_adds_up(&state, target_id, aimed, &label);
                    }
                }
            }
        }
        // A Summon touches no unit (rule 9.13); every other attack reaches its target from
        // somewhere.
        let summons = attacker.stats().attack == AttackKind::Summon;
        assert_eq!(reached == 0, summons, "{}", type_name(attacker));
    }
}

/// 5.15: the draw is measured against the working's chance
// Plan, test 15: "the side case of test 2 (chance 64): a draw of 63.9 blocks and a draw of 64.0
// hits."
#[test]
fn r5_15_the_draw_is_measured_against_the_workings_chance() {
    let state = side_on();
    let strike = attack("n1", 5, 5);
    assert_eq!(guard_of(&state).chance, 64);
    assert_eq!(
        unit(&play_rolls(&state, strike.clone(), &[63.9]), "s1").hp,
        50
    );
    assert_eq!(unit(&play_rolls(&state, strike, &[64.0]), "s1").hp, 33);
}

/// 5.22: a hit takes the damage its working gives
// Review: the blows read `harm()`, as the forecast does, so the damage shown is the damage dealt,
// with and without bonuses.
#[test]
fn r5_22_a_hit_takes_the_damage_its_working_gives() {
    for (state, draws) in [(armored(), &[][..]), (side_on(), &[64.0][..])] {
        let harm = working(&state, "n1", "s1").harm.expect("a blow has a harm");
        let hit = play_rolls(&state, attack("n1", 5, 5), draws);
        assert_eq!(unit(&state, "s1").hp - unit(&hit, "s1").hp, harm.damage);
    }
}
