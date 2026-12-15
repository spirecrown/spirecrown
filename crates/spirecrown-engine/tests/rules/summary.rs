//! The game summary: what `tally` adds up of a game, one applied command at a time. The crate's
//! own tests, with no TypeScript form; `engine/tests/summary.test.ts` plays the hand-checked game
//! again through the WebAssembly. Each is numbered as the game summary's plan numbers it.

use std::fs;
use std::path::PathBuf;

use serde::Deserialize;
use serde_json::json;
use spirecrown_engine::{FocusKind, GameResult, Summary, Totals, WinBy, tally};

use crate::breakdown::{unwarded, ward};
use crate::helpers::*;
use crate::opponent_games::replays;

/// A command that must draw exactly these numbers.
fn step(command: Command, rolls: &[f64]) -> Step {
    Step {
        command,
        rolls: rolls.to_vec(),
    }
}

/// Applies each command with exactly its draws and folds `tally` over them: the summary, and the
/// state the commands reach.
#[track_caller]
fn summed(state: &GameState, steps: impl IntoIterator<Item = Step>) -> (Summary, GameState) {
    let mut summary = Summary::default();
    let mut state = state.clone();
    for step in steps {
        let applied = apply_rolls(&state, &step.command, &step.rolls);
        tally(&mut summary, &state, &applied);
        state = applied.state;
    }
    (summary, state)
}

/// A side that did nothing the summary counts.
const NOTHING: Totals = Totals {
    attacks: 0,
    damage_dealt: 0,
    expected_damage: 0,
    damage_taken: 0,
    own_damage: 0,
    units_lost: 0,
    blocks: 0,
    expected_blocks: 0,
};

/// A side whose only count is the attacks it made.
fn attacks_only(attacks: i32) -> Totals {
    Totals { attacks, ..NOTHING }
}

/// `tests/data/summary-game.json`: a game in the fixtures' setup and step format, with the summary
/// worked out by hand.
#[derive(Deserialize)]
struct HandChecked {
    setup: Setup,
    steps: Vec<Step>,
    expect: Expected,
}

#[derive(Deserialize)]
struct Expected {
    summary: Summary,
    result: GameResult,
}

fn hand_checked() -> HandChecked {
    let file = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/data/summary-game.json");
    let text = fs::read_to_string(&file)
        .unwrap_or_else(|error| panic!("cannot read {}: {error}", file.display()));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("{}: {error}", file.display()))
}

/// North's Knight n1 at (5,4), behind the south Knight s1 at (5,5), which has 10 hit points left
/// and is south's last mobile unit: its Lightning Ward s2 leaves the board with it (rule 8.2).
fn last_stand() -> GameState {
    arena(
        [p(Knight, 5, 4)],
        [
            p(Knight, 5, 5).with(json!({ "facing": "S", "hp": 10 })),
            p(LightningWard, 1, 9),
        ],
    )
}

/// North's Blight Moth n1 at (5,4), whose star reaches the south Knight s1 at (5,5) and its own
/// Knight n2 at (4,4); south's Blight Moth s2 at (5,7), whose star reaches s1 and no other unit.
fn moths() -> GameState {
    arena(
        [p(PoisonWisp, 5, 4), p(Knight, 4, 4), north_spare()],
        [p(Knight, 5, 5), p(PoisonWisp, 5, 7), south_spare()],
    )
}

/// 5.15: the summary of the hand-checked game is the hand calculation
// Plan, test 1: "reads `tests/data/summary-game.json`, builds the position with `position`,
// applies every step with exactly its rolls, and folds `tally`; the summary equals
// `expect.summary` field for field, and the last state's result equals `expect.result`."
#[test]
fn r5_15_the_summary_of_the_hand_checked_game_is_the_hand_calculation() {
    let game = hand_checked();
    let (summary, last) = summed(&position(&game.setup), game.steps);
    assert_eq!(summary.north, game.expect.summary.north, "North");
    assert_eq!(summary.south, game.expect.summary.south, "South");
    assert_eq!(last.result, Some(game.expect.result));
}

