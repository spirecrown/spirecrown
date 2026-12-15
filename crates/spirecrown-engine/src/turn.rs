use serde::{Deserialize, Serialize};
#[cfg(feature = "typescript")]
use tsify::Tsify;

use crate::attacks::{aims_at_self, attack, attack_refusal, attackable_tiles, bury, engage};
use crate::board::{find_index, find_unit};
use crate::effects::{end_focus, held_by, holders, is_ready, release, sicken};
use crate::movement::{movable_tiles, move_refusal, move_unit};
use crate::specials::{special, special_refusal};
use crate::types::{
    Acted, Applied, Command, Direction, DrawBy, Focus, FocusKind, GameEvent, GameResult, GameState,
    Refused, RuleError, SIDES, Side, TurnNotes, UnitId, UnitState, UnitType, WinBy,
};
use crate::units::recovery_wait;

/// Rule 9.16: the Furgon's wait after its Enraged Attack.
const EXHAUSTION: i32 = 6;

/// Rule 8.4: 3 passes by each player.
const PASSES_TO_DRAW: i32 = 6;

/// Rule 8.5.
const QUIET_TURNS_TO_DRAW: i32 = 30;

fn finish(state: &mut GameState, result: GameResult, events: &mut Vec<GameEvent>) {
    state.result = Some(result);
    events.push(GameEvent::Result { result });
}

/// Rule 5.19.
fn decay(modifier: f64) -> f64 {
    let next = modifier * 0.9;
    if next.abs() < 2.0 { 0.0 } else { next }
}

/// Rules 8.4 and 8.5.
fn stalemate(state: &GameState) -> Option<GameResult> {
    if state.passes >= PASSES_TO_DRAW {
        return Some(GameResult::Draw { by: DrawBy::Passes });
    }
    if state.quiet_turns >= QUIET_TURNS_TO_DRAW {
        return Some(GameResult::Draw {
            by: DrawBy::NoContact,
        });
    }
    None
}

/// Rules 8.1 to 8.3: a side with no mobile unit left free has lost, and its units leave.
fn judge(state: &mut GameState, events: &mut Vec<GameEvent>) {
    let free = |side: Side| {
        state.units.iter().any(|unit| {
            unit.side == side
                && unit.kind.is_mobile()
                && !held_by(state, unit.id, FocusKind::Paralyze)
        })
    };
    let beaten: Vec<Side> = SIDES.into_iter().filter(|&side| !free(side)).collect();
    match beaten[..] {
        [_, _] => finish(state, GameResult::Draw { by: DrawBy::Units }, events),
        [loser] => {
            bury(state, &units_of(state, loser), loser, events);
            let result = GameResult::Win {
                winner: loser.other(),
                by: WinBy::Units,
            };
            finish(state, result, events);
        }
        _ => {}
    }
}

fn units_of(state: &GameState, side: Side) -> Vec<UnitId> {
    state
        .units
        .iter()
        .filter(|unit| unit.side == side)
        .map(|unit| unit.id)
        .collect()
}

/// Rule 8.7.
fn surrender(state: &mut GameState, side: Side, events: &mut Vec<GameEvent>) {
    bury(state, &units_of(state, side), side, events);
    finish(
        state,
        GameResult::Win {
            winner: side.other(),
            by: WinBy::Surrender,
        },
        events,
    );
}

/// Rule 3.11: a turn passes by itself while its player has no unit that can be commanded.
pub fn pass_idle_turn(state: &mut GameState, events: &mut Vec<GameEvent>) {
    let idle = !state
        .units
        .iter()
        .any(|unit| unit.side == state.to_move && is_ready(state, unit));
    if state.result.is_none() && idle {
        end_turn(state, events);
    }
}

