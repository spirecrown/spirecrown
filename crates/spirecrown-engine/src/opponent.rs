use std::cell::{Cell, RefCell};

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
    /// Picks among its plans by a wide softmax and ignores what its units are exposed to.
    Beginner,
    /// Picks among its plans by a narrow softmax.
    Easy,
    /// Plays the best plan for its turn.
    Normal,
    /// Plays the best plan found by searching three turns: its own, the opponent's reply, and its
    /// own next.
    Hard,
}

impl Level {
    /// Every level, weakest first.
    pub const ALL: [Level; 4] = [Level::Beginner, Level::Easy, Level::Normal, Level::Hard];
}

/// How a level plays.
struct Style {
    /// The softmax's temperature among plans, in worth units, or None to play the best plan.
    temperature: Option<f64>,
    /// Whether a plan weighs its units' exposure and the facing that guards against it.
    guards: bool,
    /// How many turns ahead the search looks.
    turns: u32,
}

// Worth units: Easy (15) strays among near-equal plans; Beginner (60) often lets a 100-worth hit go.
const fn style(level: Level) -> Style {
    match level {
        Level::Beginner => Style {
            temperature: Some(60.0),
            guards: false,
            turns: 1,
        },
        Level::Easy => Style {
            temperature: Some(15.0),
            guards: true,
            turns: 1,
        },
        Level::Normal => Style {
            temperature: None,
            guards: true,
            turns: 1,
        },
        Level::Hard => Style {
            temperature: None,
            guards: true,
            turns: 3,
        },
    }
}

/// The block draws every attack is tried with, one from the middle of each fifth of rule 5.15's
/// range, so that each candidate meets the same luck.
const DRAWS: [f64; 5] = [10.0, 30.0, 50.0, 70.0, 90.0];

// The deeper searches go on from only the commands the one-turn search values highest: this many
// for Hard's own first command, and `WIDTH` at every command after, its own and the opponent's.
// Against Normal on the twelve prepared teams, three and two scored 0.738 and two and two 0.623;
// wider filters cost the budget the third turn needs.
const ROOT_WIDTH: usize = 3;
const WIDTH: usize = 2;

/// The most positions Hard's deeper searches try for one command. It is the largest multiple of
/// 5,000 for which Hard's slowest choice over the calibration positions, through the WebAssembly in
/// Node, takes at most 1.8 s when multiplied by six: 2 s on a CPU slowed six times, as row 6 of the
/// roadmap tests pages, less a tenth for headroom. The calibration positions are every 20th
/// position of the recorded games, the opening of every pairing of the default and prepared teams,
/// mirrors included, the default teams face to face in the middle, and every 5th position of
/// twelve games of Hard against Normal, one on each prepared team. Measured on an Apple M4 Max,
/// 2026-12-10, Node 26.15.0, the twenty slowest timed again as their fastest of sixteen runs: the
/// slowest choice, the default teams face to face, took 262 ms (1.57 s slowed six times), and at
/// 35,000 it took 304 ms (1.83 s). A clock asked before every position adds half a percent. A
/// search it stops is thrown away.
pub const SEARCH_NODES: u32 = 30_000;

// Our threats count a tenth: the enemy moves first and can step away, and more slowed Normal's
// wins.
const OFFENSE: f64 = 0.1;

// Worth per tile short of striking range: it settles idle moves and never outweighs a hit.
const PULL: f64 = 2.0;

// A won game scores above every position still in play, and a lost one below them all.
const WIN: f64 = 1_000_000.0;

/// What the deeper searches may still spend on one command, a count of positions and the clock,
/// and the position they search from.
struct Budget<'a> {
    tried: Cell<u32>,
    out_of_time: RefCell<&'a mut dyn FnMut() -> bool>,
    spent: Cell<bool>,
    root: &'a GameState,
}

impl<'a> Budget<'a> {
    fn new(out_of_time: &'a mut dyn FnMut() -> bool, root: &'a GameState) -> Self {
        Budget {
            tried: Cell::new(0),
            out_of_time: RefCell::new(out_of_time),
            spent: Cell::new(false),
            root,
        }
    }

    /// Counts one more position tried, or, once `SEARCH_NODES` are tried or the time is out,
    /// gives false, as it does from then on without asking the clock again.
    fn try_one(&self) -> bool {
        let spent = self.spent.get()
            || self.tried.get() >= SEARCH_NODES
            || (self.out_of_time.borrow_mut())();
        if spent {
            self.spent.set(true);
        } else {
            self.tried.set(self.tried.get() + 1);
        }
        !spent
    }
}

