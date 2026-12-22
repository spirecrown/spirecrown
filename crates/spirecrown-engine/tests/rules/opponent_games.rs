//! The recorded self-play games.
//!
//! `tests/data/opponent-games.json` holds 24 games the TypeScript engine played against itself,
//! with their setup, their seeds, how many commands each took, and the state each ended in. A game
//! of some 400 commands ends in the same state only if every choice and every draw agrees. After a
//! deliberate change to the opponent, the ignored test at the end records them again, named
//! exactly so that no other ignored test runs with it:
//! `cargo test -p spirecrown-engine --test rules -- --ignored --exact
//! opponent_games::record_the_opponent_games_again`.
//!
//! The computer teams' record in `src/computer_teams.rs` and Hard's record against Normal in
//! `tests/rules/opponent.rs` depend on the opponent too: after recording these again, run
//! `cargo test --release -p spirecrown-engine -- --ignored computer_teams` and `-- --ignored
//! hard_s_record`, and paste the numbers they print.

use std::collections::HashSet;
use std::convert::identity;
use std::fs;
use std::path::PathBuf;
use std::sync::OnceLock;
use std::thread;

use serde::{Deserialize, Serialize};
use spirecrown_engine::{
    AttackKind, GameResult, Level, Mulberry32, PerSide, Placement, SelfPlay, Summary, apply, at,
    choose_command, create_game, tally,
};

use crate::helpers::*;

/// The most commands a self-play game is given, as in the opponent tests.
const GAME_LIMIT: usize = 400;

/// Every this many commands, a game's position is kept for the `abilities` check.
const SAMPLE_EVERY: usize = 20;

/// The number of recorded games: each of the four teams against each, at the six pairings of levels
/// in turn.
const GAMES: usize = 24;

/// Teams that bring in the unit types the default team lacks: golems, wards, dragons, Furgon.
const TEAMS: [(&str, &[Placement]); 4] = [
    ("default", &DEFAULT_TEAM),
    (
        "golems",
        &[
            at(MudGolem, 2, 1),
            at(FrostGolem, 4, 1),
            at(StoneGolem, 6, 1),
            at(GolemAmbusher, 8, 1),
            at(BarrierWard, 5, 0),
            at(LightningWard, 3, 0),
            at(Knight, 4, 2),
            at(Knight, 6, 2),
            at(PoisonWisp, 5, 3),
            at(Cleric, 7, 0),
        ],
    ),
    (
        "dragon",
        &[
            at(DragonTyrant, 5, 1),
            at(DragonspeakerMage, 4, 0),
            at(Pyromancer, 6, 0),
            at(Furgon, 5, 2),
            at(Berserker, 3, 2),
            at(BeastRider, 7, 2),
            at(Assassin, 2, 2),
            at(Scout, 8, 2),
            at(DarkMagicWitch, 3, 1),
        ],
    ),
    (
        "mixed",
        &[
            at(Knight, 4, 2),
            at(Knight, 6, 2),
            at(Enchantress, 5, 0),
            at(PoisonWisp, 3, 1),
            at(Berserker, 7, 1),
            at(BeastRider, 2, 2),
            at(Furgon, 8, 2),
            at(Cleric, 5, 1),
            at(FrostGolem, 4, 1),
        ],
    ),
];

/// Six pairings of the four levels, north's first, which give every level a game on each side.
const LEVEL_PAIRS: [(Level, Level); 6] = [
    (Level::Hard, Level::Hard),
    (Level::Normal, Level::Normal),
    (Level::Easy, Level::Beginner),
    (Level::Hard, Level::Normal),
    (Level::Normal, Level::Easy),
    (Level::Beginner, Level::Hard),
];

#[derive(Serialize, Deserialize)]
pub struct Levels {
    pub north: Level,
    pub south: Level,
}

#[derive(Serialize, Deserialize)]
pub struct GameSetup {
    pub north: Vec<Placement>,
    pub south: Vec<Placement>,
    pub first: Side,
}

