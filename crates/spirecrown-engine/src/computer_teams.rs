//! The computer's prepared teams, so that it doesn't field the default team every game.
//!
//! Between them the twelve teams cover the units' styles, melee, ranged, casters, golems, wards,
//! the Furgon, and the Dragon Tyrant, and every one of the nineteen unit types. Eight follow sets
//! the original's players invented and named, as the fan remake records them in
//! `tao-reference/community/tactics-rebuild/src/data/files/game/game_types.json`; four were
//! written for Spirecrown.
//!
//! Each team keeps its record against the default team in self-play. It played 200 pairs of games
//! against the default team, both sides at Normal: in pair *k*, from 0, the team plays North when
//! *k* is even and South when it is odd, moves first in the pair's first game and second in its
//! other, and both games use seed *k* + 1, choices drawing from the seed and block draws from
//! seed + 1000, as the recorded opponent games do. A game still going after 1,000 commands counts
//! as a draw.
//!
//! The levels draw on those records when they are read: Beginner and Easy field the simple teams,
//! made only of the default team's unit types; Normal every team not measurably weaker than the
//! default team; and Hard the third of the teams that scored highest. The ignored test in
//! `tests/rules/computer_teams.rs` plays the games again and fails if a record differs. After a
//! change to the opponent, run it with
//! `cargo test --release -p spirecrown-engine -- --ignored computer_teams` and paste the numbers it
//! prints.

use crate::opponent::Level;
use crate::team::DEFAULT_TEAM;
use crate::types::UnitType::*;
use crate::types::{Placement, at};

/// A team's games against the default team.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct SelfPlay {
    pub wins: u32,
    pub draws: u32,
    pub losses: u32,
}

impl SelfPlay {
    pub fn games(&self) -> u32 {
        self.wins + self.draws + self.losses
    }

    /// Wins plus half the draws, over the games, as chess scores a match.
    pub fn score(&self) -> f64 {
        (f64::from(self.wins) + f64::from(self.draws) / 2.0) / f64::from(self.games())
    }

    /// How far the score is from an even match, in standard errors: `2 √n (score − ½)`.
    pub fn z(&self) -> f64 {
        2.0 * f64::from(self.games()).sqrt() * (self.score() - 0.5)
    }
}

/// One of the computer's prepared teams.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct ComputerTeam {
    /// Lowercase words joined by hyphens, which the page names the team by.
    pub id: &'static str,
    /// As North places it, in tile order, as the default team is and as a team's code lists it.
    /// The order sets the units' ids, and through them the opponent's choices, so the record
    /// holds only in this order, which is the order the page fields the team in.
    pub formation: &'static [Placement],
    pub against_default: SelfPlay,
}

impl ComputerTeam {
    /// Whether every unit is of a type the default team has.
    pub fn is_simple(&self) -> bool {
        self.formation
            .iter()
            .all(|unit| DEFAULT_TEAM.iter().any(|default| default.kind == unit.kind))
    }
}

/// The z below which a team loses to the default team more than chance explains, at the 95
/// percent level.
const MEASURABLY_WEAKER: f64 = -1.96;

