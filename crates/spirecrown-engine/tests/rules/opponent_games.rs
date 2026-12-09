//! The recorded self-play games: the Rust form of `engine/tests/opponent-games.test.ts`.
//!
//! `tests/data/opponent-games.json` holds 24 games the TypeScript engine played against itself,
//! with their setup, their seeds, how many commands each took, and the state each ended in. A game
//! of some 400 commands ends in the same state only if every choice and every draw agrees.

use std::fs;
use std::path::PathBuf;
use std::sync::OnceLock;
use std::thread;

use serde::Deserialize;
use spirecrown_engine::{Level, Mulberry32, Placement, apply, choose_command, create_game};

use crate::helpers::*;

/// The most commands a self-play game is given, as in the opponent tests.
const GAME_LIMIT: usize = 400;

/// Every this many commands, a game's position is kept for the `abilities` check.
const SAMPLE_EVERY: usize = 20;

#[derive(Deserialize)]
struct Levels {
    north: Level,
    south: Level,
}

#[derive(Deserialize)]
struct GameSetup {
    north: Vec<Placement>,
    south: Vec<Placement>,
    first: Side,
}

/// One recorded game.
#[derive(Deserialize)]
struct Game {
    name: String,
    setup: GameSetup,
    levels: Levels,
    /// The seed of the game's generators: choices draw from it, block draws from seed + 1000.
    seed: u32,
    commands: usize,
    #[serde(rename = "final")]
    last: GameState,
}

/// What replaying a game gives.
pub struct Replay {
    pub name: String,
    pub commands: usize,
    pub last: GameState,
    /// The game's position before its command number 0, 20, 40, ...
    pub sampled: Vec<GameState>,
}

fn games() -> Vec<Game> {
    let file = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/data/opponent-games.json");
    let text = fs::read_to_string(&file)
        .unwrap_or_else(|error| panic!("cannot read {}: {error}", file.display()));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("{}: {error}", file.display()))
}

/// Plays a game as the web game does: each choice gets a fresh seed, drawn from the game's seed,
/// and the block draws come from seed + 1000.
fn replay(game: &Game) -> Replay {
    let mut seeds = Mulberry32::new(game.seed);
    let mut rolls = Mulberry32::new(game.seed + 1000);
    let setup = &game.setup;
    let mut state = create_game(&setup.north, &setup.south, setup.first)
        .unwrap_or_else(|error| panic!("{}: not a game: {error:?}", game.name));
    let mut sampled = Vec::new();
    let mut commands = 0;
    while commands < GAME_LIMIT && state.result.is_none() {
        if commands % SAMPLE_EVERY == 0 {
            sampled.push(state.clone());
        }
        let level = if state.to_move == North {
            game.levels.north
        } else {
            game.levels.south
        };
        let mut random = Mulberry32::new((seeds.draw() * 4294967296.0).floor() as u32);
        let command = choose_command(&state, level, &mut || random.draw())
            .unwrap_or_else(|error| panic!("{}: choose_command refused: {error:?}", game.name));
        state = apply(&state, &command, &mut || Some(rolls.draw() * 100.0))
            .unwrap_or_else(|refused| panic!("{}: {command:?} was refused: {refused:?}", game.name))
            .state;
        commands += 1;
    }
    Replay {
        name: game.name.clone(),
        commands,
        last: state,
        sampled,
    }
}

/// Every recorded game, replayed once for all the tests that use them, a game to a thread.
pub fn replays() -> &'static [Replay] {
    static REPLAYS: OnceLock<Vec<Replay>> = OnceLock::new();
    REPLAYS.get_or_init(|| {
        let recorded = games();
        thread::scope(|scope| {
            let handles: Vec<_> = recorded
                .iter()
                .map(|game| scope.spawn(|| replay(game)))
                .collect();
            handles
                .into_iter()
                .map(|handle| handle.join().expect("a game replays without panicking"))
                .collect()
        })
    })
}

/// opponent games: every recorded game ends in its recorded state after its recorded number of commands
// The plan's row 1: the 24 games, in Rust and in TypeScript.
#[test]
fn opponent_games_every_recorded_game_ends_in_its_recorded_state_after_its_recorded_number_of_commands()
 {
    let recorded = games();
    assert_eq!(recorded.len(), 24);
    let replayed = replays();
    assert_eq!(replayed.len(), recorded.len());
    let mut failures = Vec::new();
    for (game, done) in recorded.iter().zip(replayed) {
        if done.commands != game.commands {
            failures.push(format!(
                "{}: {} commands, not {}",
                game.name, done.commands, game.commands
            ));
        } else if done.last != game.last {
            failures.push(format!("{}: another final state", game.name));
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