/// What a game is played from.
#[derive(Serialize, Deserialize)]
struct Plan {
    name: String,
    setup: GameSetup,
    levels: Levels,
    /// The seed of the game's generators: choices draw from it, block draws from seed + 1000.
    seed: u32,
}

/// One recorded game.
#[derive(Serialize, Deserialize)]
struct Game {
    #[serde(flatten)]
    plan: Plan,
    commands: usize,
    #[serde(rename = "final")]
    last: GameState,
}

/// What playing a game out gives.
pub struct Replay {
    pub commands: usize,
    pub last: GameState,
    /// The game's position before its command number 0, 20, 40, ...
    pub sampled: Vec<GameState>,
    /// `tally`, folded over every command.
    pub summary: Summary,
    /// What the forecasts before the game's blockable attacks made of them, worked out apart from
    /// `tally`.
    pub odds: Odds,
    /// Each side's `Block` events.
    pub blocked: PerSide<i32>,
    /// The block draws the game made.
    pub draws: usize,
}

/// Rule 5.21 over a whole game, from `forecast` alone: what each side's ordinary blockable attacks
/// on the other side's units were worth before they were made.
#[derive(Default)]
pub struct Odds {
    /// The attacker's side: each chance to hit times the hit points the blow could take, less 100
    /// times those hit points for every blow that landed, in hundredths of a hit point.
    pub luck: PerSide<i32>,
    /// The target's side: its units' chances to block, added up, in hundredths of a block.
    pub blocks: PerSide<i32>,
}

impl Odds {
    /// Adds a command, forecast on the state before it, with the events it then caused.
    fn add(&mut self, before: &GameState, command: &Command, events: &[GameEvent]) {
        let Command::Attack { unit: id, target } = *command else {
            return;
        };
        let attacker = unit(before, &name(id));
        if attacker.kind.stats().attack != AttackKind::Blockable {
            return;
        }
        // An attack with no choice of target is aimed at the attacker's own tile, whatever the
        // command names.
        let aimed = if aims_at_self(before, &name(id)) {
            attacker.tile()
        } else {
            target
        };
        let reached =
            spirecrown_engine::forecast(before, id, aimed).expect("the attacker is there");
        for each in reached {
            if each.unit.side != attacker.side {
                let worth = each.damage.min(unit(before, &name(each.unit)).hp);
                let landed = events.iter().any(|event| {
                    matches!(event, GameEvent::Hit { unit, poison: false, .. } if *unit == each.unit)
                });
                self.luck[attacker.side] +=
                    each.chance * worth - if landed { 100 * worth } else { 0 };
                if each.guard.is_some() {
                    self.blocks[each.unit.side] += 100 - each.chance;
                }
            }
        }
    }
}

fn file() -> PathBuf {
    from_crate("tests/data/opponent-games.json")
}

fn games() -> Vec<Game> {
    let file = file();
    let text = fs::read_to_string(&file)
        .unwrap_or_else(|error| panic!("cannot read {}: {error}", file.display()));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("{}: {error}", file.display()))
}

/// Plays a game out as the web game does, for at most `limit` commands: each choice gets a fresh
/// seed, drawn from `seed`, and the block draws come from seed + 1000, each passed through `cut` on
/// its way to the rules.
pub fn play_out(
    setup: &GameSetup,
    levels: &Levels,
    seed: u32,
    limit: usize,
    cut: fn(f64) -> f64,
) -> Replay {
    let mut seeds = Mulberry32::new(seed);
    let mut rolls = Mulberry32::new(seed + 1000);
    let mut state = create_game(&setup.north, &setup.south, setup.first)
        .unwrap_or_else(|error| panic!("not a game: {error:?}"));
    let mut sampled = Vec::new();
    let mut summary = Summary::default();
    let mut odds = Odds::default();
    let mut blocked = PerSide::default();
    let mut draws = 0;
    let mut commands = 0;
    while commands < limit && state.result.is_none() {
        if commands % SAMPLE_EVERY == 0 {
            sampled.push(state.clone());
        }
        let level = if state.to_move == North {
            levels.north
        } else {
            levels.south
        };
        let mut random = Mulberry32::new((seeds.draw() * 4294967296.0).floor() as u32);
        let command = choose_command(&state, level, &mut || random.draw(), &mut || false)
            .unwrap_or_else(|error| panic!("choose_command refused: {error:?}"));
        let applied = apply(&state, &command, &mut || {
            draws += 1;
            Some(cut(rolls.draw() * 100.0))
        })
        .unwrap_or_else(|refused| panic!("{command:?} was refused: {refused:?}"));
        tally(&mut summary, &state, &applied);
        odds.add(&state, &command, &applied.events);
        for event in &applied.events {
            if let GameEvent::Block { unit } = event {
                blocked[unit.side] += 1;
            }
        }
        state = applied.state;
        commands += 1;
    }
    Replay {
        commands,
        last: state,
        sampled,
        summary,
        odds,
        blocked,
        draws,
    }
}

