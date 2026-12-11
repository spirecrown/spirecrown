//! `abilities`, checked against trying each command at positions of the recorded games.

use spirecrown_engine::{Applied, Refused, apply, is_tile};

use crate::helpers::*;
use crate::opponent_games::replays;

/// Whether the rules accept the command now, with any draw it needs coming out as 0.
fn allowed(state: &GameState, command: &Command) -> bool {
    let done: Result<Applied, Refused> = apply(state, command, &mut || Some(0.0));
    done.is_ok()
}

fn board() -> Vec<Tile> {
    (0..=10)
        .flat_map(|x| (0..=10).map(move |y| tile(x, y)))
        .filter(|each| is_tile(each.x, each.y))
        .collect()
}

/// What trying every command says the unit can do: a move or an aim the rules accept, a special,
/// a turn.
fn tried(state: &GameState, unit: &str) -> (bool, bool, bool, bool) {
    let moves = board()
        .into_iter()
        .any(|to| allowed(state, &mv(unit, to.x, to.y)));
    let attacks = board()
        .into_iter()
        .any(|target| allowed(state, &attack(unit, target.x, target.y)));
    let specials = allowed(state, &special(unit));
    let faces = [N, E, S, W]
        .into_iter()
        .any(|direction| allowed(state, &face(unit, direction)));
    (moves, attacks, specials, faces)
}

/// abilities agrees with trying each command, for every unit of the side to move, at every 20th position of the recorded games
#[test]
fn abilities_agrees_with_trying_each_command_for_every_unit_of_the_side_to_move_at_every_20th_position_of_the_recorded_games()
 {
    let mut checked = 0;
    for (game, played) in replays() {
        for (index, state) in played.sampled.iter().enumerate() {
            for each in state.units.iter().filter(|each| each.side == state.to_move) {
                let unit_id = name(each.id);
                let got = abilities(state, &unit_id);
                assert_eq!(
                    (got.r#move, got.attack, got.special, got.face),
                    tried(state, &unit_id),
                    "{}, position {}, unit {unit_id}",
                    game,
                    index * 20
                );
                checked += 1;
            }
        }
    }
    assert!(checked > 0, "no unit was checked");
}
