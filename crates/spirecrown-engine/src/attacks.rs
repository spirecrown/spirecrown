use serde::{Deserialize, Serialize};
#[cfg(feature = "typescript")]
use tsify::Tsify;

use crate::board::{
    DIRECTIONS, facing_toward, find_unit, headings, neighbors, occupants, on_board, ray,
    sight_line, tiles_within, unit_at,
};
use crate::effects::{
    POISON, announce_ended, armor_of, attack_power, can_block, end_focus, held_by, release, sicken,
};
use crate::types::{
    AttackKind, Direction, FocusKind, GameEvent, GameState, RuleError, Side, Tile, UnitId,
    UnitState, UnitType, js_round,
};
use crate::units::{Aim, Area, new_unit};

/// A unit an attack reached, as far as the turn's bookkeeping needs it: its side and type.
pub type Reached = (Side, UnitType);

const ALL_FOCI: [FocusKind; 4] = [
    FocusKind::Paralyze,
    FocusKind::Poison,
    FocusKind::Barrier,
    FocusKind::Armor,
];

fn opposite(direction: Direction) -> Direction {
    match direction {
        Direction::N => Direction::S,
        Direction::E => Direction::W,
        Direction::S => Direction::N,
        Direction::W => Direction::E,
    }
}

/// Where a blockable attack comes from, as the target sees it. Wards see every way alike.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Approach {
    Front,
    Side,
    Back,
    Around,
}

/// One unit's share of an attack, worked out before any of it is applied (rule 5.10).
pub struct Blow {
    /// The unit's index in the state's units.
    pub unit: usize,
    pub damage: i32,
    pub blocked: bool,
    /// Present for blockable attacks, which move the blocking modifier (rule 5.18).
    approach: Option<Approach>,
}

impl Blow {
    pub fn plain(unit: usize, damage: i32) -> Blow {
        Blow {
            unit,
            damage,
            blocked: false,
            approach: None,
        }
    }
}

/// Rule 5.1: the tiles the unit's ordinary attack can be aimed at.
pub fn attackable_tiles(state: &GameState, id: UnitId) -> Result<Vec<Tile>, RuleError> {
    let unit = find_unit(state, id)?;
    Ok(
        match unit.kind.attack().map_or(Aim::Itself, |attack| attack.aim) {
            Aim::Itself => Vec::new(),
            Aim::Line => neighbors(unit.tile()).collect(),
            Aim::Within { least, most } => tiles_within(unit.tile(), least, most),
        },
    )
}

/// Section 9's attacks table: the tiles an attack aimed at `aimed` covers, nearest first.
fn area_tiles(state: &GameState, attacker: &UnitState, aimed: Tile) -> Vec<Tile> {
    let Some(attack) = attacker.kind.attack() else {
        return Vec::new();
    };
    let from = attacker.tile();
    match attack.area {
        Area::Tile => vec![aimed],
        Area::Cross => std::iter::once(aimed).chain(neighbors(aimed)).collect(),
        Area::Around { reach } => tiles_within(from, 1, reach),
        Area::Star { reach } => DIRECTIONS
            .into_iter()
            .flat_map(|way| ray(from, way, reach))
            .collect(),
        Area::Line { length } => headings(from, aimed)
            .iter()
            .flat_map(|&way| ray(from, way, length))
            .collect(),
        Area::Sight => sight_line(from, aimed),
        Area::Team => state
            .units
            .iter()
            .filter(|unit| unit.side == attacker.side)
            .map(UnitState::tile)
            .collect(),
    }
}

/// The units an attack aimed at `aimed` reaches, nearest first, as indices.
fn reached(state: &GameState, attacker: &UnitState, aimed: Tile) -> Vec<usize> {
    let mut units = occupants(state, area_tiles(state, attacker, aimed));
    if attacker
        .kind
        .attack()
        .is_some_and(|attack| attack.first_only)
    {
        units.truncate(1);
    }
    units
}

