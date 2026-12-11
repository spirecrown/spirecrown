//! The computer opponent: the Rust form of `engine/tests/opponent.test.ts`.

use std::cell::Cell;
use std::sync::OnceLock;
use std::thread;

use serde_json::json;
use spirecrown_engine::{
    COMPUTER_TEAMS, GameResult, Level, Mulberry32, SEARCH_NODES, SelfPlay, apply, choose_command,
    create_game, worth,
};

use crate::helpers::*;
use crate::opponent_games::{replays, score_pairs};

/// Both sides' default teams, the commands of up to `limit` turns chosen by each side's level.
fn play_game(seed: u32, north: Level, south: Level, limit: usize) -> GameState {
    let mut random = Mulberry32::new(seed);
    let mut rolls = Mulberry32::new(seed + 1000);
    let mut state = create_game(&DEFAULT_TEAM, &DEFAULT_TEAM, North).unwrap();
    let mut count = 0;
    while count < limit && state.result.is_none() {
        let level = if state.to_move == North { north } else { south };
        let command = choose_command(&state, level, &mut || random.draw(), &mut || false)
            .unwrap_or_else(|error| panic!("choose_command refused: {error:?}"));
        state = apply(&state, &command, &mut || Some(rolls.draw() * 100.0))
            .unwrap_or_else(|refused| panic!("{command:?} was refused: {refused:?}"))
            .state;
        count += 1;
    }
    state
}

/// One command choose_command gave, and the state it was chosen in.
struct Step {
    before: GameState,
    command: Command,
}

/// The commands choose_command gives the side to move until its turn ends, and the state after.
fn turn_of(state: &GameState, level: Level, seed: u32) -> (GameState, Vec<Step>) {
    let mut random = Mulberry32::new(seed);
    let mut rolls = Mulberry32::new(seed + 1000);
    let side = state.to_move;
    let mut steps = Vec::new();
    let mut current = state.clone();
    while current.to_move == side && current.result.is_none() && steps.len() < 10 {
        let command = choose_command(&current, level, &mut || random.draw(), &mut || false)
            .unwrap_or_else(|error| panic!("choose_command refused: {error:?}"));
        let next = apply(&current, &command, &mut || Some(rolls.draw() * 100.0))
            .unwrap_or_else(|refused| panic!("{command:?} was refused: {refused:?}"))
            .state;
        steps.push(Step {
            before: current,
            command,
        });
        current = next;
    }
    (current, steps)
}

/// The direction from one tile to the tile beside it, or none when they are not side by side.
fn toward(from: Tile, to: Tile) -> Option<Direction> {
    let dx = to.x - from.x;
    let dy = to.y - from.y;
    if dx.abs() + dy.abs() != 1 {
        return None;
    }
    if dx != 0 {
        return Some(if dx > 0 { E } else { W });
    }
    Some(if dy > 0 { S } else { N })
}

/// One command chosen from a state, with a fresh generator of this seed and the clock given.
fn chosen_within(
    state: &GameState,
    level: Level,
    seed: u32,
    out_of_time: &mut dyn FnMut() -> bool,
) -> Command {
    let mut random = Mulberry32::new(seed);
    choose_command(state, level, &mut || random.draw(), out_of_time)
        .unwrap_or_else(|error| panic!("choose_command refused: {error:?}"))
}

/// One command chosen from a state, with a fresh generator of this seed and no clock.
fn chosen(state: &GameState, level: Level, seed: u32) -> Command {
    chosen_within(state, level, seed, &mut || false)
}

/// A position kept every 20 commands of a recorded game, with Hard's command there at seed 1 and
/// no clock, and how many times its deeper searches asked the clock.
struct Sampled {
    game: &'static str,
    number: usize,
    state: &'static GameState,
    hard: Command,
    asked: u32,
}