/// The measured side's record over `pairs` pairs of games, a pair to a thread. Pair *k*, from 0,
/// gives `teams(k)`, the measured side's formation and the other's; the measured side plays North
/// when *k* is even and South when it is odd, moves first in the pair's first game and second in
/// its other, and plays at `levels.0` against `levels.1`; both games use seed *k* + 1. A game still
/// going after `limit` commands counts as a draw.
pub fn score_pairs(
    pairs: u32,
    teams: impl Fn(u32) -> (&'static [Placement], &'static [Placement]) + Sync,
    levels: (Level, Level),
    limit: usize,
) -> SelfPlay {
    let pair = |pair: u32| {
        let side = if pair.is_multiple_of(2) { North } else { South };
        let (mine, theirs) = teams(pair);
        let ((north, north_level), (south, south_level)) = if side == North {
            ((mine, levels.0), (theirs, levels.1))
        } else {
            ((theirs, levels.1), (mine, levels.0))
        };
        [side, side.other()].map(|first| {
            let setup = GameSetup {
                north: north.to_vec(),
                south: south.to_vec(),
                first,
            };
            let levels = Levels {
                north: north_level,
                south: south_level,
            };
            match play_out(&setup, &levels, pair + 1, limit, identity)
                .last
                .result
            {
                Some(GameResult::Win { winner, .. }) if winner == side => (1, 0, 0),
                Some(GameResult::Win { .. }) => (0, 0, 1),
                _ => (0, 1, 0),
            }
        })
    };
    let results: Vec<[(u32, u32, u32); 2]> = thread::scope(|scope| {
        let handles: Vec<_> = (0..pairs).map(|k| scope.spawn(move || pair(k))).collect();
        handles
            .into_iter()
            .map(|handle| {
                handle
                    .join()
                    .expect("a pair of games plays without panicking")
            })
            .collect()
    });
    results.iter().flatten().fold(
        SelfPlay {
            wins: 0,
            draws: 0,
            losses: 0,
        },
        |record, &(wins, draws, losses)| SelfPlay {
            wins: record.wins + wins,
            draws: record.draws + draws,
            losses: record.losses + losses,
        },
    )
}

/// Plays each game, a game to a thread, with every draw passed through `cut`.
fn play_all<'a>(plans: impl Iterator<Item = &'a Plan>, cut: fn(f64) -> f64) -> Vec<Replay> {
    thread::scope(|scope| {
        let handles: Vec<_> = plans
            .map(|plan| {
                scope.spawn(move || play_out(&plan.setup, &plan.levels, plan.seed, GAME_LIMIT, cut))
            })
            .collect();
        handles
            .into_iter()
            .map(|handle| handle.join().expect("a game replays without panicking"))
            .collect()
    })
}

/// Every recorded game by name, replayed once for all the tests that use them.
pub fn replays() -> &'static [(String, Replay)] {
    static REPLAYS: OnceLock<Vec<(String, Replay)>> = OnceLock::new();
    REPLAYS.get_or_init(|| {
        let games = games();
        let played = play_all(games.iter().map(|game| &game.plan), identity);
        games
            .into_iter()
            .map(|game| game.plan.name)
            .zip(played)
            .collect()
    })
}