/// Whether the unit's attack has no choice of target: it is aimed at the unit's own tile.
pub fn aims_at_self(state: &GameState, id: UnitId) -> Result<bool, RuleError> {
    let unit = find_unit(state, id)?;
    Ok(unit
        .kind
        .attack()
        .is_some_and(|attack| attack.aim == Aim::Itself))
}

/// The tiles an attack by unit `id` aimed at `aimed` covers, nearest first. None for a tile off
/// the board, which no attack can be aimed at.
pub fn attack_area(state: &GameState, id: UnitId, aimed: Tile) -> Result<Vec<Tile>, RuleError> {
    let attacker = find_unit(state, id)?;
    if !on_board(aimed) {
        return Ok(Vec::new());
    }
    Ok(area_tiles(state, attacker, aimed))
}

/// What an attack would do to one unit it reaches, if it takes effect (rule 5.21).
#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, PartialEq, Debug, Serialize, Deserialize)]
pub struct Forecast {
    pub unit: UnitId,
    pub chance: i32,
    pub damage: i32,
    pub heal: i32,
}

/// Rule 5.21 for every unit an attack by unit `id` aimed at `aimed` would touch, nearest first.
/// Shrubs are left out of heals and focus spells, which ignore them (rule 9.14), and a Summon
/// touches no unit at all (rule 9.13). None for a tile off the board, which no attack can be
/// aimed at.
pub fn forecast(state: &GameState, id: UnitId, aimed: Tile) -> Result<Vec<Forecast>, RuleError> {
    let attacker = find_unit(state, id)?;
    let kind = attacker.kind.stats().attack;
    if kind == AttackKind::Summon || kind == AttackKind::None || !on_board(aimed) {
        return Ok(Vec::new());
    }
    let touched = kind == AttackKind::Heal || kind == AttackKind::Focus;
    reached(state, attacker, aimed)
        .into_iter()
        .map(|index| &state.units[index])
        .filter(|unit| !(touched && unit.kind == UnitType::Shrub))
        .map(|unit| {
            Ok(Forecast {
                unit: unit.id,
                chance: hit_chance(state, id, unit.id)?,
                damage: damage(state, id, unit.id)?,
                heal: if kind == AttackKind::Heal {
                    heal_amount(state, attacker, unit)
                } else {
                    0
                },
            })
        })
        .collect()
}

/// Rules 5.12 and 5.13.
fn approach(from: Tile, target: &UnitState) -> Approach {
    let Some(facing) = target.facing else {
        return Approach::Around;
    };
    let ways = headings(from, target.tile());
    if ways.contains(&facing) {
        return Approach::Back;
    }
    if ways.len() == 2 || ways.first() == Some(&opposite(facing)) {
        return Approach::Front;
    }
    Approach::Side
}

/// Rules 5.11, 5.14 and 5.20: the chance in 100 that the target blocks a blockable attack.
fn block_chance(state: &GameState, from: Tile, target: &UnitState) -> i32 {
    let way = approach(from, target);
    if !can_block(state, target) || way == Approach::Back {
        return 0;
    }
    let front = (target.kind.stats().blocking as f64 + target.block_modifier).floor() as i32;
    let chance = if way == Approach::Side {
        front.div_euclid(2)
    } else {
        front
    };
    chance.clamp(0, 100)
}

/// Rule 5.18, with rule 5.20 for the wards.
fn modifier_change(blocking: i32, way: Approach, blocked: bool) -> i32 {
    if blocked {
        return if way == Approach::Side {
            blocking - 200
        } else {
            blocking - 100
        };
    }
    if way == Approach::Front || way == Approach::Side {
        blocking
    } else {
        0
    }
}

/// Rule 5.22: Power less the share Armor stops, halves rounded up.
pub fn reduce(power: i32, armor: i32) -> i32 {
    js_round((power * (100 - armor)) as f64 / 100.0) as i32
}

/// Rules 5.8, 5.9 and 7.8: a unit under a Barrier is untouched by all but focus spells.
pub fn exposed(state: &GameState, unit: &UnitState) -> bool {
    !held_by(state, unit.id, FocusKind::Barrier)
}