/// Every sampled position of the recorded games, Hard's choice made once for all the tests that
/// use them, a game to a thread.
fn sampled() -> &'static [Sampled] {
    static SAMPLED: OnceLock<Vec<Sampled>> = OnceLock::new();
    SAMPLED.get_or_init(|| {
        thread::scope(|scope| {
            let handles: Vec<_> = replays()
                .iter()
                .map(|(game, played)| {
                    scope.spawn(move || {
                        played
                            .sampled
                            .iter()
                            .enumerate()
                            .map(|(index, state)| {
                                let asked = Cell::new(0);
                                let mut count = || {
                                    asked.set(asked.get() + 1);
                                    false
                                };
                                let hard = chosen_within(state, Level::Hard, 1, &mut count);
                                Sampled {
                                    game,
                                    number: index * 20,
                                    state,
                                    hard,
                                    asked: asked.get(),
                                }
                            })
                            .collect::<Vec<_>>()
                    })
                })
                .collect();
            handles
                .into_iter()
                .flat_map(|handle| handle.join().expect("Hard chooses without panicking"))
                .collect()
        })
    })
}

/// opponent: every command at %s is accepted by apply over seeded games of up to 400 commands
// Plan: every command choose_command returns is accepted by apply, at every level.
#[test]
fn opponent_every_command_at_a_level_is_accepted_by_apply_over_seeded_games_of_up_to_400_commands()
{
    for level in Level::ALL {
        // Hard is slower, and twelve recorded games play it to their end as well.
        let seeds: &[u32] = if level == Level::Hard { &[1] } else { &[1, 2] };
        for &seed in seeds {
            // A command apply refuses stops the game with a panic.
            play_game(seed, level, level, 400);
        }
    }
}

/// opponent: the same state, level, and seed give the same command
// Plan: the same state, level, and seed give the same command.
#[test]
fn opponent_the_same_state_level_and_seed_give_the_same_command() {
    let state = play_game(7, Level::Normal, Level::Normal, 6);
    for level in Level::ALL {
        let first = chosen(&state, level, 3);
        let again = chosen(&state, level, 3);
        assert_eq!(again, first, "{level:?}");
    }
}

/// opponent: it takes a free kill
// Plan: a Vanguard beside an enemy unit with 1 HP attacks it. A Mender cannot block, so the
// hit is certain and no flanking move is worth more than the attack. Review: Hard once moved
// beside the Mender and passed, because its pull aimed only where the enemy stood at the start of
// its last turn, so the kill scored better put off to that turn; it did so every turn until the
// Mender healed and got away.
#[test]
fn opponent_it_takes_a_free_kill() {
    let state = arena(
        [p(Knight, 5, 4), north_spare()],
        [p(Cleric, 5, 5).with(json!({ "hp": 1 })), south_spare()],
    );
    for level in [Level::Normal, Level::Hard] {
        assert_eq!(chosen(&state, level, 1), attack("n1", 5, 5), "{level:?}");
    }
}

/// opponent: a Mender heals a badly hurt friend rather than passing
// Plan: a Mender heals a badly hurt friend rather than passing.
#[test]
fn opponent_a_mender_heals_a_badly_hurt_friend_rather_than_passing() {
    let state = arena(
        [
            p(Cleric, 5, 4),
            p(Knight, 5, 3).with(json!({ "hp": 10 })),
            north_spare(),
        ],
        [south_spare()],
    );
    for level in [Level::Normal, Level::Hard] {
        let (after, _) = turn_of(&state, level, 1);
        assert!(unit(&after, "n2").hp > 10, "{level:?}");
    }
}

/// opponent: after moving next to an enemy, a Vanguard faces it
// Plan: after moving next to an enemy, a Vanguard faces it rather than turning its back.
#[test]
fn opponent_after_moving_next_to_an_enemy_a_vanguard_faces_it() {
    let state = arena(
        [p(Knight, 5, 3), north_spare()],
        [p(Knight, 5, 5), south_spare()],
    );
    for level in [Level::Normal, Level::Hard] {
        let (after, _) = turn_of(&state, level, 1);
        let mine = unit(&after, "n1");
        let enemy = unit(&after, "s1");
        let direction = toward(tile(mine.x, mine.y), tile(enemy.x, enemy.y));
        assert!(direction.is_some(), "{level:?}");
        assert_eq!(mine.facing, direction, "{level:?}");
    }
}