/// Everything the rules place at the end of a turn: waits (rules 6.2 to 6.4, 9.16), the end of
/// rage (9.15), poison (7.11), the blocking modifiers (5.19), and the draws of rules 8.4 and 8.5.
fn end_turn(state: &mut GameState, events: &mut Vec<GameEvent>) {
    let side = state.to_move;
    let acted = state.acted.take();
    let notes = std::mem::take(&mut state.notes);
    for unit in state.units.iter_mut().filter(|each| each.side == side) {
        match &acted {
            Some(acted) if acted.unit == unit.id => {
                unit.wait = if unit.exhausted {
                    EXHAUSTION
                } else {
                    recovery_wait(unit.kind, acted.moved, acted.attacked)
                };
            }
            _ => {
                if unit.wait > 0 && !notes.stunned.contains(&unit.id) {
                    unit.wait -= 1;
                    if unit.wait == 0 {
                        unit.exhausted = false;
                    }
                }
            }
        }
        unit.enraged = false;
    }
    for index in 0..state.units.len() {
        let doses = holders(state, state.units[index].id, FocusKind::Poison);
        let unit = &mut state.units[index];
        sicken(unit, doses, events);
        unit.block_modifier = decay(unit.block_modifier);
    }
    state.passes = if acted.is_some() { 0 } else { state.passes + 1 };
    state.quiet_turns = if notes.contact {
        0
    } else {
        state.quiet_turns + 1
    };
    events.push(GameEvent::TurnEnd { side });

    state.to_move = side.other();
    state.turn += 1;
    state.notes = TurnNotes::default();
    if let Some(draw) = stalemate(state) {
        finish(state, draw, events);
    }
    pass_idle_turn(state, events);
}

/// Rules 3.2, 3.7 and 9.14: refuses a command to a unit that cannot be commanded.
fn command_refusal(state: &GameState, unit: &UnitState) -> Result<(), RuleError> {
    let other_acted = state
        .acted
        .as_ref()
        .is_some_and(|acted| acted.unit != unit.id);
    if unit.side != state.to_move || other_acted {
        return Err(RuleError("3.2"));
    }
    if unit.kind == UnitType::Shrub {
        return Err(RuleError("9.14"));
    }
    if !is_ready(state, unit) {
        return Err(RuleError("3.7"));
    }
    Ok(())
}

/// The rule a command to this unit breaks, if any. Every rule is checked before the command
/// changes anything, so a refusal leaves the state as it was.
fn order_refusal(state: &GameState, unit: &UnitState, order: &Command) -> Result<(), RuleError> {
    command_refusal(state, unit)?;
    match *order {
        Command::Move { to, .. } => move_refusal(state, unit, to),
        Command::Attack { target, .. } => attack_refusal(state, unit, target),
        Command::Special { .. } => special_refusal(state, unit),
        Command::Face { .. } if !unit.kind.is_mobile() => Err(RuleError("3.5")),
        _ => Ok(()),
    }
}

/// Whether the unit can make its special attack now.
pub fn can_special(state: &GameState, id: UnitId) -> Result<bool, RuleError> {
    let unit = find_unit(state, id)?;
    Ok(order_refusal(state, unit, &Command::Special { unit: id }).is_ok())
}

/// What a unit can be commanded to do now, each true when the rules accept at least one such
/// command.
#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub struct Abilities {
    /// A move to one of its movable tiles.
    pub r#move: bool,
    /// Its ordinary attack, aimed at one of its attackable tiles, or at itself.
    pub attack: bool,
    /// Its special attack.
    pub special: bool,
    /// A turn to face another way, which ends the turn (rule 3.4).
    pub face: bool,
}

/// What the unit can be commanded to do now. A screen asks this to offer only the commands that
/// `apply` would accept; it gives the same answers as trying each one, without copying the state.
pub fn abilities(state: &GameState, id: UnitId) -> Result<Abilities, RuleError> {
    let unit = find_unit(state, id)?;
    let allowed =
        |order: Command| state.result.is_none() && order_refusal(state, unit, &order).is_ok();
    let aims = if aims_at_self(state, id)? {
        vec![unit.tile()]
    } else {
        attackable_tiles(state, id)?
    };
    Ok(Abilities {
        r#move: movable_tiles(state, id)?
            .into_iter()
            .any(|to| allowed(Command::Move { unit: id, to })),
        attack: aims
            .into_iter()
            .any(|target| allowed(Command::Attack { unit: id, target })),
        special: allowed(Command::Special { unit: id }),
        face: allowed(Command::Face {
            unit: id,
            direction: unit.facing.unwrap_or(Direction::N),
        }),
    })
}

/// Rule 8.6: renewing the same focus on the same units is not contact.
fn renews(before: Option<&Focus>, after: Option<&Focus>) -> bool {
    let sorted = |focus: &Focus| {
        let mut targets = focus.targets.clone();
        targets.sort();
        targets
    };
    match (before, after) {
        (Some(before), Some(after)) => before.kind == after.kind && sorted(before) == sorted(after),
        _ => false,
    }
}