/// Rule 5.21: the chance in 100 that the attacker's ordinary attack takes effect on the target.
pub fn hit_chance(state: &GameState, attacker: UnitId, target: UnitId) -> Result<i32, RuleError> {
    let attacker = find_unit(state, attacker)?;
    let target = find_unit(state, target)?;
    let kind = attacker.kind.stats().attack;
    if kind == AttackKind::Focus {
        return Ok(100);
    }
    if !exposed(state, target) {
        return Ok(0);
    }
    Ok(if kind == AttackKind::Blockable {
        100 - block_chance(state, attacker.tile(), target)
    } else {
        100
    })
}

/// Rule 5.21: the damage the attacker's ordinary attack does to the target if it hits.
pub fn damage(state: &GameState, attacker: UnitId, target: UnitId) -> Result<i32, RuleError> {
    let attacker = find_unit(state, attacker)?;
    let kind = attacker.kind.stats().attack;
    if kind == AttackKind::Blockable || kind == AttackKind::Unblockable {
        return Ok(reduce(
            attack_power(state, attacker),
            armor_of(state, find_unit(state, target)?),
        ));
    }
    let poisons = attacker.kind.attack().and_then(|attack| attack.focus) == Some(FocusKind::Poison);
    Ok(if poisons { POISON } else { 0 })
}

/// Rules 5.14 to 5.16: each target's block is drawn, nearest first, before anything is applied.
/// None when the roll gives no number; the draws after that one are not asked for.
fn strike(
    state: &GameState,
    attacker: &UnitState,
    targets: Vec<usize>,
    draw: &mut dyn FnMut() -> Option<f64>,
) -> Option<Vec<Blow>> {
    let blockable = attacker.kind.stats().attack == AttackKind::Blockable;
    let power = attack_power(state, attacker);
    targets
        .into_iter()
        .filter(|&index| exposed(state, &state.units[index]))
        .map(|index| {
            let unit = &state.units[index];
            let damage = reduce(power, armor_of(state, unit));
            if !blockable {
                return Some(Blow::plain(index, damage));
            }
            let chance = block_chance(state, attacker.tile(), unit);
            let blocked = chance >= 100 || (chance > 0 && draw()? < chance as f64);
            // Rule 5.18: a unit that cannot block keeps its modifier.
            let approach = can_block(state, unit).then(|| approach(attacker.tile(), unit));
            Some(Blow {
                unit: index,
                damage: if blocked { 0 } else { damage },
                blocked,
                approach,
            })
        })
        .collect()
}

/// Applies the blows of one attack and returns the ids of the units it destroys. A Shrub falls to
/// any blow (rule 9.14); a damaged caster loses its focus (rule 7.4).
pub fn land(
    state: &mut GameState,
    attacker: usize,
    blows: &[Blow],
    events: &mut Vec<GameEvent>,
) -> Vec<UnitId> {
    let mut fallen = Vec::new();
    let from = state.units[attacker].tile();
    let stuns = state.units[attacker]
        .kind
        .attack()
        .is_some_and(|attack| attack.stuns);
    for blow in blows {
        let unit = &mut state.units[blow.unit];
        if let Some(way) = blow.approach {
            unit.block_modifier +=
                modifier_change(unit.kind.stats().blocking, way, blow.blocked) as f64;
        }
        if unit.kind == UnitType::Shrub {
            fallen.push(unit.id);
        } else if blow.blocked {
            events.push(GameEvent::Block { unit: unit.id });
            if let Some(facing) = unit.facing {
                unit.facing = Some(facing_toward(unit.tile(), from, facing));
            }
        } else {
            unit.hp -= blow.damage;
            events.push(GameEvent::Hit {
                unit: unit.id,
                damage: blow.damage,
            });
            if unit.hp <= 0 {
                fallen.push(unit.id);
            } else {
                if blow.damage > 0 {
                    end_focus(state, blow.unit, events);
                }
                if stuns {
                    stun(state, blow.unit, events);
                }
            }
        }
    }
    fallen
}