/// opponent: at %s it never attacks only its own units
// Plan: it never attacks only its own units when an enemy is in reach. The Flamecaster's blast
// is a cross, so aiming at the Vanguard beside it would reach friends alone.
#[test]
fn opponent_at_a_level_it_never_attacks_only_its_own_units() {
    let state = arena(
        [p(Pyromancer, 5, 4), p(Knight, 4, 4), north_spare()],
        [p(Knight, 5, 6), south_spare()],
    );
    for level in Level::ALL {
        for seed in [1, 2, 3, 4, 5] {
            let (_, steps) = turn_of(&state, level, seed);
            for Step { before, command } in steps {
                if let Command::Attack { unit, target } = command {
                    let area = attack_area(&before, &name(unit), target);
                    let hit_south = before
                        .units
                        .iter()
                        .any(|each| each.side == South && area.contains(&tile(each.x, each.y)));
                    assert!(hit_south, "{level:?}, seed {seed}");
                }
            }
        }
    }
}

/// opponent: worth is 0 for a Shrub and positive for every other unit
// Plan: worth is 0 for a Shrub and positive for every other unit.
#[test]
fn opponent_worth_is_0_for_a_shrub_and_positive_for_every_other_unit() {
    assert_eq!(worth(Shrub), 0.0);
    for kind in TYPES {
        assert!(worth(kind) > 0.0, "{}", type_name(kind));
    }
}

/// opponent: an Elder Drake is worth more than a Longbow
// Plan: an Elder Drake is worth more than a Longbow.
#[test]
fn opponent_an_elder_drake_is_worth_more_than_a_longbow() {
    assert!(worth(DragonTyrant) > worth(Scout));
}

/// opponent: Normal beats Beginner in most of a handful of seeded games
// Plan: Normal beats Beginner in most of a handful of seeded games. This is the slow strength
// check: it plays four full games, Normal on North in two and on South in the other two.
#[test]
fn opponent_normal_beats_beginner_in_most_of_a_handful_of_seeded_games() {
    let seeds = [1_u32, 2, 3, 4];
    let wins = seeds
        .iter()
        .filter(|&&seed| {
            let normal = if seed % 2 == 0 { North } else { South };
            let (north, south) = if normal == North {
                (Level::Normal, Level::Beginner)
            } else {
                (Level::Beginner, Level::Normal)
            };
            let done = play_game(seed, north, south, 400);
            matches!(done.result, Some(GameResult::Win { winner, .. }) if winner == normal)
        })
        .count();
    assert!(wins as f64 > seeds.len() as f64 / 2.0);
}

/// opponent: at %s, a side ahead does not pass into a draw
// Review: a draw gives up only the material balance, so a side ahead plays on. With five passes
// in a row, one more is a draw (rule 8.4); North is a Mender up.
#[test]
fn opponent_at_a_level_a_side_ahead_does_not_pass_into_a_draw() {
    for level in [Level::Easy, Level::Normal, Level::Hard] {
        let mut state = create_game(&DEFAULT_TEAM, &DEFAULT_TEAM, North).unwrap();
        state.units.retain(|each| each.id != id("s1"));
        state.passes = 5;
        for seed in [1, 2, 3, 4, 5] {
            assert_ne!(chosen(&state, level, seed), PASS, "{level:?}, seed {seed}");
        }
    }
}

/// opponent: a side ahead makes contact rather than let 30 quiet turns draw
// Review: after 29 quiet turns, a turn without contact is a draw (rule 8.5). North is a unit up
// and its Vanguard can reach the enemy's, so it makes contact. Hard looks past the contact: North's
// Vanguard strikes into the front of South's, then rests while South's steps to its flank, which
// costs more than a Mender is worth (88, against a Vanguard's 2,425), so a Mender up it takes the
// draw. It is tested a Vanguard up, where playing on is worth more than the draw.
#[test]
fn opponent_a_side_ahead_makes_contact_rather_than_let_30_quiet_turns_draw() {
    for (level, lead) in [(Level::Normal, Cleric), (Level::Hard, Knight)] {
        let mut state = arena(
            [p(Knight, 5, 3), p(lead, 5, 0), north_spare()],
            [p(Knight, 5, 6), south_spare()],
        );
        state.quiet_turns = 29;
        for seed in [1, 2, 3] {
            assert_eq!(
                turn_of(&state, level, seed).0.result,
                None,
                "{level:?}, seed {seed}"
            );
        }
    }
}

