use serde::{Deserialize, Serialize};
#[cfg(feature = "typescript")]
use tsify::Tsify;

use crate::board::{
    DIRECTIONS, facing_toward, find_unit, headings, neighbors, occupants, on_board, ray,
    sight_line, tiles_within, unit_at,
};
use crate::effects::{
    POISON, announce_ended, armor_bonus, armor_of, attack_power, end_focus, held_by, power_bonus,
    release, sicken,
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

/// Where an attack comes from, as the target sees it (rules 5.12, 5.13, and 5.20). Around is a
/// unit that faces no way: the Spires and a Thornbush.
#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Approach {
    Front,
    Side,
    Back,
    Around,
}

/// Why a unit gets no chance to block (rules 5.11, 5.13, and 9.16).
#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum NoBlock {
    ZeroBlock,
    Behind,
    Focusing,
    Paralyzed,
    Exhausted,
}

/// How the chance that a unit blocks a blockable attack is worked out (rules 5.11 to 5.14 and
/// 5.20).
#[cfg_attr(feature = "typescript", derive(Tsify), tsify(missing_as_null))]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Guard {
    /// Where the attack comes from.
    pub approach: Approach,
    /// Why the unit can't block, the first reason that applies, or None when it can.
    pub no_block: Option<NoBlock>,
    /// The unit's Block.
    pub blocking: i32,
    /// Its blocking modifier, rounded down as the sum rounds it: the sum less Block.
    pub modifier: i32,
    /// Block plus the modifier.
    pub sum: i32,
    /// The sum halved and rounded down, from the side only.
    pub half: Option<i32>,
    /// The chance in 100 that the unit blocks, held between 0 and 100, and 0 when `no_block`
    /// says why.
    pub chance: i32,
}