/// Rules 6.4 and 6.5: a stun adds to the wait. A unit that had none when its own turn began does
/// not count the new wait down at that turn's end.
fn stun(state: &mut GameState, index: usize, events: &mut Vec<GameEvent>) {
    let unit = &mut state.units[index];
    if unit.side == state.to_move && unit.wait == 0 {
        state.notes.stunned.push(unit.id);
    }
    unit.wait += 1;
    events.push(GameEvent::Stun { unit: unit.id });
}

/// Takes destroyed units off the board and ends every focus on them or of them (rules 5.23 and
/// 5.26). When an enemy attack costs a team a mobile unit, its Furgon is enraged (rule 9.15).
pub fn bury(state: &mut GameState, fallen: &[UnitId], by: Side, events: &mut Vec<GameEvent>) {
    let (lost, kept): (Vec<UnitState>, Vec<UnitState>) = std::mem::take(&mut state.units)
        .into_iter()
        .partition(|unit| fallen.contains(&unit.id));
    state.units = kept;
    for unit in &lost {
        events.push(GameEvent::Destroyed { unit: unit.id });
        release(state, unit.id, &ALL_FOCI, events);
        if let Some(focus) = &unit.focus {
            announce_ended(state, focus, events);
        }
    }
    for furgon in state
        .units
        .iter_mut()
        .filter(|unit| unit.kind == UnitType::Furgon)
    {
        let bereaved = lost
            .iter()
            .any(|unit| unit.side == furgon.side && unit.side != by && unit.kind.is_mobile());
        if bereaved {
            furgon.wait = 0;
            furgon.exhausted = false;
            furgon.enraged = true;
        }
    }
}

/// Rule 9.13: a Shrub of the side grows on the tile and takes the side's next number.
pub fn grow(state: &mut GameState, side: Side, tile: Tile, events: &mut Vec<GameEvent>) {
    let shrub = new_unit(side, state.next_number[side], UnitType::Shrub, tile);
    // Saturating, so that a number edited to the top of the range cannot panic.
    state.next_number[side] = state.next_number[side].saturating_add(1);
    events.push(GameEvent::Summon {
        unit: shrub.id,
        at: tile,
    });
    state.units.push(shrub);
}

/// Rules 9.3 and 5.25: what the Cleric's heal restores to one unit of its team.
fn heal_amount(state: &GameState, cleric: &UnitState, unit: &UnitState) -> i32 {
    if unit.kind == UnitType::Shrub || !exposed(state, unit) {
        return 0;
    }
    attack_power(state, cleric).min(unit.kind.stats().hp - unit.hp)
}

/// Rules 9.3 and 5.25: 12 to every hurt unit of the team not under a Barrier.
fn heal(state: &mut GameState, cleric: usize, team: Vec<usize>, events: &mut Vec<GameEvent>) {
    for index in team {
        let amount = heal_amount(state, &state.units[cleric], &state.units[index]);
        if amount > 0 {
            let unit = &mut state.units[index];
            unit.hp += amount;
            events.push(GameEvent::Heal {
                unit: unit.id,
                amount,
            });
        }
    }
}

/// Rules 7.2 to 7.5 and 9.14: the caster begins to focus on every unit reached, Shrubs aside. A
/// spell that catches no unit starts no focus. Paralysis and poison end a target's own focus.
fn cast(
    state: &mut GameState,
    caster: usize,
    kind: FocusKind,
    reach: Vec<usize>,
    events: &mut Vec<GameEvent>,
) -> Vec<Reached> {
    let targets: Vec<usize> = reach
        .into_iter()
        .filter(|&index| state.units[index].kind != UnitType::Shrub)
        .collect();
    if !targets.is_empty() {
        let ids = targets.iter().map(|&index| state.units[index].id).collect();
        state.units[caster].focus = Some(crate::types::Focus { kind, targets: ids });
    }
    for &target in &targets {
        events.push(GameEvent::Effect {
            kind,
            unit: state.units[target].id,
            on: true,
        });
        if kind == FocusKind::Poison {
            sicken(&mut state.units[target], 1, events);
        }
        if kind == FocusKind::Paralyze || kind == FocusKind::Poison {
            end_focus(state, target, events);
        }
    }
    targets
        .iter()
        .map(|&index| (state.units[index].side, state.units[index].kind))
        .collect()
}

