use crate::board::find_unit;
use crate::types::{
    Effects, Focus, FocusKind, GameEvent, GameState, RuleError, UnitId, UnitState, UnitType,
    js_round,
};

/// Rule 9.9.
const ARMOR_BONUS: i32 = 30;

/// Rule 9.10: what the Dragon gives each caster.
const DRAGONSPEAK: i32 = 12;

fn is_dragonspeak_caster(kind: UnitType) -> bool {
    matches!(kind, UnitType::Pyromancer | UnitType::DragonspeakerMage)
}

/// Rule 7.11: the Poison Wisp's Power is its poison.
pub const POISON: i32 = UnitType::PoisonWisp.stats().power;

/// The units whose focus of this kind holds the unit (rule 7.1).
pub(crate) fn holding(
    state: &GameState,
    id: UnitId,
    kind: FocusKind,
) -> impl Iterator<Item = &UnitState> {
    state.units.iter().filter(move |caster| {
        caster
            .focus
            .as_ref()
            .is_some_and(|focus| focus.kind == kind && focus.targets.contains(&id))
    })
}

/// How many foci of this kind hold the unit (rule 7.1).
pub fn holders(state: &GameState, id: UnitId, kind: FocusKind) -> i32 {
    holding(state, id, kind).count() as i32
}

pub fn held_by(state: &GameState, id: UnitId, kind: FocusKind) -> bool {
    holders(state, id, kind) > 0
}

/// Rule 9.10: while a team has a Dragonspeaker Mage and a Dragon Tyrant, the Dragon gives 12
/// Power to each caster, or shares its 28 evenly when 12 each would take more.
pub(crate) fn power_bonus(state: &GameState, unit: &UnitState) -> i32 {
    let team = || state.units.iter().filter(|each| each.side == unit.side);
    let speaks = team().any(|each| each.kind == UnitType::DragonspeakerMage)
        && team().any(|each| each.kind == UnitType::DragonTyrant);
    if !speaks {
        return 0;
    }
    let casters = team()
        .filter(|each| is_dragonspeak_caster(each.kind))
        .count() as i32;
    let dragon = UnitType::DragonTyrant.stats().power;
    if is_dragonspeak_caster(unit.kind) {
        return DRAGONSPEAK.min(js_round(dragon as f64 / casters as f64) as i32);
    }
    if unit.kind == UnitType::DragonTyrant {
        return -dragon.min(DRAGONSPEAK * casters);
    }
    0
}

pub fn effects(state: &GameState, id: UnitId) -> Result<Effects, RuleError> {
    let unit = find_unit(state, id)?;
    Ok(Effects {
        paralyzed: held_by(state, id, FocusKind::Paralyze),
        poisoned: held_by(state, id, FocusKind::Poison),
        barriered: held_by(state, id, FocusKind::Barrier),
        focusing: unit.focus.is_some(),
        armor_bonus: armor_bonus(state, unit),
        power_bonus: power_bonus(state, unit),
    })
}

/// Rules 5.22 and 7.13: Power with its bonus, not below 0.
pub fn attack_power(state: &GameState, unit: &UnitState) -> i32 {
    0.max(unit.kind.stats().power + power_bonus(state, unit))
}

/// Rule 9.9: the Armor the armor foci on the unit add.
pub(crate) fn armor_bonus(state: &GameState, unit: &UnitState) -> i32 {
    ARMOR_BONUS * holders(state, unit.id, FocusKind::Armor)
}

/// Rules 5.22 and 7.13: Armor with its bonus, held between 0 and 100.
pub fn armor_of(state: &GameState, unit: &UnitState) -> i32 {
    (unit.kind.stats().armor + armor_bonus(state, unit)).clamp(0, 100)
}

/// Rule 3.7.
pub fn is_ready(state: &GameState, unit: &UnitState) -> bool {
    unit.kind != UnitType::Shrub && unit.wait == 0 && !held_by(state, unit.id, FocusKind::Paralyze)
}

/// Rules 4.3 to 4.5.
pub fn can_step_aside(state: &GameState, unit: &UnitState) -> bool {
    const STUCK: [FocusKind; 3] = [FocusKind::Barrier, FocusKind::Paralyze, FocusKind::Poison];
    !unit.kind.holds_ground()
        && unit.focus.is_none()
        && !unit.exhausted
        && !STUCK.iter().any(|&kind| held_by(state, unit.id, kind))
}

/// Tells of an effect leaving a unit, unless another caster still holds it there (rule 7.6).
fn announce_release(state: &GameState, id: UnitId, kind: FocusKind, events: &mut Vec<GameEvent>) {
    let present = state.units.iter().any(|unit| unit.id == id);
    if present && !held_by(state, id, kind) {
        events.push(GameEvent::Effect {
            kind,
            unit: id,
            on: false,
        });
    }
}

/// Rule 7.6: the effect of a focus that has ended leaves every unit it held.
pub fn announce_ended(state: &GameState, focus: &Focus, events: &mut Vec<GameEvent>) {
    for &target in &focus.targets {
        announce_release(state, target, focus.kind, events);
    }
}

/// Rules 7.4 and 7.6: the caster's focus ends, and its effect leaves every unit it held.
pub fn end_focus(state: &mut GameState, caster: usize, events: &mut Vec<GameEvent>) {
    if let Some(focus) = state.units[caster].focus.take() {
        announce_ended(state, &focus, events);
    }
}

/// Takes the unit out of every focus of these kinds; a focus left with no target ends (rule 7.4).
pub fn release(
    state: &mut GameState,
    id: UnitId,
    kinds: &[FocusKind],
    events: &mut Vec<GameEvent>,
) {
    for index in 0..state.units.len() {
        let caster = &mut state.units[index];
        let Some(focus) = caster.focus.as_mut() else {
            continue;
        };
        if kinds.contains(&focus.kind) && focus.targets.contains(&id) {
            focus.targets.retain(|&target| target != id);
            let kind = focus.kind;
            if focus.targets.is_empty() {
                caster.focus = None;
            }
            announce_release(state, id, kind, events);
        }
    }
}

/// Rule 7.11: 4 damage for each poison, which Armor does not reduce and which cannot take a unit
/// below 1.
pub fn sicken(unit: &mut UnitState, doses: i32, events: &mut Vec<GameEvent>) {
    let damage = (POISON * doses).min(unit.hp - 1);
    if damage > 0 {
        unit.hp -= damage;
        events.push(GameEvent::Hit {
            unit: unit.id,
            damage,
            poison: true,
        });
    }
}