/// 5.22: a blow counts the hit points it takes, and a unit that leaves is not lost
// Plan, test 2: "n1 attacks s1 from behind (no draw): North `damageDealt` 10, `expectedDamage`
// 1000, `attacks` 1; South `damageTaken` 10, `expectedBlocks` 0, `blocks` 0, `unitsLost` 1 (s1;
// the Lightning Ward that leaves by rule 8.2 is not counted); the result is North's win by units."
// The plan puts the Lightning Ward on (1,10), which rule 1.1 cuts from the board; it stands on
// (1,9) here.
#[test]
fn r5_22_a_blow_counts_the_hit_points_it_takes_and_a_unit_that_leaves_is_not_lost() {
    let (summary, last) = summed(&last_stand(), [step(attack("n1", 5, 5), &[])]);
    let north = Totals {
        attacks: 1,
        damage_dealt: 10,
        expected_damage: 1000,
        ..NOTHING
    };
    let south = Totals {
        damage_taken: 10,
        units_lost: 1,
        ..NOTHING
    };
    assert_eq!(summary.north, north, "North");
    assert_eq!(summary.south, south, "South");
    assert!(last.units.iter().all(|unit| unit.side == North));
    let won = GameResult::Win {
        winner: North,
        by: WinBy::Units,
    };
    assert_eq!(last.result, Some(won));
}

/// 7.11: poison counts for the side whose Blight Moth holds the unit
// Plan, test 3: "After n1's attack (aimed at its own tile): North `attacks` 1, `damageDealt` 8 (4
// at the cast and 4 at the turn's end, on s1), `expectedDamage` 800, `ownDamage` 8 (n2, the same
// way); South `damageTaken` 8. After s2's attack: South `attacks` 1 and `ownDamage` 8 (4 at its
// cast on s1, and the turn's-end 8 on s1 less North's 4 dose), North `damageDealt` 12,
// `expectedDamage` 1200, `ownDamage` 12 (n2's 4 more); South `damageTaken` 12. No side has a
// block or an expected block."
#[test]
fn r7_11_poison_counts_for_the_side_whose_blight_moth_holds_the_unit() {
    let state = moths();
    let casts = [step(attack("n1", 5, 4), &[]), step(attack("s2", 5, 7), &[])];

    let (first, _) = summed(&state, casts[..1].to_vec());
    let north = Totals {
        attacks: 1,
        damage_dealt: 8,
        expected_damage: 800,
        own_damage: 8,
        ..NOTHING
    };
    let south = Totals {
        damage_taken: 8,
        ..NOTHING
    };
    assert_eq!(first.north, north, "North, after n1's attack");
    assert_eq!(first.south, south, "South, after n1's attack");

    let (second, _) = summed(&state, casts);
    let north = Totals {
        attacks: 1,
        damage_dealt: 12,
        expected_damage: 1200,
        own_damage: 12,
        ..NOTHING
    };
    let south = Totals {
        attacks: 1,
        damage_taken: 12,
        own_damage: 8,
        ..NOTHING
    };
    assert_eq!(second.north, north, "North, after s2's attack");
    assert_eq!(second.south, south, "South, after s2's attack");
}

/// 9.2: the Shade that makes its Last Rite is lost with what it destroys
// Plan, test 4: "n1's special: North `attacks` 1, `damageDealt` 50 (99 capped at s1's 50),
// `expectedDamage` 5000, `ownDamage` 50 (n2), `unitsLost` 2 (n1 and n2); South `damageTaken` 50,
// `unitsLost` 1."
#[test]
fn r9_2_the_shade_that_makes_its_last_rite_is_lost_with_what_it_destroys() {
    let state = arena(
        [
            p(Assassin, 5, 4).with(json!({ "hp": 4 })),
            p(Knight, 4, 4),
            north_spare(),
        ],
        [p(Knight, 5, 5), south_spare()],
    );
    let (summary, last) = summed(&state, [step(special("n1"), &[])]);
    let north = Totals {
        attacks: 1,
        damage_dealt: 50,
        expected_damage: 5000,
        own_damage: 50,
        units_lost: 2,
        ..NOTHING
    };
    let south = Totals {
        damage_taken: 50,
        units_lost: 1,
        ..NOTHING
    };
    assert_eq!(summary.north, north, "North");
    assert_eq!(summary.south, south, "South");
    assert_eq!(unit_ids(&last), ["n3", "s2"]);
}