/// opponent: with no time to search deeper, Hard plays Normal's command
// Plan: Hard runs Normal's one-turn search first and draws from `random` only to pick, so with
// the clock out at once it chooses exactly as Normal does.
#[test]
fn opponent_with_no_time_to_search_deeper_hard_plays_normal_s_command() {
    for (game, played) in replays() {
        for (index, state) in played.sampled.iter().enumerate() {
            assert_eq!(
                chosen_within(state, Level::Hard, 1, &mut || true),
                chosen(state, Level::Normal, 1),
                "{game}, position {}",
                index * 20
            );
        }
    }
}

/// opponent: Hard's deeper searches try at most SEARCH_NODES positions for a command
// Plan: the clock is asked before each position the deeper searches try, so its calls count
// them. Review: few positions reach the limit, and the sampled ones need not, so the default teams
// also meet face to face in the middle, where every unit can reach an enemy and the search
// reaches the limit, so the limit is tested.
#[test]
fn opponent_hard_s_deeper_searches_try_at_most_search_nodes_positions_for_a_command() {
    for each in sampled() {
        assert!(
            each.asked <= SEARCH_NODES,
            "{}, position {}: {} positions",
            each.game,
            each.number,
            each.asked
        );
    }
    let mut melee = create_game(&DEFAULT_TEAM, &DEFAULT_TEAM, North).unwrap();
    for unit in &mut melee.units {
        unit.y += if unit.side == North { 3 } else { -2 };
    }
    let mut asked = 0;
    chosen_within(&melee, Level::Hard, 1, &mut || {
        asked += 1;
        false
    });
    assert_eq!(asked, SEARCH_NODES);
}

/// opponent: Hard stops deepening as soon as its time runs out
// Plan: a clock that runs out after 100 positions is asked once more and then never again.
#[test]
fn opponent_hard_stops_deepening_as_soon_as_its_time_runs_out() {
    let long = sampled().iter().filter(|each| each.asked > 100);
    let mut checked = 0;
    for each in long {
        let mut asked = 0;
        chosen_within(each.state, Level::Hard, 1, &mut || {
            asked += 1;
            asked > 100
        });
        assert_eq!(asked, 101, "{}, position {}", each.game, each.number);
        checked += 1;
    }
    assert!(checked > 0);
}

/// opponent: Hard chooses differently from Normal in at least one sampled position in ten
// Plan: the deeper search changed a quarter of the choices in the planning games; half that is
// the floor, so the test fails if the deeper search silently stops changing anything.
#[test]
fn opponent_hard_chooses_differently_from_normal_in_at_least_one_sampled_position_in_ten() {
    let positions = sampled();
    let differ = positions
        .iter()
        .filter(|each| each.hard != chosen(each.state, Level::Normal, 1))
        .count();
    assert!(
        differ * 10 >= positions.len(),
        "{differ} of {} differ",
        positions.len()
    );
}

/// Hard's record against Normal: 100 pairs of games, pair *k* on `COMPUTER_TEAMS[k mod 12]` for
/// both sides, Hard on North when *k* is even, moving first in the pair's first game and second
/// in its other, both at seed *k* + 1, a game still going after 1,000 commands a draw. It scores
/// 0.738, z 6.72.
const HARD_AGAINST_NORMAL: SelfPlay = SelfPlay {
    wins: 131,
    draws: 33,
    losses: 36,
};

/// opponent: Hard's record against Normal is what 100 game pairs on the prepared teams give, and scores at least 0.65
// Plan: the roadmap's bar, that the new Hard beats the old in at least 65 percent of 200 seeded
// games, both sides with the same team so the score measures the search.
#[test]
#[ignore = "it plays 200 games; run it with --release after a change to the opponent"]
fn opponent_hard_s_record_against_normal_is_what_100_game_pairs_on_the_prepared_teams_give_and_scores_at_least_0_65()
 {
    let team = |pair: u32| {
        let formation = COMPUTER_TEAMS[pair as usize % COMPUTER_TEAMS.len()].formation;
        (formation, formation)
    };
    let measured = score_pairs(100, team, (Level::Hard, Level::Normal), 1000);
    let SelfPlay {
        wins,
        draws,
        losses,
    } = measured;
    assert_eq!(
        measured,
        HARD_AGAINST_NORMAL,
        "as measured: SelfPlay {{ wins: {wins}, draws: {draws}, losses: {losses} }}, score {:.3}, z {:.2}",
        measured.score(),
        measured.z()
    );
    assert!(HARD_AGAINST_NORMAL.score() >= 0.65);
}
