use serde::{Deserialize, Serialize};
#[cfg(feature = "typescript")]
use tsify::Tsify;

use crate::attacks::{aims_at_self, attack_barred, attackable_tiles, damage, forecast, hit_chance};
use crate::board::{DIRECTIONS, distance, find_index, find_unit};
use crate::effects::is_ready;
use crate::movement::movable_tiles;
use crate::turn::{apply, can_special};
use crate::types::{
    Applied, Command, Direction, FocusKind, GameEvent, GameResult, GameState, RuleError, Side,
    Tile, UnitId, UnitState, UnitType,
};
use crate::units::{Aim, Area};

#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Easy,
    Normal,
    Hard,
}

/// The block draws every attack is tried with, one from the middle of each fifth of rule 5.15's
/// range, so that each candidate meets the same luck.
const DRAWS: [f64; 5] = [10.0, 30.0, 50.0, 70.0, 90.0];

// Worth units: Normal (15) strays among near-equal plans; Easy (60) often lets a 100-worth hit go.
fn temperature(level: Level) -> f64 {
    if level == Level::Easy { 60.0 } else { 15.0 }
}

// Our threats count a tenth: the enemy moves first and can step away, and more slowed Hard's wins.
const OFFENSE: f64 = 0.1;

// Worth per tile short of striking range: it settles idle moves and never outweighs a hit.
const PULL: f64 = 2.0;

// A won game scores above every position still in play, and a lost one below them all.
const WIN: f64 = 1_000_000.0;

struct Search {
    side: Side,
    level: Level,
    /// Where the enemy units stood when the search began. They cannot move during the turn, so
    /// the pull aims at these tiles, and a kill never leaves the pull aiming farther away.
    targets: Vec<Tile>,
}

/// A first command and the expected score of the best plan that starts with it.
struct Choice {
    command: Command,
    value: f64,
}

/// The largest value, or negative infinity for none, as JavaScript's `Math.max(...values)`.
fn max_of(values: impl IntoIterator<Item = f64>) -> f64 {
    values.into_iter().fold(
        f64::NEG_INFINITY,
        |top, value| if value > top { value } else { top },
    )
}

/// A unit type's value, from the stats table: Hit Points times Power, Armor, half the Block, and
/// 10, over Recovery plus 1, so a unit that acts more often is worth more. A Shrub is worth 0.
pub fn worth(kind: UnitType) -> f64 {
    let stats = kind.stats();
    let (hp, power, armor) = (stats.hp as f64, stats.power as f64, stats.armor as f64);
    hp * (power + armor + stats.blocking as f64 / 2.0 + 10.0) / (stats.recovery as f64 + 1.0)
}

/// Worth scaled from half, at no Hit Points, to all of it at full health.
fn material(kind: UnitType, hp: i32) -> f64 {
    let full = kind.stats().hp;
    if full == 0 {
        0.0
    } else {
        worth(kind) * (1.0 + hp as f64 / full as f64) / 2.0
    }
}

/// The material a unit loses to a hit of this much damage, all of it if the hit destroys it.
fn loss(unit: &UnitState, amount: i32) -> f64 {
    let left = if unit.hp > amount {
        material(unit.kind, unit.hp - amount)
    } else {
        0.0
    };
    material(unit.kind, unit.hp) - left
}

/// How far from its own tile a unit's ordinary attack can touch, by section 9's attacks table.
fn reach(kind: UnitType) -> i32 {
    let Some(attack) = kind.attack() else {
        return 0;
    };
    let aimed = match attack.aim {
        Aim::Itself => 0,
        Aim::Line => 1,
        Aim::Within { most, .. } => most,
    };
    match attack.area {
        Area::Cross => aimed + 1,
        Area::Around { reach } | Area::Star { reach } => reach,
        Area::Line { length } => length,
        _ => aimed,
    }
}

/// How many tiles the target stands beyond what the attacker could strike next turn.
fn gap(attacker: &UnitState, target: Tile) -> i32 {
    distance(attacker.tile(), target) - attacker.kind.stats().movement - reach(attacker.kind)
}

