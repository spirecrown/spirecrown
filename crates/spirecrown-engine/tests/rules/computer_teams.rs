//! The computer's prepared teams, the levels that field them, and their self-play record.

use std::collections::HashSet;
use std::thread;

use spirecrown_engine::{
    COMPUTER_TEAMS, ComputerTeam, GameResult, Level, Placement, SelfPlay, computer_teams,
    create_game, validate_team,
};

use crate::helpers::*;
use crate::opponent_games::{GameSetup, Levels, play_out};

const LEVELS: [Level; 3] = [Level::Easy, Level::Normal, Level::Hard];

/// The game pairs each team plays against the default team for its record.
const PAIRS: u32 = 200;

/// The most commands a game of the record is given before it counts as a draw.
const LIMIT: usize = 1000;

fn ids(teams: &[&ComputerTeam]) -> Vec<&'static str> {
    teams.iter().map(|team| team.id).collect()
}

/// The placements by row, then column, so that two formations compare as sets.
fn by_tile(formation: &[Placement]) -> Vec<Placement> {
    let mut sorted = formation.to_vec();
    sorted.sort_by_key(|unit| (unit.y, unit.x));
    sorted
}

/// 1.5, 2.1, 2.2, 2.3, 2.5: every computer team is a legal formation
#[test]
fn r1_5_2_1_2_2_2_3_2_5_every_computer_team_is_a_legal_formation() {
    for team in &COMPUTER_TEAMS {
        assert_eq!(
            validate_team(team.formation),
            Vec::<&str>::new(),
            "{}",
            team.id
        );
        assert!(
            create_game(team.formation, &DEFAULT_TEAM, North).is_ok(),
            "{} as North",
            team.id
        );
        assert!(
            create_game(&DEFAULT_TEAM, team.formation, North).is_ok(),
            "{} as South",
            team.id
        );
    }
}

/// computer teams: there are twelve, with distinct ids of lowercase words joined by hyphens
#[test]
fn computer_teams_there_are_twelve_with_distinct_ids_of_lowercase_words_joined_by_hyphens() {
    assert_eq!(COMPUTER_TEAMS.len(), 12);
    let ids: HashSet<&str> = COMPUTER_TEAMS.iter().map(|team| team.id).collect();
    assert_eq!(ids.len(), COMPUTER_TEAMS.len(), "an id is repeated");
    for id in ids {
        let words = id.split('-');
        assert!(
            words
                .into_iter()
                .all(|word| !word.is_empty() && word.bytes().all(|byte| byte.is_ascii_lowercase())),
            "{id:?} is not lowercase words joined by hyphens"
        );
    }
}

/// computer teams: no two formations are the same, and none is the default team
#[test]
fn computer_teams_no_two_formations_are_the_same_and_none_is_the_default_team() {
    for (index, team) in COMPUTER_TEAMS.iter().enumerate() {
        let formation = by_tile(team.formation);
        assert_ne!(
            formation,
            by_tile(&DEFAULT_TEAM),
            "{} is the default team",
            team.id
        );
        for other in &COMPUTER_TEAMS[index + 1..] {
            assert_ne!(
                formation,
                by_tile(other.formation),
                "{} is {}",
                team.id,
                other.id
            );
        }
    }
}

/// computer teams: each formation is in tile order, as a team's code lists it
// The page fields a prepared team from its code, so a formation in another order would play
// games other than those of its record.
#[test]
fn computer_teams_each_formation_is_in_tile_order_as_a_teams_code_lists_it() {
    for team in &COMPUTER_TEAMS {
        assert_eq!(team.formation, by_tile(team.formation), "{}", team.id);
    }
}

/// computer teams: every unit type of section 9 is in at least one team
#[test]
fn computer_teams_every_unit_type_of_section_9_is_in_at_least_one_team() {
    let missing: Vec<String> = TYPES
        .into_iter()
        .filter(|&kind| {
            !COMPUTER_TEAMS
                .iter()
                .any(|team| team.formation.iter().any(|unit| unit.kind == kind))
        })
        .map(type_name)
        .collect();
    assert!(missing.is_empty(), "in no team: {}", missing.join(", "));
}

/// computer teams: Easy fields exactly the simple teams
#[test]
fn computer_teams_easy_fields_exactly_the_simple_teams() {
    let kinds: HashSet<UnitType> = DEFAULT_TEAM.iter().map(|unit| unit.kind).collect();
    let simple: Vec<&str> = COMPUTER_TEAMS
        .iter()
        .filter(|team| team.formation.iter().all(|unit| kinds.contains(&unit.kind)))
        .map(|team| team.id)
        .collect();
    let easy = ids(&computer_teams(Level::Easy));
    assert_eq!(easy, simple);
    assert_eq!(
        easy,
        ["flank-march", "hexer-wall", "firebrand", "twin-menders"]
    );
}

/// computer teams: Hard fields the third of the teams that scored highest
#[test]
fn computer_teams_hard_fields_the_third_of_the_teams_that_scored_highest() {
    let mut ranked: Vec<&ComputerTeam> = COMPUTER_TEAMS.iter().collect();
    ranked.sort_by(|a, b| {
        b.against_default
            .score()
            .total_cmp(&a.against_default.score())
    });
    let best: HashSet<&str> = ids(&ranked[..COMPUTER_TEAMS.len().div_ceil(3)])
        .into_iter()
        .collect();
    let hard: HashSet<&str> = ids(&computer_teams(Level::Hard)).into_iter().collect();
    assert_eq!(hard, best);
    assert_eq!(
        hard,
        HashSet::from([
            "twin-menders",
            "lance-and-rime",
            "drake-rush",
            "granite-shell"
        ])
    );
}

