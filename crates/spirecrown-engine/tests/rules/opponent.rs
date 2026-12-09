//! The computer opponent: the Rust form of `engine/tests/opponent.test.ts`.

use serde_json::json;
use spirecrown_engine::{GameResult, Level, Mulberry32, apply, choose_command, create_game, worth};

use crate::helpers::*;

const LEVELS: [Level; 3] = [Level::Easy, Level::Normal, Level::Hard];

/// Both sides' default teams, the commands of up to `limit` turns chosen by each side's level.
fn play_game(seed: u32, north: Level, south: Level, limit: usize) -> GameState {
    let mut random = Mulberry32::new(seed);
    let mut rolls = Mulberry32::new(seed + 1000);
    let mut state = create_game(&DEFAULT_TEAM, &DEFAULT_TEAM, North).unwrap();
    let mut count = 0;
    while count < limit && state.result.is_none() {
        let level = if state.to_move == North { north } else { south };
        let command = choose_command(&state, level, &mut || random.draw())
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
        let command = choose_command(&current, level, &mut || random.draw())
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

/// One command chosen from a state, with a fresh generator of this seed.
fn chosen(state: &GameState, level: Level, seed: u32) -> Command {
    let mut random = Mulberry32::new(seed);
    choose_command(state, level, &mut || random.draw())
        .unwrap_or_else(|error| panic!("choose_command refused: {error:?}"))
}

/// opponent: every command at %s is accepted by apply over seeded games of up to 400 commands
// Plan: every command choose_command returns is accepted by apply, at every level.
#[test]
fn opponent_every_command_at_a_level_is_accepted_by_apply_over_seeded_games_of_up_to_400_commands()
{
    for level in LEVELS {
        for seed in [1, 2] {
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
    for level in LEVELS {
        let first = chosen(&state, level, 3);
        let again = chosen(&state, level, 3);
        assert_eq!(again, first, "{level:?}");
    }
}

/// opponent: it takes a free kill
// Plan: a Vanguard beside an enemy unit with 1 HP attacks it. A Mender cannot block, so the
// hit is certain and no flanking move is worth more than the attack.
#[test]
fn opponent_it_takes_a_free_kill() {
    let state = arena(
        [p(Knight, 5, 4), north_spare()],
        [p(Cleric, 5, 5).with(json!({ "hp": 1 })), south_spare()],
    );
    assert_eq!(chosen(&state, Level::Hard, 1), attack("n1", 5, 5));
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
    let (after, _) = turn_of(&state, Level::Hard, 1);
    assert!(unit(&after, "n2").hp > 10);
}

/// opponent: after moving next to an enemy, a Vanguard faces it
// Plan: after moving next to an enemy, a Vanguard faces it rather than turning its back.
#[test]
fn opponent_after_moving_next_to_an_enemy_a_vanguard_faces_it() {
    let state = arena(
        [p(Knight, 5, 3), north_spare()],
        [p(Knight, 5, 5), south_spare()],
    );
    let (after, _) = turn_of(&state, Level::Hard, 1);
    let mine = unit(&after, "n1");
    let enemy = unit(&after, "s1");
    let direction = toward(tile(mine.x, mine.y), tile(enemy.x, enemy.y));
    assert!(direction.is_some());
    assert_eq!(mine.facing, direction);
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
    for level in LEVELS {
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

/// opponent: Hard beats Easy in most of a handful of seeded games
// Plan: Hard beats Easy in most of a handful of seeded games. This is the slow strength check:
// it plays four full games, Hard on North in two and on South in the other two.
#[test]
fn opponent_hard_beats_easy_in_most_of_a_handful_of_seeded_games() {
    let seeds = [1_u32, 2, 3, 4];
    let wins = seeds
        .iter()
        .filter(|&&seed| {
            let hard = if seed % 2 == 0 { North } else { South };
            let (north, south) = if hard == North {
                (Level::Hard, Level::Easy)
            } else {
                (Level::Easy, Level::Hard)
            };
            let done = play_game(seed, north, south, 400);
            matches!(done.result, Some(GameResult::Win { winner, .. }) if winner == hard)
        })
        .count();
    assert!(wins as f64 > seeds.len() as f64 / 2.0);
}

/// opponent: at %s, a side ahead does not pass into a draw
// Review: a draw gives up only the material balance, so a side ahead plays on. With five passes
// in a row, one more is a draw (rule 8.4); North is a Mender up.
#[test]
fn opponent_at_a_level_a_side_ahead_does_not_pass_into_a_draw() {
    for level in [Level::Normal, Level::Hard] {
        let mut state = create_game(&DEFAULT_TEAM, &DEFAULT_TEAM, North).unwrap();
        state.units.retain(|each| each.id != id("s1"));
        state.passes = 5;
        for seed in [1, 2, 3, 4, 5] {
            assert_ne!(chosen(&state, level, seed), PASS, "{level:?}, seed {seed}");
        }
    }
}

/// opponent: a side ahead makes contact rather than let 30 quiet turns draw
// Review: after 29 quiet turns, a turn without contact is a draw (rule 8.5). North is a Mender
// up and its Vanguard can reach the enemy's, so it makes contact.
#[test]
fn opponent_a_side_ahead_makes_contact_rather_than_let_30_quiet_turns_draw() {
    let mut state = arena(
        [p(Knight, 5, 3), p(Cleric, 5, 0), north_spare()],
        [p(Knight, 5, 6), south_spare()],
    );
    state.quiet_turns = 29;
    for seed in [1, 2, 3] {
        assert_eq!(
            turn_of(&state, Level::Hard, seed).0.result,
            None,
            "seed {seed}"
        );
    }
}