/// The plan of game number `index`: the four teams and the six pairings of levels, mixed.
fn plan_of(index: usize) -> Plan {
    let (north, north_team) = TEAMS[index % TEAMS.len()];
    let (south, south_team) = TEAMS[index / TEAMS.len() % TEAMS.len()];
    let (north_level, south_level) = LEVEL_PAIRS[index % LEVEL_PAIRS.len()];
    let level = |level: Level| {
        serde_json::json!(level)
            .as_str()
            .expect("a level is a name")
            .to_owned()
    };
    Plan {
        name: format!(
            "{north} ({}) against {south} ({})",
            level(north_level),
            level(south_level)
        ),
        setup: GameSetup {
            north: north_team.to_vec(),
            south: south_team.to_vec(),
            first: if index.is_multiple_of(2) {
                North
            } else {
                South
            },
        },
        levels: Levels {
            north: north_level,
            south: south_level,
        },
        seed: 100 + index as u32,
    }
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
    for (game, (_, done)) in recorded.iter().zip(replayed) {
        if done.commands != game.commands {
            failures.push(format!(
                "{}: {} commands, not {}",
                game.plan.name, done.commands, game.commands
            ));
        } else if done.last != game.last {
            failures.push(format!("{}: another final state", game.plan.name));
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

/// opponent games: the recorded games put every level on each side
// Plan: Hard is in the recorded games, so they fail when it changes by accident; every level has a
// game on North and one on South, and the names stay distinct.
#[test]
fn opponent_games_the_recorded_games_put_every_level_on_each_side() {
    let recorded = games();
    for level in Level::ALL {
        let on = |side: fn(&Levels) -> Level| {
            recorded.iter().any(|game| side(&game.plan.levels) == level)
        };
        assert!(
            on(|levels| levels.north),
            "{level:?} is on North in no game"
        );
        assert!(
            on(|levels| levels.south),
            "{level:?} is on South in no game"
        );
    }
    let names: HashSet<&str> = recorded
        .iter()
        .map(|game| game.plan.name.as_str())
        .collect();
    assert_eq!(names.len(), GAMES, "a name is repeated");
}

/// Replays plan, test 2: "for each of the 24 recorded games, replaying with every draw passed
/// through `f64::floor` reaches the same last state as with the draws whole, and makes the same
/// number of draws."
// Rule 5.15 compares a draw with the chance to block, a whole number by rule 5.14, so a game's
// record may keep only the whole part of each draw. The games' own draws have fractions, so
// cutting them changes every one.
#[test]
fn r5_15_each_recorded_game_ends_the_same_with_its_draws_cut_to_whole_numbers() {
    let recorded = games();
    assert_eq!(recorded.len(), GAMES);
    let uncut = replays();
    let cut = play_all(recorded.iter().map(|game| &game.plan), f64::floor);
    assert_eq!(cut.len(), uncut.len());
    let mut failures = Vec::new();
    for (cut, (name, uncut)) in cut.iter().zip(uncut) {
        if cut.draws != uncut.draws {
            failures.push(format!("{name}: {} draws, not {}", cut.draws, uncut.draws));
        } else if cut.commands != uncut.commands || cut.last != uncut.last {
            failures.push(format!("{name}: another final state"));
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
    // A game that drew nothing would pass whatever the rules did with a draw.
    assert!(uncut.iter().all(|(_, game)| game.draws > 0));
}

/// Plays the 24 games again and writes them to `tests/data/opponent-games.json`, as the TypeScript
/// recorder made them, for after a deliberate change to the opponent.
#[test]
#[ignore = "it rewrites tests/data/opponent-games.json"]
fn record_the_opponent_games_again() {
    let plans: Vec<Plan> = (0..GAMES).map(plan_of).collect();
    let played = play_all(plans.iter(), identity);
    let games: Vec<Game> = plans
        .into_iter()
        .zip(played)
        .map(|(plan, done)| Game {
            plan,
            commands: done.commands,
            last: done.last,
        })
        .collect();
    let text = serde_json::to_string(&games).expect("the games are JSON");
    fs::write(file(), text + "\n").expect("the file is written");
}