struct Search<'a> {
    side: Side,
    level: Level,
    /// Where the enemy units stood when the turn began, and in a deeper search where those it has
    /// destroyed stood at its root. They cannot move during the turn, so the pull aims at these
    /// tiles, and a kill never leaves the pull aiming farther away.
    targets: Vec<Tile>,
    /// What limits a deeper search, and its root; the one-turn search has no limit and always
    /// finishes.
    budget: Option<&'a Budget<'a>>,
}

/// The search for the side to move. A deeper search's pull also aims where the enemy units it has
/// destroyed stood at its root: otherwise a kill made in its first turn would leave the pull
/// aiming farther away in its last, the same kill put off to the last turn would score better, and
/// Hard would put it off again every turn.
fn search_for<'a>(state: &GameState, level: Level, budget: Option<&'a Budget<'a>>) -> Search<'a> {
    let destroyed = budget
        .into_iter()
        .flat_map(|budget| &budget.root.units)
        .filter(|unit| find_unit(state, unit.id).is_err());
    let targets = state
        .units
        .iter()
        .chain(destroyed)
        .filter(|unit| unit.side != state.to_move && unit.kind != UnitType::Shrub)
        .map(UnitState::tile)
        .collect();
    Search {
        side: state.to_move,
        level,
        targets,
        budget,
    }
}