/// Rules 3.2 to 3.10: a command to a unit. Returns whether the turn is over.
fn command(
    state: &mut GameState,
    order: &Command,
    draw: &mut dyn FnMut() -> Option<f64>,
    events: &mut Vec<GameEvent>,
) -> Result<bool, Refused> {
    let id = match *order {
        Command::Move { unit, .. }
        | Command::Attack { unit, .. }
        | Command::Special { unit }
        | Command::Face { unit, .. } => unit,
        Command::Pass | Command::Surrender { .. } | Command::Timeout => {
            unreachable!("only a command to a unit reaches here")
        }
    };
    let index = find_index(state, id)?;
    let unit = &state.units[index];
    order_refusal(state, unit, order)?;
    let (side, mobile, kind) = (unit.side, unit.kind.is_mobile(), unit.kind);

    let before = unit.focus.clone();
    let acted = state.acted.get_or_insert(Acted {
        unit: id,
        moved: false,
        attacked: false,
    });
    let moved = acted.moved;

    match *order {
        Command::Face { direction, .. } => {
            end_focus(state, index, events);
            state.units[index].facing = Some(direction);
            return Ok(true);
        }
        Command::Move { to, .. } => {
            end_focus(state, index, events);
            state.notes.left_poison = held_by(state, id, FocusKind::Poison);
            release(state, id, &[FocusKind::Barrier, FocusKind::Poison], events);
            move_unit(state, index, to, events);
            if let Some(acted) = state.acted.as_mut() {
                acted.moved = true;
            }
            return Ok(false);
        }
        _ => {}
    }

    if let Some(acted) = state.acted.as_mut() {
        acted.attacked = true;
    }
    engage(state, index, events);
    let reached = match *order {
        Command::Attack { target, .. } => {
            attack(state, index, target, draw, events).ok_or(Refused::NoDraw)?
        }
        _ => special(state, index, events),
    };
    let touched = reached
        .iter()
        .any(|&(each, kind)| each != side && kind != UnitType::Shrub);
    let now = find_unit(state, id).ok();
    let renewed = !moved && renews(before.as_ref(), now.and_then(|unit| unit.focus.as_ref()));
    // Rule 3.10: the unit has died, has begun to focus, has used the Enraged Attack, or can
    // neither move nor turn.
    let enraged_attack = matches!(order, Command::Special { .. }) && kind == UnitType::Furgon;
    let over = now.is_none_or(|unit| unit.focus.is_some()) || enraged_attack || !mobile;
    if touched && !renewed {
        state.notes.contact = true;
    }
    Ok(over)
}

/// Applies one command to a copy of the state. Refuses it with the rule it breaks, or when an
/// attack needs a block draw (rule 5.15) and `roll` gives no number; either way the state given
/// is unchanged. `roll` is called once for each draw, in the order rule 5.15 sets, and never
/// otherwise, so a game is replayed exactly from its commands and the numbers drawn.
pub fn apply(
    state: &GameState,
    order: &Command,
    roll: &mut dyn FnMut() -> Option<f64>,
) -> Result<Applied, Refused> {
    if state.result.is_some() {
        return Err(RuleError("8.1").into());
    }
    let mut next = state.clone();
    let mut events = Vec::new();
    match *order {
        Command::Surrender { side } => surrender(&mut next, side, &mut events),
        Command::Timeout if next.acted.is_none() => {
            let side = next.to_move;
            surrender(&mut next, side, &mut events);
        }
        Command::Timeout | Command::Pass => end_turn(&mut next, &mut events),
        _ => {
            let over = command(&mut next, order, roll, &mut events)?;
            judge(&mut next, &mut events);
            if over && next.result.is_none() {
                end_turn(&mut next, &mut events);
            }
        }
    }
    Ok(Applied {
        state: next,
        events,
    })
}

/// Rules 3.14 to 3.16: the turn's limit in seconds.
pub fn turn_time_limit(state: &GameState) -> i32 {
    if state.turn <= 2 {
        return 300;
    }
    // In floating point, as TypeScript counts, so no edited count can overflow.
    let count = |side: Side| {
        let alive = state
            .units
            .iter()
            .filter(|unit| unit.side == side && unit.kind != UnitType::Shrub);
        (alive.count() as f64).max(1.0)
    };
    let start = f64::from(state.starting_units.north) * f64::from(state.starting_units.south);
    let now = count(Side::North) * count(Side::South);
    if start == 1.0 {
        return 60;
    }
    (120.0 * (now + start - 2.0) / (2.0 * start - 2.0)).floor() as i32
}