pub const COMPUTER_TEAMS: [ComputerTeam; 12] = [
    // After "Brutal Wardless" (BrutalRage) in the fan remake's sets, `game_types.json` 205,
    // unchanged.
    ComputerTeam {
        id: "flank-march",
        formation: &[
            at(Enchantress, 7, 0),
            at(Cleric, 8, 0),
            at(DarkMagicWitch, 8, 1),
            at(Assassin, 5, 2),
            at(Pyromancer, 7, 2),
            at(Knight, 6, 3),
            at(Scout, 9, 3),
            at(Pyromancer, 10, 3),
            at(Knight, 7, 4),
            at(Knight, 8, 4),
        ],
        against_default: SelfPlay {
            wins: 193,
            draws: 41,
            losses: 166,
        },
    },
    // After "Brutal Power Turtle" (BrutalRage) in the fan remake's sets, `game_types.json` 310,
    // with the Lightning Ward at (3, 4) made an Assassin, so that every unit is one of the
    // default team's.
    ComputerTeam {
        id: "hexer-wall",
        formation: &[
            at(Cleric, 2, 0),
            at(Cleric, 3, 0),
            at(DarkMagicWitch, 4, 0),
            at(DarkMagicWitch, 2, 1),
            at(DarkMagicWitch, 3, 1),
            at(Knight, 5, 2),
            at(Scout, 1, 3),
            at(Knight, 4, 3),
            at(Knight, 2, 4),
            at(Assassin, 3, 4),
        ],
        against_default: SelfPlay {
            wins: 230,
            draws: 32,
            losses: 138,
        },
    },
    // After "Man-on-Fire" in the fan remake's sets, `game_types.json` 256, with the Lightning
    // Ward at (7, 4) made an Enchantress at (7, 3), so that every unit is one of the default
    // team's.
    ComputerTeam {
        id: "firebrand",
        formation: &[
            at(Cleric, 8, 0),
            at(Pyromancer, 8, 1),
            at(Assassin, 4, 2),
            at(DarkMagicWitch, 8, 2),
            at(Pyromancer, 9, 2),
            at(Knight, 5, 3),
            at(Enchantress, 7, 3),
            at(Knight, 6, 4),
            at(Knight, 9, 4),
            at(Scout, 10, 4),
        ],
        against_default: SelfPlay {
            wins: 175,
            draws: 33,
            losses: 192,
        },
    },
    // Written for Spirecrown, after the "2x cleric set" that rule 2.6 cites.
    ComputerTeam {
        id: "twin-menders",
        formation: &[
            at(Cleric, 4, 0),
            at(Scout, 5, 0),
            at(Cleric, 6, 0),
            at(Pyromancer, 3, 1),
            at(Enchantress, 5, 1),
            at(Pyromancer, 7, 1),
            at(DarkMagicWitch, 5, 2),
            at(Knight, 4, 3),
            at(Knight, 5, 3),
            at(Knight, 6, 3),
        ],
        against_default: SelfPlay {
            wins: 236,
            draws: 33,
            losses: 131,
        },
    },
    // Written for Spirecrown: melee only, and the one team with Berserkers.
    ComputerTeam {
        id: "ravager-charge",
        formation: &[
            at(Cleric, 5, 0),
            at(Scout, 5, 1),
            at(Assassin, 5, 2),
            at(Berserker, 3, 3),
            at(Knight, 4, 3),
            at(Knight, 5, 3),
            at(Knight, 6, 3),
            at(Berserker, 7, 3),
            at(BeastRider, 2, 4),
            at(BeastRider, 8, 4),
        ],
        against_default: SelfPlay {
            wins: 106,
            draws: 26,
            losses: 268,
        },
    },
    // After "Brutal Manora" (BrutalRage) in the fan remake's sets, `game_types.json` 222,
    // unchanged.
    ComputerTeam {
        id: "twin-spires",
        formation: &[
            at(Cleric, 5, 0),
            at(Enchantress, 6, 0),
            at(BarrierWard, 5, 1),
            at(DarkMagicWitch, 5, 2),
            at(Knight, 4, 3),
            at(Scout, 5, 3),
            at(Assassin, 6, 3),
            at(Knight, 3, 4),
            at(LightningWard, 5, 4),
            at(Knight, 7, 4),
        ],
        against_default: SelfPlay {
            wins: 115,
            draws: 48,
            losses: 237,
        },
    },
    // After "Brutal Anti" (BrutalRage) in the fan remake's sets, `game_types.json` 357,
    // unchanged.
    ComputerTeam {
        id: "lance-and-rime",
        formation: &[
            at(Cleric, 2, 0),
            at(FrostGolem, 2, 1),
            at(FrostGolem, 4, 1),
            at(MudGolem, 2, 2),
            at(BeastRider, 0, 3),
            at(Scout, 1, 3),
            at(BeastRider, 5, 3),
            at(Knight, 2, 4),
            at(Knight, 3, 4),
            at(Knight, 4, 4),
        ],
        against_default: SelfPlay {
            wins: 325,
            draws: 17,
            losses: 58,
        },
    },
    // After "Stiv Defense" (Stiv) in the fan remake's sets, `game_types.json` 374, unchanged.
    ComputerTeam {
        id: "thorn-keep",
        formation: &[
            at(Cleric, 5, 0),
            at(FrostGolem, 4, 1),
            at(MudGolem, 5, 1),
            at(FrostGolem, 6, 1),
            at(Knight, 3, 2),
            at(Furgon, 5, 2),
            at(Scout, 7, 2),
            at(Knight, 4, 3),
            at(Knight, 6, 3),
            at(LightningWard, 5, 4),
        ],
        against_default: SelfPlay {
            wins: 206,
            draws: 47,
            losses: 147,
        },
    },
    // Written for Spirecrown: the Golem Ambusher's reach of 4 and 5 behind a line of Knights,
    // under the Stone Golem's armor, and the one team with a Golem Ambusher.
    ComputerTeam {
        id: "siege-line",
        formation: &[
            at(Cleric, 5, 0),
            at(Pyromancer, 3, 1),
            at(GolemAmbusher, 4, 1),
            at(DarkMagicWitch, 5, 1),
            at(Scout, 6, 1),
            at(Pyromancer, 7, 1),
            at(StoneGolem, 5, 2),
            at(Knight, 4, 3),
            at(Knight, 5, 3),
            at(Knight, 6, 3),
        ],
        against_default: SelfPlay {
            wins: 193,
            draws: 25,
            losses: 182,
        },
    },
    // After "AFO Rush" (AFO) in the fan remake's sets, `game_types.json` 37, with the second
    // Scout made a Beast Rider (rule 2.5).
    ComputerTeam {
        id: "drake-rush",
        formation: &[
            at(Cleric, 5, 0),
            at(DragonTyrant, 5, 2),
            at(Scout, 1, 4),
            at(Knight, 2, 4),
            at(MudGolem, 4, 4),
            at(Knight, 5, 4),
            at(DragonspeakerMage, 6, 4),
            at(Knight, 8, 4),
            at(BeastRider, 9, 4),
        ],
        against_default: SelfPlay {
            wins: 248,
            draws: 30,
            losses: 122,
        },
    },
    // After the Legends Turtle example set in the fan remake's sets, `game_types.json` 471,
    // unchanged.
    ComputerTeam {
        id: "granite-shell",
        formation: &[
            at(FrostGolem, 2, 0),
            at(Cleric, 1, 1),
            at(StoneGolem, 2, 1),
            at(PoisonWisp, 1, 2),
            at(MudGolem, 2, 2),
            at(Scout, 3, 2),
            at(BeastRider, 2, 3),
            at(DragonTyrant, 5, 3),
            at(Knight, 5, 4),
        ],
        against_default: SelfPlay {
            wins: 281,
            draws: 26,
            losses: 93,
        },
    },
    // After the Legends Gold (no DSM) example set in the fan remake's sets, `game_types.json`
    // 765, unchanged.
    ComputerTeam {
        id: "wildwood",
        formation: &[
            at(Cleric, 8, 0),
            at(Furgon, 7, 1),
            at(StoneGolem, 8, 1),
            at(FrostGolem, 9, 1),
            at(DragonTyrant, 7, 2),
            at(MudGolem, 8, 2),
            at(Scout, 9, 2),
            at(Knight, 8, 3),
            at(LightningWard, 7, 4),
        ],
        against_default: SelfPlay {
            wins: 72,
            draws: 36,
            losses: 292,
        },
    },
];

/// The teams the level fields, in `COMPUTER_TEAMS`'s order: the simple teams at Beginner and Easy,
/// the teams not measurably weaker than the default team at Normal, and at Hard the third of the
/// teams that scored highest, rounded up, ties going to the earlier team.
pub fn computer_teams(level: Level) -> Vec<&'static ComputerTeam> {
    let teams: &'static [ComputerTeam] = &COMPUTER_TEAMS;
    match level {
        Level::Beginner | Level::Easy => teams.iter().filter(|team| team.is_simple()).collect(),
        Level::Normal => teams
            .iter()
            .filter(|team| team.against_default.z() > MEASURABLY_WEAKER)
            .collect(),
        Level::Hard => {
            let kept = teams.len().div_ceil(3);
            let score = |team: &ComputerTeam| team.against_default.score();
            // A team is kept when fewer than `kept` teams rank above it: a higher score, or the
            // same score earlier in the list.
            teams
                .iter()
                .enumerate()
                .filter(|&(index, team)| {
                    let above = teams.iter().enumerate().filter(|&(other, each)| {
                        score(each) > score(team) || (score(each) == score(team) && other < index)
                    });
                    above.count() < kept
                })
                .map(|(_, team)| team)
                .collect()
        }
    }
}