/// A first command and the expected score of the best plan that starts with it.
#[derive(Clone)]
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
/// exploit. Beginner ignores exposure.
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
            let guard = if style(search.level).guards {
                exposure(state, unit, &enemies)
            } else {
                0.0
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

/// What the command does, or None when the rules refuse it or the search's budget is spent.
fn attempt(
    search: &Search,
    state: &GameState,
    command: &Command,
    roll: &mut dyn FnMut() -> Option<f64>,
) -> Option<Applied> {
    if search.budget.is_some_and(|budget| !budget.try_one()) {
        return None;
    }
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
    let mut ended = attempt(search, state, &face(current), &mut no_draw)?.state;
    let mut chosen = Choice {
        command: face(current),
        value: score(search, &ended),
    };
    if !style(search.level).guards || ended.result.is_some() {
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

/// The positions the command leads to, one for each of the fixed draws, with each count of draws.
/// Draws that leave the same units blocking leave the same position, so they are one outcome; a
/// command that draws nothing has a single outcome. None when the command can't be made.
fn outcomes(
    search: &Search,
    state: &GameState,
    command: &Command,
) -> Option<Vec<(GameState, u32)>> {
    let mut found: Vec<(Vec<UnitId>, GameState, u32)> = Vec::new();
    for draw in DRAWS {
        let mut drew = false;
        let roll = &mut || {
            drew = true;
            Some(draw)
        };
        let applied = attempt(search, state, command, roll)?;
        if !drew {
            return Some(vec![(applied.state, DRAWS.len() as u32)]);
        }
        let blocked: Vec<UnitId> = applied
            .events
            .iter()
            .filter_map(|event| match event {
                GameEvent::Block { unit } => Some(*unit),
                _ => None,
            })
            .collect();
        match found.iter_mut().find(|(key, _, _)| *key == blocked) {
            Some((_, _, count)) => *count += 1,
            None => found.push((blocked, applied.state, 1)),
        }
    }
    Some(
        found
            .into_iter()
            .map(|(_, after, count)| (after, count))
            .collect(),
    )
}

/// The average of `value` over the command's outcomes, or negative infinity when it can't be made.
fn averaged(
    search: &Search,
    state: &GameState,
    command: &Command,
    value: impl Fn(&GameState) -> f64,
) -> f64 {
    let Some(found) = outcomes(search, state, command) else {
        return f64::NEG_INFINITY;
    };
    let total = found.iter().fold(0.0, |sum, (after, count)| {
        sum + *count as f64 * value(after)
    });
    total / DRAWS.len() as f64
}

/// An attack's value, averaged over the fixed draws.
fn attack_value(search: &Search, state: &GameState, command: &Command, id: UnitId) -> f64 {
    averaged(search, state, command, |after| {
        onward(search, state, after, id)
    })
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
            if let Some(after) = attempt(search, state, &command, &mut no_draw) {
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

/// Normal and Hard play the best plan. At equal value they attack before they move, since an
/// attack made first shows its draw before the move is chosen; other ties are drawn by `random`.
/// Beginner and Easy draw a plan by a softmax of its value.
fn pick(found: Vec<Choice>, level: Level, random: &mut dyn FnMut() -> f64) -> Command {
    let top = max_of(found.iter().map(|choice| choice.value));
    let Some(temperature) = style(level).temperature else {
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
    };
    let weights: Vec<f64> = found
        .iter()
        .map(|choice| libm::exp((choice.value - top) / temperature))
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

/// Every first command for the side to move, each with the value of its best plan for the turn:
/// passing, then each unit that can be commanded.
fn turn_choices(search: &Search, state: &GameState) -> Result<Vec<Choice>, RuleError> {
    let units: Vec<&UnitState> = match &state.acted {
        Some(acted) => vec![find_unit(state, acted.unit)?],
        None => state
            .units
            .iter()
            .filter(|unit| unit.side == state.to_move && is_ready(state, unit))
            .collect(),
    };
    let mut found: Vec<Choice> = attempt(search, state, &Command::Pass, &mut no_draw)
        .map(|passed| Choice {
            command: Command::Pass,
            value: score(search, &passed.state),
        })
        .into_iter()
        .collect();
    for unit in units {
        found.extend(unit_choices(search, state, unit));
    }
    Ok(found)
}

/// The `width` choices of highest value, ties in the order given.
fn best_of(mut found: Vec<Choice>, width: usize) -> Vec<Choice> {
    // A stable sort, so that equal values keep their order.
    found.sort_by(|a, b| b.value.total_cmp(&a.value));
    found.truncate(width);
    found
}

/// The side to move's value of the rest of this turn and `turns` − 1 more: at one turn, the best
/// plan for the turn, and otherwise the best of its `WIDTH` most promising first commands,
/// searched on.
fn ahead(parent: &Search, state: &GameState, turns: u32) -> f64 {
    let search = search_for(state, parent.level, parent.budget);
    let found = turn_choices(&search, state).expect("the unit that acted is on the board");
    if turns == 1 {
        return max_of(found.iter().map(|choice| choice.value));
    }
    searched_on(&search, state, found, turns)
}

/// The best of the `WIDTH` most promising choices, each searched on over `turns` turns.
fn searched_on(search: &Search, state: &GameState, found: Vec<Choice>, turns: u32) -> f64 {
    max_of(
        best_of(found, WIDTH)
            .iter()
            .map(|choice| through(search, state, &choice.command, turns)),
    )
}

/// The command's value to the searching side, over `turns` turns from this one: the average over
/// its outcomes of what each leads to.
fn through(search: &Search, state: &GameState, command: &Command, turns: u32) -> f64 {
    averaged(search, state, command, |next| {
        after(search, state, next, turns)
    })
}

/// The value of a command's outcome: a finished game is scored; a turn that has passed to the
/// other side is worth minus what that side makes of its turns, and one that came back by rule
/// 3.11 what this side makes of its next; otherwise the unit that acted goes on, with the best of
/// its `WIDTH` most promising commands.
fn after(search: &Search, before: &GameState, next: &GameState, turns: u32) -> f64 {
    if next.result.is_some() {
        return score(search, next);
    }
    if next.turn != before.turn {
        let value = ahead(search, next, turns - 1);
        return if next.to_move == search.side {
            value
        } else {
            -value
        };
    }
    let acted = next
        .acted
        .as_ref()
        .expect("a turn goes on only after a unit acts");
    let unit = find_unit(next, acted.unit).expect("the unit that acted is on the board");
    searched_on(search, next, unit_choices(search, next, unit), turns)
}

/// The next command for the side to move, at a level. Beginner, Easy, and Normal take the first
/// command of the plan for the rest of the turn that scores best one turn ahead. Hard then
/// searches its `ROOT_WIDTH` most promising first commands two turns ahead, then three: its own
/// turn, the opponent's reply, and its own next, and plays the deepest search that finished. Two
/// limits stop the deeper searches: `SEARCH_NODES` positions, and `out_of_time`, which is asked
/// before each position they try; a search either stops is thrown away. The same state, level,
/// and seed give the same command whenever the clock doesn't run out. The caller asks again after
/// each command, once the draws of an attack are known.
pub fn choose_command(
    state: &GameState,
    level: Level,
    random: &mut dyn FnMut() -> f64,
    out_of_time: &mut dyn FnMut() -> bool,
) -> Result<Command, RuleError> {
    if state.result.is_some() {
        return Err(RuleError("8.1"));
    }
    let mut found = turn_choices(&search_for(state, level, None), state)?;
    let turns = style(level).turns;
    if turns > 1 {
        let budget = Budget::new(out_of_time, state);
        let search = search_for(state, level, Some(&budget));
        let roots = best_of(found.clone(), ROOT_WIDTH);
        for depth in 2..=turns {
            let valued = roots
                .iter()
                .map(|choice| Choice {
                    command: choice.command.clone(),
                    value: through(&search, state, &choice.command, depth),
                })
                .collect();
            if budget.spent.get() {
                break;
            }
            found = valued;
        }
    }
    Ok(pick(found, level, random))
}