fn in_reach(attacker: &UnitState, target: &UnitState) -> bool {
    gap(attacker, target.tile()) <= 0
}

/// Whether the unit can deal damage on its side's next turn.
fn can_strike(state: &GameState, unit: &UnitState) -> bool {
    unit.kind.deals_damage() && is_ready(state, unit)
}

/// The expected material the attacker's ordinary attack would take from the target, from here.
fn threat(state: &GameState, attacker: &UnitState, target: &UnitState) -> f64 {
    let found = "the attacker and target stand on the board";
    let chance = hit_chance(state, attacker.id, target.id).expect(found) as f64 / 100.0;
    chance * loss(target, damage(state, attacker.id, target.id).expect(found))
}

/// The enemies of a side that the searches weigh: every unit of the other side but its Shrubs.
fn enemies_of(state: &GameState, side: Side) -> Vec<usize> {
    let enemy = |unit: &UnitState| unit.side != side && unit.kind != UnitType::Shrub;
    (0..state.units.len())
        .filter(|&index| enemy(&state.units[index]))
        .collect()
}

/// The expected material the most dangerous enemy that can strike next turn could take.
fn exposure(state: &GameState, unit: &UnitState, enemies: &[usize]) -> f64 {
    let dangers = enemies
        .iter()
        .map(|&index| &state.units[index])
        .filter(|enemy| can_strike(state, enemy) && in_reach(enemy, unit));
    dangers
        .map(|enemy| threat(state, enemy, unit))
        .fold(0.0, |top, value| if value > top { value } else { top })
}

/// What the unit threatens: the most it could take from an enemy in reach once it is ready, or,
/// for a unit that deals damage with no enemy in reach, a small pull toward striking range of one.
fn pressure(state: &GameState, unit: &UnitState, enemies: &[usize], targets: &[Tile]) -> f64 {
    if !unit.kind.deals_damage() {
        return 0.0;
    }
    let near: Vec<&UnitState> = enemies
        .iter()
        .map(|&index| &state.units[index])
        .filter(|enemy| in_reach(unit, enemy))
        .collect();
    if near.is_empty() {
        let closest = targets.iter().map(|&target| gap(unit, target)).min();
        let short = closest.map_or(f64::INFINITY, |gap| gap.max(0) as f64);
        return -PULL * short;
    }
    if !is_ready(state, unit) {
        return 0.0;
    }
    OFFENSE * max_of(near.iter().map(|enemy| threat(state, unit, enemy)))
}

/// The position at a turn's end from the searching side's view: material on each side, what its
/// units threaten, and less the exposure of its units, which the other side moves next to
/// exploit. Easy ignores exposure.
fn score(search: &Search, state: &GameState) -> f64 {
    if let Some(GameResult::Win { winner, .. }) = state.result {
        return if winner == search.side { WIN } else { -WIN };
    }
    let enemies = enemies_of(state, search.side);
    let mut balance = 0.0;
    let mut standing = 0.0;
    for unit in &state.units {
        let value = material(unit.kind, unit.hp);
        if unit.side == search.side {
            let guard = if search.level == Level::Easy {
                0.0
            } else {
                exposure(state, unit, &enemies)
            };
            balance += value;
            standing += pressure(state, unit, &enemies, &search.targets) - guard;
        } else {
            balance -= value;
        }
    }
    // A draw gives up the material lead or deficit and nothing else, so only material decides
    // between drawing and playing on.
    if state.result.is_some() {
        standing
    } else {
        balance + standing
    }
}

/// The roll for a move, a turn, or a pass, which draw nothing.
fn no_draw() -> Option<f64> {
    None
}

/// What the command does, or None when the rules refuse it.
fn attempt(
    state: &GameState,
    command: &Command,
    roll: &mut dyn FnMut() -> Option<f64>,
) -> Option<Applied> {
    apply(state, command, roll).ok()
}