/// 5.2: an attack on a friend is kept out of damage dealt and luck
// Plan, test 5: "n1 attacks n2 with a draw of 90: North `ownDamage` 17, `attacks` 1, and every
// other field of both sides 0. From the same position with a draw of 10 (blocked): North
// `attacks` 1 and every other field 0."
#[test]
fn r5_2_an_attack_on_a_friend_is_kept_out_of_damage_dealt_and_luck() {
    let state = arena(
        [
            p(Knight, 5, 4),
            p(Knight, 5, 5).with(json!({ "facing": "N" })),
            north_spare(),
        ],
        [south_spare()],
    );
    let hurt = Totals {
        own_damage: 17,
        ..attacks_only(1)
    };
    for (draw, north) in [(90.0, hurt), (10.0, attacks_only(1))] {
        let (summary, last) = summed(&state, [step(attack("n1", 5, 5), &[draw])]);
        assert_eq!(summary.north, north, "North, a draw of {draw}");
        assert_eq!(summary.south, NOTHING, "South, a draw of {draw}");
        assert_eq!(unit(&last, "n2").hp, 50 - north.own_damage, "{draw}");
    }
}

/// 7.8: an attack that touches no hit points still counts as made
// Plan, test 6: "(a) the `warded(Knight)` position of `breakdown.rs` made by `play` from its setup
// (South's Barrier Ward casts, then North's Knight attacks the Knight under the Barrier): South
// `attacks` 1, North `attacks` 1, every other field 0. (b) A North Furgon whose Summon grows a
// Thornbush next to a North Knight, which then attacks the Thornbush: `attacks` 2 and nothing
// else; the Thornbush's `Destroyed` is not a unit lost."
#[test]
fn r7_8_an_attack_that_touches_no_hit_points_still_counts_as_made() {
    let under_barrier = [step(ward(), &[]), step(attack("n1", 5, 5), &[])];
    let (summary, last) = summed(&unwarded(Knight), under_barrier);
    assert_eq!(summary.north, attacks_only(1), "North, at the Barrier");
    assert_eq!(summary.south, attacks_only(1), "South, at the Barrier");
    assert_eq!(unit(&last, "s1").hp, 50);

    // The Furgon n1 at (5,3) aims at (5,5): Shrubs grow there and on the four tiles around it,
    // the one on (5,6) next to the Knight n2 at (5,7).
    let state = arena([p(Furgon, 5, 3), p(Knight, 5, 7)], [south_spare()]);
    let grown = [
        step(attack("n1", 5, 5), &[]),
        step(PASS, &[]),
        step(PASS, &[]),
    ];
    let (_, thicket) = summed(&state, grown.clone());
    let felled = step(attack("n2", 5, 6), &[]);
    let (summary, last) = summed(&state, grown.into_iter().chain([felled]));
    assert_eq!(summary.north, attacks_only(2), "North, at the Thornbush");
    assert_eq!(summary.south, NOTHING, "South, at the Thornbush");
    assert_eq!(shrub_tiles(&thicket).len(), 5);
    assert_eq!(shrub_tiles(&last).len(), 4);
    assert!(!shrub_tiles(&last).contains(&tile(5, 6)));
}

/// 7.9: a ward whose Barrier held only the attacker blocks as the draw finds it
// The attacker loses its Barrier before the draw, so the ward that held it is no longer focusing
// and blocks from the front at 100: the blow was worth nothing to North, and one block to South.
#[test]
fn r7_9_a_ward_whose_barrier_held_only_the_attacker_blocks_as_the_draw_finds_it() {
    let state = arena_first(
        [p(Knight, 5, 4), north_spare()],
        [
            p(BarrierWard, 5, 5).with(json!({ "facing": "N" })),
            south_spare(),
        ],
        South,
    );
    let steps = [step(attack("s1", 5, 4), &[]), step(attack("n1", 5, 5), &[])];
    let (summary, last) = summed(&state, steps);
    let south = Totals {
        blocks: 1,
        expected_blocks: 100,
        ..attacks_only(1)
    };
    assert_eq!(summary.north, attacks_only(1), "North");
    assert_eq!(summary.south, south, "South");
    assert_eq!(unit(&last, "s1").hp, 32);
}

