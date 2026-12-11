//! Section 8, how a game ends: the Rust form of `engine/tests/endings.test.ts`.

use serde_json::json;
use spirecrown_engine::{DrawBy, GameResult, WinBy};

use crate::helpers::*;

const NO_CONTACT: GameResult = GameResult::Draw {
    by: DrawBy::NoContact,
};

const NORTH_WINS_BY_UNITS: GameResult = GameResult::Win {
    winner: North,
    by: WinBy::Units,
};

/// Whole turns in which the side to move walks n1 or s1 one tile sideways and passes.
fn shuffle(state: &GameState, turns: usize) -> GameState {
    let mut current = state.clone();
    for _ in 0..turns {
        let mover = if current.to_move == North { "n1" } else { "s1" };
        let (x, y) = {
            let found = unit(&current, mover);
            (found.x, found.y)
        };
        current = play(&current, [mv(mover, if x == 5 { 6 } else { 5 }, y), PASS]);
    }
    current
}

fn passes(state: &GameState, turns: usize) -> GameState {
    play(state, passes_of(turns))
}

/// North's knight n1 behind south's last mobile unit s1, with a south ward s2 looking on.
fn last_stand() -> GameState {
    arena(
        [p(Knight, 5, 4)],
        [
            p(Knight, 5, 5).with(json!({ "facing": "S", "hp": 1 })),
            p(LightningWard, 2, 8),
        ],
    )
}

/// 8.1: a player wins when every mobile unit of the opponent is destroyed
#[test]
fn r8_1_a_player_wins_when_every_mobile_unit_of_the_opponent_is_destroyed() {
    let done = applied(&last_stand(), &attack("n1", 5, 5));
    assert_eq!(done.state.result, Some(NORTH_WINS_BY_UNITS));
    assert!(done.events.contains(&GameEvent::Result {
        result: NORTH_WINS_BY_UNITS
    }));
}

/// 8.1: a player wins when every mobile unit of the opponent is paralyzed
#[test]
fn r8_1_a_player_wins_when_every_mobile_unit_of_the_opponent_is_paralyzed() {
    let state = arena(
        [p(FrostGolem, 5, 4)],
        [p(Knight, 5, 6), p(BarrierWard, 2, 8)],
    );
    let after = play(&state, [attack("n1", 5, 6)]);
    assert_eq!(after.result, Some(NORTH_WINS_BY_UNITS));
}

/// 8.1: a player wins when the opponent's mobile units are each destroyed or paralyzed
#[test]
fn r8_1_a_player_wins_when_the_opponents_mobile_units_are_each_destroyed_or_paralyzed() {
    let state = arena(
        [p(FrostGolem, 5, 4), p(Knight, 8, 4)],
        [
            p(Knight, 5, 6),
            p(Knight, 8, 5).with(json!({ "facing": "S", "hp": 1 })),
        ],
    );
    let held = play(&state, [attack("n1", 5, 6), PASS]);
    assert_matches(&held, json!({ "toMove": "north", "result": null }));
    assert_eq!(
        play(&held, [attack("n2", 8, 5)]).result,
        Some(NORTH_WINS_BY_UNITS)
    );
}

/// 8.1: no command is taken once the game has ended
#[test]
fn r8_1_no_command_is_taken_once_the_game_has_ended() {
    let over = play(&last_stand(), [attack("n1", 5, 5)]);
    expect_refused(try_apply(&over, &PASS), "8.1");
    expect_refused(try_apply(&over, &mv("n1", 5, 3)), "8.1");
    expect_refused(try_apply(&over, &surrender(South)), "8.1");
}

/// 8.2: the check is made after every command, and the loser's units leave the board
#[test]
fn r8_2_the_check_is_made_after_every_command_and_the_losers_units_leave_the_board() {
    let over = play(&last_stand(), [attack("n1", 5, 5)]);
    assert!(over.result.is_some());
    assert_eq!(unit_ids(&over), ["n1"]);
}

/// 8.3: the game is a draw when the last mobile units of both teams fall together
#[test]
fn r8_3_the_game_is_a_draw_when_the_last_mobile_units_of_both_teams_fall_together() {
    let state = arena(
        [p(Assassin, 5, 4).with(json!({ "hp": 4 }))],
        [p(Knight, 5, 5)],
    );
    assert_eq!(
        play(&state, [special("n1")]).result,
        Some(GameResult::Draw { by: DrawBy::Units })
    );
}

/// 8.3: a unit that destroys itself and the last enemy draws the game
// The fire does 15 to the Pyromancer itself and 15 × 75 / 100 = 11.25, so 11, to the knight.
#[test]
fn r8_3_a_unit_that_destroys_itself_and_the_last_enemy_draws_the_game() {
    let state = arena_first(
        [p(Pyromancer, 5, 4).with(json!({ "hp": 15 }))],
        [p(Knight, 5, 5).with(json!({ "hp": 11 }))],
        South,
    );
    assert_eq!(
        play(&state, [PASS, attack("n1", 5, 4)]).result,
        Some(GameResult::Draw { by: DrawBy::Units })
    );
}

/// 8.4: the game is a draw when both players pass 3 times each in a row
#[test]
fn r8_4_the_game_is_a_draw_when_both_players_pass_3_times_each_in_a_row() {
    let state = arena([p(Knight, 5, 1)], [p(Knight, 5, 9)]);
    assert_eq!(passes(&state, 5).result, None);
    assert_eq!(
        passes(&state, 6).result,
        Some(GameResult::Draw { by: DrawBy::Passes })
    );
}