/// The best the unit that has acted can still do this turn. It can always face, which ends the
/// turn as passing would, so passing is not tried again.
fn best(search: &Search, state: &GameState, id: UnitId) -> f64 {
    let unit = find_unit(state, id).expect("the unit that acted is on the board");
    max_of(
        unit_choices(search, state, unit)
            .into_iter()
            .map(|choice| choice.value),
    )
}

/// A finished turn is scored; otherwise the unit that acted goes on with its best plan.
fn onward(search: &Search, before: &GameState, after: &GameState, id: UnitId) -> f64 {
    let over = after.result.is_some() || after.turn != before.turn;
    if over {
        score(search, after)
    } else {
        best(search, after, id)
    }
}

/// Facing ends the turn and changes nothing but the unit's own exposure, so the other three ways
/// are tried on the same position, each scored by how much that exposure changes.
fn facing(search: &Search, state: &GameState, unit: &UnitState) -> Option<Choice> {
    let face = |direction: Direction| Command::Face {
        unit: unit.id,
        direction,
    };
    let current = unit.facing.unwrap_or(Direction::N);
    let mut ended = attempt(state, &face(current), &mut no_draw)?.state;
    let mut chosen = Choice {
        command: face(current),
        value: score(search, &ended),
    };
    if search.level == Level::Easy || ended.result.is_some() {
        return Some(chosen);
    }
    let held = find_index(&ended, unit.id).expect("a unit that faced is on the board");
    let enemies = enemies_of(&ended, unit.side);
    let base = chosen.value + exposure(&ended, &ended.units[held], &enemies);
    for direction in DIRECTIONS.into_iter().filter(|&way| way != current) {
        ended.units[held].facing = Some(direction);
        let value = base - exposure(&ended, &ended.units[held], &enemies);
        if value > chosen.value {
            chosen = Choice {
                command: face(direction),
                value,
            };
        }
    }
    Some(chosen)
}

/// An attack's value, averaged over the fixed draws. Draws that leave the same units blocking
/// leave the same position, so each distinct outcome is searched once.
fn attack_value(search: &Search, state: &GameState, command: &Command, id: UnitId) -> f64 {
    let mut outcomes: Vec<(Vec<UnitId>, GameState, u32)> = Vec::new();
    for draw in DRAWS {
        let Some(applied) = attempt(state, command, &mut || Some(draw)) else {
            return f64::NEG_INFINITY;
        };
        let blocked: Vec<UnitId> = applied
            .events
            .iter()
            .filter_map(|event| match event {
                GameEvent::Block { unit } => Some(*unit),
                _ => None,
            })
            .collect();
        match outcomes.iter_mut().find(|(key, _, _)| *key == blocked) {
            Some((_, _, count)) => *count += 1,
            None => outcomes.push((blocked, applied.state, 1)),
        }
    }
    let total = outcomes.iter().fold(0.0, |sum, (_, after, count)| {
        sum + *count as f64 * onward(search, state, after, id)
    });
    total / DRAWS.len() as f64
}

/// Whether an attack aimed here could change the score: it reaches an enemy, heals a friend, or
/// shields one with a Barrier or Armor. The rest only waste the unit's attack.
fn useful(state: &GameState, unit: &UnitState, target: Tile) -> bool {
    let focus = unit.kind.attack().and_then(|attack| attack.focus);
    let shields = matches!(focus, Some(FocusKind::Barrier | FocusKind::Armor));
    let forecasts = forecast(state, unit.id, target).expect("the unit stands on the board");
    forecasts.iter().any(|each| {
        let reached = find_unit(state, each.unit).expect("a forecast names units on the board");
        if reached.side != unit.side {
            return reached.kind != UnitType::Shrub;
        }
        each.heal > 0 || shields
    })
}