/// computer teams: Normal fields every team not measurably weaker than the default team
#[test]
fn computer_teams_normal_fields_every_team_not_measurably_weaker_than_the_default_team() {
    let not_weaker: Vec<&str> = COMPUTER_TEAMS
        .iter()
        .filter(|team| team.against_default.z() > -1.96)
        .map(|team| team.id)
        .collect();
    let normal = ids(&computer_teams(Level::Normal));
    assert_eq!(normal, not_weaker);
    let weaker = ["ravager-charge", "twin-spires", "wildwood"];
    let rest: Vec<&str> = COMPUTER_TEAMS
        .iter()
        .map(|team| team.id)
        .filter(|id| !weaker.contains(id))
        .collect();
    assert_eq!(normal, rest);
}

/// computer teams: each level fields at least four teams, in the order of COMPUTER_TEAMS
#[test]
fn computer_teams_each_level_fields_at_least_four_teams_in_the_order_of_computer_teams() {
    for level in LEVELS {
        let fielded = computer_teams(level);
        assert!(fielded.len() >= 4, "{level:?} fields {}", fielded.len());
        let places: Vec<usize> = fielded
            .iter()
            .map(|team| {
                COMPUTER_TEAMS
                    .iter()
                    .position(|each| each.id == team.id)
                    .expect("a fielded team is one of COMPUTER_TEAMS")
            })
            .collect();
        assert!(
            places.windows(2).all(|pair| pair[0] < pair[1]),
            "{level:?}: {places:?}"
        );
    }
}

/// computer teams: a score counts a draw as half a win, and z is 2 √n (score − ½)
#[test]
fn computer_teams_a_score_counts_a_draw_as_half_a_win_and_z_is_2_root_n_score_minus_half() {
    let record = SelfPlay {
        wins: 3,
        draws: 2,
        losses: 5,
    };
    assert_eq!(record.games(), 10);
    assert_eq!(record.score(), 0.4);
    assert!(
        (record.z() - -0.2 * 10f64.sqrt()).abs() < 1e-12,
        "{}",
        record.z()
    );
    let even = SelfPlay {
        wins: 5,
        draws: 0,
        losses: 5,
    };
    assert_eq!(even.z(), 0.0);
}

/// computer teams: every record is 400 games
#[test]
fn computer_teams_every_record_is_400_games() {
    for team in &COMPUTER_TEAMS {
        assert_eq!(team.against_default.games(), 400, "{}", team.id);
    }
}

/// The team's record from its 200 pairs of games against the default team, both sides at Hard.
fn measure(team: &ComputerTeam) -> SelfPlay {
    let mut record = SelfPlay {
        wins: 0,
        draws: 0,
        losses: 0,
    };
    for pair in 0..PAIRS {
        let side = if pair % 2 == 0 { North } else { South };
        let (north, south) = if side == North {
            (team.formation, &DEFAULT_TEAM[..])
        } else {
            (&DEFAULT_TEAM[..], team.formation)
        };
        for first in [side, side.other()] {
            let setup = GameSetup {
                north: north.to_vec(),
                south: south.to_vec(),
                first,
            };
            let levels = Levels {
                north: Level::Hard,
                south: Level::Hard,
            };
            match play_out(&setup, &levels, pair + 1, LIMIT).last.result {
                Some(GameResult::Win { winner, .. }) if winner == side => record.wins += 1,
                Some(GameResult::Win { .. }) => record.losses += 1,
                _ => record.draws += 1,
            }
        }
    }
    record
}

/// computer teams: each team's record is what 200 game pairs against the default team give
#[test]
#[ignore = "it plays 4,800 games; run it with --release after a change to the opponent"]
fn computer_teams_each_teams_record_is_what_200_game_pairs_against_the_default_team_give() {
    let measured: Vec<SelfPlay> = thread::scope(|scope| {
        let handles: Vec<_> = COMPUTER_TEAMS
            .iter()
            .map(|team| scope.spawn(|| measure(team)))
            .collect();
        handles
            .into_iter()
            .map(|handle| {
                handle
                    .join()
                    .expect("a team's games play without panicking")
            })
            .collect()
    });
    let kept: Vec<SelfPlay> = COMPUTER_TEAMS
        .iter()
        .map(|team| team.against_default)
        .collect();
    if measured != kept {
        let mut report = String::from("The records in src/computer_teams.rs, as measured:\n\n");
        for (
            team,
            SelfPlay {
                wins,
                draws,
                losses,
            },
        ) in COMPUTER_TEAMS.iter().zip(&measured)
        {
            report += &format!(
                "SelfPlay {{ wins: {wins}, draws: {draws}, losses: {losses} }}, // {}\n",
                team.id
            );
        }
        report += "\n| id | Wins | Draws | Losses | Score | z |\n|---|---|---|---|---|---|\n";
        for (team, record) in COMPUTER_TEAMS.iter().zip(&measured) {
            report += &format!(
                "| `{}` | {} | {} | {} | {:.3} | {:.2} |\n",
                team.id,
                record.wins,
                record.draws,
                record.losses,
                record.score(),
                record.z()
            );
        }
        panic!("{report}");
    }
}