/// How the damage of an attack that does damage is worked out (rules 5.22 and 7.13).
#[cfg_attr(feature = "typescript", derive(Tsify), tsify(missing_as_null))]
#[derive(Clone, Copy, PartialEq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Harm {
    /// The attacker's Power.
    pub power: i32,
    /// What the Dragon adds to it or takes from it (rule 9.10).
    pub power_bonus: i32,
    /// Power with its bonus, not below 0.
    pub total_power: i32,
    /// The target's Armor.
    pub armor: i32,
    /// What armor foci add to it (rule 9.9).
    pub armor_bonus: i32,
    /// Armor with its bonus, held between 0 and 100.
    pub total_armor: i32,
    /// Total Power × (100 − total Armor) ÷ 100, before rounding.
    pub exact: f64,
    /// The damage if the attack hits: `exact` rounded, halves up.
    pub damage: i32,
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
#[cfg_attr(feature = "typescript", derive(Tsify), tsify(missing_as_null))]
#[derive(Clone, PartialEq, Debug, Serialize, Deserialize)]
pub struct Forecast {
    pub unit: UnitId,
    pub chance: i32,
    pub damage: i32,
    pub heal: i32,
    /// Rule 7.8: the unit is under a Barrier, so nothing but a focus spell touches it.
    pub barrier: bool,
    /// How the chance to block is worked out, for a blockable attack on a unit not under a
    /// Barrier.
    pub guard: Option<Guard>,
    /// How the damage is worked out, for a blockable or unblockable attack.
    pub harm: Option<Harm>,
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
    Ok(reached(state, attacker, aimed)
        .into_iter()
        .map(|index| &state.units[index])
        .filter(|unit| !(touched && unit.kind == UnitType::Shrub))
        .map(|unit| {
            let barrier = !exposed(state, unit);
            let guard = guard_of(state, attacker, unit, barrier);
            let harm = harm_of(state, attacker, unit);
            Forecast {
                unit: unit.id,
                chance: chance(kind, barrier, guard),
                damage: damage_of(attacker, harm),
                heal: if kind == AttackKind::Heal {
                    heal_amount(state, attacker, unit)
                } else {
                    0
                },
                barrier,
                guard,
                harm,
            }
        })
        .collect())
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

/// Rules 5.11, 5.13, and 9.16: the first reason the target can't block an attack from this way,
/// in the order the working gives them, or None when it can.
fn no_block(state: &GameState, target: &UnitState, way: Approach) -> Option<NoBlock> {
    if target.kind.stats().blocking == 0 {
        Some(NoBlock::ZeroBlock)
    } else if way == Approach::Back {
        Some(NoBlock::Behind)
    } else if target.focus.is_some() {
        Some(NoBlock::Focusing)
    } else if held_by(state, target.id, FocusKind::Paralyze) {
        Some(NoBlock::Paralyzed)
    } else if target.exhausted {
        Some(NoBlock::Exhausted)
    } else {
        None
    }
}

/// Rules 5.11 to 5.14 and 5.20: how the chance in 100 that the target blocks a blockable attack
/// is worked out. The modifier is added and the sum rounded down before the half from the side.
pub(crate) fn guard(state: &GameState, from: Tile, target: &UnitState) -> Guard {
    let approach = approach(from, target);
    let no_block = no_block(state, target, approach);
    let blocking = target.kind.stats().blocking;
    let sum = (blocking as f64 + target.block_modifier).floor() as i32;
    let half = (approach == Approach::Side).then(|| sum.div_euclid(2));
    Guard {
        approach,
        no_block,
        blocking,
        modifier: sum.saturating_sub(blocking),
        sum,
        half,
        chance: if no_block.is_some() {
            0
        } else {
            half.unwrap_or(sum).clamp(0, 100)
        },
    }
}

/// The block's working, for a blockable attack on a unit not under a Barrier.
fn guard_of(
    state: &GameState,
    attacker: &UnitState,
    target: &UnitState,
    barrier: bool,
) -> Option<Guard> {
    let blockable = attacker.kind.stats().attack == AttackKind::Blockable;
    (blockable && !barrier).then(|| guard(state, attacker.tile(), target))
}

/// Rule 5.21 from the working: a focus spell always takes effect, a Barrier stops every other
/// attack, and a block is the only other way to miss.
fn chance(kind: AttackKind, barrier: bool, guard: Option<Guard>) -> i32 {
    if kind == AttackKind::Focus {
        100
    } else if barrier {
        0
    } else {
        guard.map_or(100, |guard| 100 - guard.chance)
    }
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

/// Rule 5.22: Power less the share Armor stops, before rounding.
fn exact(power: i32, armor: i32) -> f64 {
    (power * (100 - armor)) as f64 / 100.0
}

/// Rule 5.22: Power less the share Armor stops, halves rounded up.
pub fn reduce(power: i32, armor: i32) -> i32 {
    js_round(exact(power, armor)) as i32
}

/// Rules 5.22 and 7.13: how the damage of the attacker's blow on the target is worked out.
pub(crate) fn harm(state: &GameState, attacker: &UnitState, target: &UnitState) -> Harm {
    let total_power = attack_power(state, attacker);
    let total_armor = armor_of(state, target);
    Harm {
        power: attacker.kind.stats().power,
        power_bonus: power_bonus(state, attacker),
        total_power,
        armor: target.kind.stats().armor,
        armor_bonus: armor_bonus(state, target),
        total_armor,
        exact: exact(total_power, total_armor),
        damage: reduce(total_power, total_armor),
    }
}

/// The damage's working, for a blockable or unblockable attack.
fn harm_of(state: &GameState, attacker: &UnitState, target: &UnitState) -> Option<Harm> {
    let kind = attacker.kind.stats().attack;
    let strikes = kind == AttackKind::Blockable || kind == AttackKind::Unblockable;
    strikes.then(|| harm(state, attacker, target))
}

/// Rule 5.21 from the working: the blow's damage, or a poison's.
fn damage_of(attacker: &UnitState, harm: Option<Harm>) -> i32 {
    if let Some(harm) = harm {
        return harm.damage;
    }
    let poisons = attacker.kind.attack().and_then(|attack| attack.focus) == Some(FocusKind::Poison);
    if poisons { POISON } else { 0 }
}

/// Rules 5.8, 5.9 and 7.8: a unit under a Barrier is untouched by all but focus spells.
pub fn exposed(state: &GameState, unit: &UnitState) -> bool {
    !held_by(state, unit.id, FocusKind::Barrier)
}

/// Rule 5.21: the chance in 100 that the attacker's ordinary attack takes effect on the target.
pub fn hit_chance(state: &GameState, attacker: UnitId, target: UnitId) -> Result<i32, RuleError> {
    let attacker = find_unit(state, attacker)?;
    let target = find_unit(state, target)?;
    let barrier = !exposed(state, target);
    let guard = guard_of(state, attacker, target, barrier);
    Ok(chance(attacker.kind.stats().attack, barrier, guard))
}

/// Rule 5.21: the damage the attacker's ordinary attack does to the target if it hits.
pub fn damage(state: &GameState, attacker: UnitId, target: UnitId) -> Result<i32, RuleError> {
    let attacker = find_unit(state, attacker)?;
    let target = find_unit(state, target)?;
    Ok(damage_of(attacker, harm_of(state, attacker, target)))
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
    targets
        .into_iter()
        .filter(|&index| exposed(state, &state.units[index]))
        .map(|index| {
            let unit = &state.units[index];
            let damage = harm(state, attacker, unit).damage;
            if !blockable {
                return Some(Blow::plain(index, damage));
            }
            let guard = guard(state, attacker.tile(), unit);
            let chance = guard.chance;
            let blocked = chance >= 100 || (chance > 0 && draw()? < chance as f64);
            // Rule 5.18: a unit that cannot block keeps its modifier.
            let approach = guard.no_block.is_none().then_some(guard.approach);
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
                poison: false,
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

/// Rules 7.4 and 7.9: an attacker's own focus ends and it loses every Barrier on it before any
/// block is drawn, so a ward whose Barrier held only the attacker is free to block it.
pub(crate) fn engage(state: &mut GameState, index: usize, events: &mut Vec<GameEvent>) {
    end_focus(state, index, events);
    let id = state.units[index].id;
    release(state, id, &[FocusKind::Barrier], events);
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
