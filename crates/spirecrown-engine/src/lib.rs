//! The rules of Spirecrown, as `docs/rules.md` numbers them, and the computer opponent, in plain
//! Rust with no I/O.
//!
//! ```
//! use spirecrown_engine::{Command, DEFAULT_TEAM, Side, Tile, apply, create_game};
//!
//! let state = create_game(&DEFAULT_TEAM, &DEFAULT_TEAM, Side::North)?;
//! let knight = state.units[6].id;
//! let order = Command::Move { unit: knight, to: Tile { x: 4, y: 3 } };
//! let next = apply(&state, &order, &mut || None)?.state;
//! # Ok::<(), Box<dyn std::error::Error>>(())
//! ```
//!
//! - [`create_game`] starts a game from two formations, both written as the north side places
//!   them. It refuses an illegal formation with the rule it breaks.
//! - [`apply`] applies one command and returns the new state and the events it caused. It never
//!   changes the state it is given.
//! - [`validate_team`] lists the numbers of the rules a formation breaks. Beside it, the team
//!   rules it is built on: [`DEFAULT_TEAM`] (rule 2.7), [`TEAM_PLACES`], [`places_for`] and
//!   [`places_used`] (rules 2.1 and 2.2), [`unit_limit`] (rule 2.5), [`formation_tiles`]
//!   (rule 1.5), and [`add_blocker`], the rule that adding one more unit of a type would break.
//! - [`movable_tiles`] and [`attackable_tiles`] list where a unit can move and aim, and
//!   [`abilities`] says which kinds of command the unit can be given now.
//! - [`hit_chance`] and [`damage`] give what the game shows before an attack (rule 5.21).
//! - [`attack_area`] gives the tiles an aimed attack covers, [`aims_at_self`] whether the unit's
//!   attack has no choice of target, and [`forecast`] the chance, damage, and heal for every unit
//!   the attack would touch, with how each is worked out: [`Guard`] for the chance to block and
//!   [`Harm`] for the damage.
//! - [`tally`] adds one applied command to a game's [`Summary`]: for each side the attacks made,
//!   the damage dealt, taken, and done to its own units, the units lost, the blocks made, and
//!   what its chances to hit and to block were worth.
//! - [`can_special`] says whether the unit can make its special attack now.
//! - [`choose_command`] gives the computer opponent's next command for the side to move, at a
//!   beginner, easy, normal, or hard [`Level`]. The first three look one turn ahead; Hard looks
//!   three turns ahead, its own, the opponent's reply, and its own next, within [`SEARCH_NODES`]
//!   positions and the time `out_of_time` allows. It draws only from the `random` it is given, so
//!   a seed replays its choices; [`Mulberry32`] is such a generator, and [`worth`] is the value it
//!   puts on each unit type.
//! - [`COMPUTER_TEAMS`] are the computer's prepared teams, each with its self-play result against
//!   the default team, and [`computer_teams`] the ones a level fields: the simple teams at
//!   Beginner and Easy, the teams not measurably weaker than the default team at Normal, and the
//!   strongest third at Hard.
//! - [`effects`] gives a unit's status effects, worked out from every focus on the board.
//! - [`turn_time_limit`] gives the turn's limit in seconds.
//! - [`is_tile`], [`board_tiles`], [`distance`], [`UnitType::stats`], the stats table, and
//!   [`UnitType::traits`], rules 3.12 and 4.4 as flags, describe the board and the units.
//! - [`RuleError`] is a refused command; it holds the number of the rule broken.
//! - [`RULES_VERSION`] is the version of the rules a recorded game was played under.
//!
//! # State and draws
//!
//! A [`GameState`] is plain data. Its JSON form, through serde, is the contract that fixtures,
//! stored games, and messages are written in, and the TypeScript package `@spirecrown/engine`
//! takes its types from these, through `crates/spirecrown-wasm` and the off-by-default
//! `typescript` feature, which derives them with tsify. The engine draws no
//! random numbers of its own. When an attack needs a block draw (rule 5.15), [`apply`] calls the
//! `roll` it is given, once per draw, and never otherwise; a roll that gives no number ends the
//! command with [`Refused::NoDraw`], leaving the state as it was. Recording each command with the
//! numbers its roll gave is enough to replay a game exactly.
//!
//! # Matching the TypeScript engine
//!
//! The crate was ported from the TypeScript engine it replaced, and keeps that engine's algorithm,
//! its order of work, and its floating-point arithmetic, so that it chooses the same commands from
//! the same positions: the opponent's weights use `libm`'s `exp`, the routine V8 uses for
//! `Math.exp`; damage rounds as `Math.round` does ([`js_round`]); and sums are added in the same
//! order. The fixtures in `fixtures/` and the games the TypeScript engine recorded in
//! `tests/data/` check this.

mod attacks;
mod board;
mod computer_teams;
mod effects;
mod movement;
mod opponent;
mod random;
mod specials;
mod summary;
mod team;
mod turn;
mod types;
mod units;

pub use attacks::{
    Approach, Forecast, Guard, Harm, NoBlock, aims_at_self, attack_area, attackable_tiles, damage,
    forecast, hit_chance,
};
pub use board::{board_tiles, distance, is_tile};
pub use computer_teams::{COMPUTER_TEAMS, ComputerTeam, SelfPlay, computer_teams};
pub use effects::effects;
pub use movement::movable_tiles;
pub use opponent::{Level, SEARCH_NODES, choose_command, worth};
pub use random::Mulberry32;
pub use summary::{Summary, Totals, tally};
pub use team::{
    DEFAULT_TEAM, TEAM_PLACES, add_blocker, create_game, formation_tiles, places_for, places_used,
    unit_limit, validate_team,
};
pub use turn::{Abilities, abilities, apply, can_special, turn_time_limit};
pub use types::{
    Acted, Applied, AttackKind, BadUnitId, Command, Direction, DrawBy, Effects, Focus, FocusKind,
    GameEvent, GameResult, GameState, PerSide, Placement, Refused, RuleError, Side, Tile,
    TurnNotes, UnitId, UnitState, UnitStats, UnitTraits, UnitType, WinBy, at, js_round,
};
pub use units::{Aim, Area, Attack};

/// The version of the rules a recorded game was played under. Raise it in any change after which a
/// recorded game could replay differently; a record under another version isn't replayed.
pub const RULES_VERSION: u32 = 1;