/// 8.4: a turn with a move in it breaks the run of passes
#[test]
fn r8_4_a_turn_with_a_move_in_it_breaks_the_run_of_passes() {
    let state = arena([p(Knight, 5, 1)], [p(Knight, 5, 9)]);
    let sixth = play(&passes(&state, 5), [mv("s1", 6, 9), PASS]);
    assert_matches(&sixth, json!({ "turn": 7, "result": null }));
}

/// 8.5: the game is a draw after 30 turns in a row with no contact
#[test]
fn r8_5_the_game_is_a_draw_after_30_turns_in_a_row_with_no_contact() {
    let state = arena([p(Knight, 5, 1)], [p(Knight, 5, 9)]);
    assert_eq!(shuffle(&state, 29).result, None);
    assert_eq!(shuffle(&state, 30).result, Some(NO_CONTACT));
}

/// 8.5: contact starts the count of 30 turns again
#[test]
fn r8_5_contact_starts_the_count_of_30_turns_again() {
    let state = arena(
        [p(Knight, 5, 1), p(Knight, 5, 4)],
        [
            p(Knight, 5, 9),
            p(Knight, 5, 5).with(json!({ "facing": "S" })),
        ],
    );
    let second = play(&state, [attack("n2", 5, 5), PASS]);
    assert_eq!(unit(&second, "s2").hp, 33);
    assert_eq!(shuffle(&second, 29).result, None);
    assert_eq!(shuffle(&second, 30).result, Some(NO_CONTACT));
}

/// 8.6: an attack on one's own unit is not contact
#[test]
fn r8_6_an_attack_on_ones_own_unit_is_not_contact() {
    let state = arena(
        [p(Knight, 5, 1), p(Knight, 5, 4), p(Cleric, 5, 5)],
        [p(Knight, 5, 9)],
    );
    let second = play(&state, [attack("n2", 5, 5), PASS]);
    assert_eq!(unit(&second, "n3").hp, 2);
    assert_eq!(shuffle(&second, 28).result, None);
    assert_eq!(shuffle(&second, 29).result, Some(NO_CONTACT));
}

/// 8.6: an attack on a Shrub is not contact
#[test]
fn r8_6_an_attack_on_a_shrub_is_not_contact() {
    let state = arena_first(
        [p(Knight, 5, 1), p(Knight, 5, 3)],
        [p(Knight, 5, 9), p(Furgon, 5, 6)],
        South,
    );
    let third = play(&state, [attack("s2", 5, 5), PASS, attack("n2", 5, 4), PASS]);
    assert_eq!(shrub_tiles(&third).len(), 3);
    assert_eq!(shuffle(&third, 27).result, None);
    assert_eq!(shuffle(&third, 28).result, Some(NO_CONTACT));
}

/// 8.7: a player who surrenders loses, and every unit of that player is destroyed
#[test]
fn r8_7_a_player_who_surrenders_loses_and_every_unit_of_that_player_is_destroyed() {
    let state = arena([p(Knight, 5, 1)], [p(Knight, 5, 9)]);
    let done = applied(&state, &surrender(North));
    let result = GameResult::Win {
        winner: South,
        by: WinBy::Surrender,
    };
    assert_eq!(done.state.result, Some(result));
    assert_eq!(unit_ids(&done.state), ["s1"]);
    assert!(done.events.contains(&GameEvent::Result { result }));
}

/// 8.7: a player may surrender on the other player's turn
#[test]
fn r8_7_a_player_may_surrender_on_the_other_players_turn() {
    let state = arena([p(Knight, 5, 1)], [p(Knight, 5, 9)]);
    let after = play(&state, [surrender(South)]);
    assert_eq!(
        after.result,
        Some(GameResult::Win {
            winner: North,
            by: WinBy::Surrender
        })
    );
}

/// 8.8: a player who leaves loses: a timeout ends the turn, and the next one, with no command, surrenders
#[test]
fn r8_8_a_player_who_leaves_loses_to_two_timeouts_in_a_row() {
    let state = arena(
        [p(Knight, 5, 1), north_spare()],
        [p(Knight, 5, 9), south_spare()],
    );
    let ended = play(&state, [mv("n1", 5, 2), TIMEOUT]);
    assert_eq!(ended.to_move, South);
    assert_eq!(ended.result, None);

    let left = play(&ended, [PASS, TIMEOUT]);
    assert_eq!(
        left.result,
        Some(GameResult::Win {
            winner: South,
            by: WinBy::Surrender
        })
    );
    assert!(left.units.iter().all(|each| each.side == South));
}

/// 8.6: a caster that moves and casts the same focus again makes contact
#[test]
fn r8_6_a_caster_that_moves_and_casts_the_same_focus_again_makes_contact() {
    let state = arena(
        [p(Enchantress, 5, 4), north_spare()],
        [p(Knight, 5, 6), south_spare()],
    );
    let held = play(&state, [attack("n1", 5, 4), PASS]);
    let ready = patched(&held, json!({ "n1": { "wait": 0 } }));
    let moved = play(&ready, [mv("n1", 6, 5), attack("n1", 6, 5)]);
    assert_eq!(moved.quiet_turns, 0);
}

/// 8.6: a knight's attack on a ward that is not focusing is not contact
#[test]
fn r8_6_a_knights_attack_on_a_ward_that_is_not_focusing_is_not_contact() {
    let state = arena(
        [p(Knight, 5, 4), north_spare()],
        [p(LightningWard, 5, 5), south_spare()],
    );
    // The knight could still move, so it passes to end its turn.
    assert_eq!(play(&state, [attack("n1", 5, 5), PASS]).quiet_turns, 1);
}