/// 5.21: a side's luck is its forecast chances against the blows that landed
// Plan, test 7: "For each of the 24 games and each side, `expected_damage − 100 × damage_dealt`
// equals `luck`, and `expected_blocks` equals the sum of `100 − chance` over the same entries for
// units not under a Barrier (their `guard` is present). This is the row's guarantee that
// "expected" is the chance the preview showed."
#[test]
fn r5_21_a_sides_luck_is_its_forecast_chances_against_the_blows_that_landed() {
    let games = replays();
    assert_eq!(games.len(), 24);
    for (name, game) in games {
        for side in [North, South] {
            let totals = game.summary[side];
            assert_eq!(
                totals.expected_damage - 100 * totals.damage_dealt,
                game.odds.luck[side],
                "{}: {side:?}'s damage",
                name
            );
            assert_eq!(
                totals.expected_blocks, game.odds.blocks[side],
                "{}: {side:?}'s blocks",
                name
            );
        }
    }
    // The games must give the check something to check: blows that landed and blows blocked.
    let any = |count: fn(&Totals) -> i32| {
        games
            .iter()
            .any(|(_, game)| count(&game.summary.north) > 0 && count(&game.summary.south) > 0)
    };
    assert!(any(|totals| totals.damage_dealt));
    assert!(any(|totals| totals.blocks));
    assert!(games.iter().any(|(_, game)| game.odds.luck.north != 0));
}

/// 5.21: damage dealt by one side is the damage taken by the other
// Plan, test 8: "for each of the 24 games, North's `damage_dealt` equals South's `damage_taken`
// and the other way round; each side's `blocks` is at most its count of `Block` events; and each
// side's `units_lost` is at most its starting units."
#[test]
fn r5_21_damage_dealt_by_one_side_is_the_damage_taken_by_the_other() {
    for (name, game) in replays() {
        for side in [North, South] {
            let (own, other) = (game.summary[side], game.summary[side.other()]);
            assert_eq!(own.damage_dealt, other.damage_taken, "{}: {side:?}", name);
            assert!(
                own.blocks <= game.blocked[side],
                "{}: {side:?} made {} blocks of {} Block events",
                name,
                own.blocks,
                game.blocked[side]
            );
            assert!(
                own.units_lost <= game.last.starting_units[side],
                "{}: {side:?} lost {} units of {}",
                name,
                own.units_lost,
                game.last.starting_units[side]
            );
        }
    }
}

/// 7.11: poison damage is marked on its hit
// Plan, test 9: "in test 3's first command the events are, in order, `Attack n1`, `Effect poison
// s1 on`, `Hit s1 4 poison`, `Effect poison n2 on`, `Hit n2 4 poison`, `Hit n2 4 poison`, `Hit s1
// 4 poison`, `TurnEnd north`; a Knight's blow in test 2 gives `Hit { poison: false }`."
#[test]
fn r7_11_poison_damage_is_marked_on_its_hit() {
    let poisoned = |unit: &str| GameEvent::Effect {
        kind: FocusKind::Poison,
        unit: id(unit),
        on: true,
    };
    let sickened = |unit: &str| GameEvent::Hit {
        unit: id(unit),
        damage: 4,
        poison: true,
    };
    let cast = GameEvent::Attack {
        unit: id("n1"),
        target: None,
        special: false,
    };
    let expected = [
        cast,
        poisoned("s1"),
        sickened("s1"),
        poisoned("n2"),
        sickened("n2"),
        sickened("n2"),
        sickened("s1"),
        GameEvent::TurnEnd { side: North },
    ];
    assert_eq!(applied(&moths(), &attack("n1", 5, 4)).events, expected);

    let blow = applied(&last_stand(), &attack("n1", 5, 5));
    let hit = GameEvent::Hit {
        unit: id("s1"),
        damage: 17,
        poison: false,
    };
    assert!(blow.events.contains(&hit), "{:?}", blow.events);
}