/// Every first command for the unit (rule 3.3), each with the value of its best plan.
fn unit_choices(search: &Search, state: &GameState, unit: &UnitState) -> Vec<Choice> {
    let mut found = Vec::new();
    if unit.kind.is_mobile() {
        found.extend(facing(search, state, unit));
    }
    let mut add = |command: Command, value: f64| {
        if value > f64::NEG_INFINITY {
            found.push(Choice { command, value });
        }
    };
    let on_board = "the unit stands on the board";
    if !state.acted.as_ref().is_some_and(|acted| acted.moved) {
        for to in movable_tiles(state, unit.id).expect(on_board) {
            let command = Command::Move { unit: unit.id, to };
            if let Some(after) = attempt(state, &command, &mut no_draw) {
                let value = onward(search, state, &after.state, unit.id);
                add(command, value);
            }
        }
    }
    if attack_barred(state, unit).is_none() {
        let aims = if aims_at_self(state, unit.id).expect(on_board) {
            vec![unit.tile()]
        } else {
            attackable_tiles(state, unit.id).expect(on_board)
        };
        for target in aims.into_iter().filter(|&aim| useful(state, unit, aim)) {
            let command = Command::Attack {
                unit: unit.id,
                target,
            };
            let value = attack_value(search, state, &command, unit.id);
            add(command, value);
        }
        if can_special(state, unit.id).expect(on_board) {
            let command = Command::Special { unit: unit.id };
            let value = attack_value(search, state, &command, unit.id);
            add(command, value);
        }
    }
    found
}

/// Hard plays the best plan. At equal value it attacks before it moves, since an attack made
/// first shows its draw before the move is chosen; other ties are drawn by `random`.
fn pick(found: Vec<Choice>, level: Level, random: &mut dyn FnMut() -> f64) -> Command {
    let top = max_of(found.iter().map(|choice| choice.value));
    if level == Level::Hard {
        let tied: Vec<&Choice> = found.iter().filter(|choice| choice.value == top).collect();
        let attacks: Vec<&Choice> = tied
            .iter()
            .copied()
            .filter(|choice| {
                matches!(
                    choice.command,
                    Command::Attack { .. } | Command::Special { .. }
                )
            })
            .collect();
        let pool = if attacks.is_empty() { tied } else { attacks };
        let index = (random() * pool.len() as f64).floor() as usize;
        return pool
            .get(index)
            .map_or(Command::Pass, |choice| choice.command.clone());
    }
    let weights: Vec<f64> = found
        .iter()
        .map(|choice| libm::exp((choice.value - top) / temperature(level)))
        .collect();
    let mut left = random() * weights.iter().fold(0.0, |sum, weight| sum + weight);
    let index = weights.iter().position(|weight| {
        left -= weight;
        left < 0.0
    });
    // JavaScript's `found.at(-1)`: when no weight is reached, the last choice.
    let chosen = match index {
        Some(index) => found.get(index),
        None => found.last(),
    };
    chosen.map_or(Command::Pass, |choice| choice.command.clone())
}

/// The next command for the side to move: the first command of the plan for the rest of its turn
/// that scores best one turn ahead. The caller asks again after each command, once the draws of
/// an attack are known.
pub fn choose_command(
    state: &GameState,
    level: Level,
    random: &mut dyn FnMut() -> f64,
) -> Result<Command, RuleError> {
    if state.result.is_some() {
        return Err(RuleError("8.1"));
    }
    let targets = state
        .units
        .iter()
        .filter(|unit| unit.side != state.to_move && unit.kind != UnitType::Shrub)
        .map(UnitState::tile)
        .collect();
    let search = Search {
        side: state.to_move,
        level,
        targets,
    };
    let units: Vec<&UnitState> = match &state.acted {
        Some(acted) => vec![find_unit(state, acted.unit)?],
        None => state
            .units
            .iter()
            .filter(|unit| unit.side == state.to_move && is_ready(state, unit))
            .collect(),
    };
    let passed = apply(state, &Command::Pass, &mut no_draw)
        .expect("a game still in play can always pass")
        .state;
    let mut found = vec![Choice {
        command: Command::Pass,
        value: score(&search, &passed),
    }];
    for unit in units {
        found.extend(unit_choices(&search, state, unit));
    }
    Ok(pick(found, level, random))
}