/// Rule 9.13: the empty tiles of the area, where a Summon grows Shrubs.
fn clearings(state: &GameState, unit: &UnitState, aimed: Tile) -> Vec<Tile> {
    let mut tiles = area_tiles(state, unit, aimed);
    tiles.retain(|&tile| unit_at(state, tile).is_none());
    tiles
}

/// Rules 3.3, 7.10 and 7.12: the rule that keeps the unit from attacking at all this turn, or none.
pub fn attack_barred(state: &GameState, unit: &UnitState) -> Option<&'static str> {
    if state.acted.as_ref().is_some_and(|acted| acted.attacked) {
        return Some("3.3");
    }
    if held_by(state, unit.id, FocusKind::Poison) {
        return Some("7.10");
    }
    if state.notes.left_poison {
        return Some("7.12");
    }
    None
}

/// Refuses an ordinary attack the unit cannot make.
pub fn attack_refusal(state: &GameState, unit: &UnitState, target: Tile) -> Result<(), RuleError> {
    if let Some(rule) = attack_barred(state, unit) {
        return Err(RuleError(rule));
    }
    let aims_self = unit
        .kind
        .attack()
        .is_some_and(|attack| attack.aim == Aim::Itself);
    if !aims_self && !attackable_tiles(state, unit.id)?.contains(&target) {
        return Err(RuleError("5.1"));
    }
    let summons = unit.kind.stats().attack == AttackKind::Summon;
    if summons && clearings(state, unit, target).is_empty() {
        return Err(RuleError("9.13"));
    }
    Ok(())
}

/// Makes the unit's ordinary attack, which must be legal, and returns the units it reached that
/// it could affect. An attack with no choice of target is aimed at the unit's own tile. None when
/// a block draw is given no number, which leaves the state half changed: the caller drops it.
pub fn attack(
    state: &mut GameState,
    index: usize,
    target: Tile,
    draw: &mut dyn FnMut() -> Option<f64>,
    events: &mut Vec<GameEvent>,
) -> Option<Vec<Reached>> {
    let shape = state.units[index].kind.attack();
    let aims_self = shape.is_some_and(|attack| attack.aim == Aim::Itself);
    let aimed = (!aims_self).then_some(target);
    let unit = &mut state.units[index];
    events.push(GameEvent::Attack {
        unit: unit.id,
        target: aimed,
        special: false,
    });
    if let (Some(aimed), Some(facing)) = (aimed, unit.facing) {
        unit.facing = Some(facing_toward(unit.tile(), aimed, facing));
    }

    let unit = &state.units[index];
    let at = aimed.unwrap_or(unit.tile());
    let reach = reached(state, unit, at);
    match unit.kind.stats().attack {
        AttackKind::Heal => {
            heal(state, index, reach, events);
            return Some(Vec::new());
        }
        AttackKind::Summon => {
            let side = unit.side;
            for tile in clearings(state, unit, at) {
                grow(state, side, tile, events);
            }
            return Some(Vec::new());
        }
        _ => {}
    }
    if let Some(focus) = shape.and_then(|attack| attack.focus) {
        return Some(cast(state, index, focus, reach, events));
    }

    let blows = strike(state, unit, reach, draw)?;
    let side = unit.side;
    let fallen = land(state, index, &blows, events);
    // Rule 5.20: a ward that blocks a blockable attack cannot have been hurt by it.
    let affected = blows
        .iter()
        .map(|blow| (blow, &state.units[blow.unit]))
        .filter(|(blow, hit)| !(blow.blocked && hit.facing.is_none()))
        .map(|(_, hit)| (hit.side, hit.kind))
        .collect();
    bury(state, &fallen, side, events);
    Some(affected)
}
