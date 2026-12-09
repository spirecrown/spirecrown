use crate::attacks::{Blow, Reached, attack_barred, bury, exposed, grow, land, reduce};
use crate::board::{distance, neighbors, occupants, tiles_within, unit_at};
use crate::effects::armor_of;
use crate::types::{GameEvent, GameState, RuleError, UnitId, UnitState, UnitType};

/// Rule 9.2: the Desperation Attack's hit, which Armor does not reduce.
const DESPERATION: i32 = 99;

/// Rule 9.8: the quake's Power at distance 1, 2, and 3.
const QUAKE: [i32; 3] = [15, 10, 5];

struct Special {
    /// The rule whose conditions it needs.
    rule: &'static str,
    allowed: fn(&GameState, &UnitState) -> bool,
    /// Makes the attack and returns the units it reached that it could affect.
    perform: fn(&mut GameState, usize, &mut Vec<GameEvent>) -> Vec<Reached>,
}

fn only_one(state: &GameState, unit: &UnitState) -> bool {
    let kin = state
        .units
        .iter()
        .filter(|each| each.side == unit.side && each.kind == unit.kind);
    kin.count() == 1
}

/// Lands the blows and takes off the board every unit that falls, `also` first.
fn smite(
    state: &mut GameState,
    unit: usize,
    blows: Vec<Blow>,
    events: &mut Vec<GameEvent>,
    also: &[UnitId],
) -> Vec<Reached> {
    let side = state.units[unit].side;
    let fallen = [also, &land(state, unit, &blows, events)].concat();
    let reached = blows
        .iter()
        .map(|blow| (state.units[blow.unit].side, state.units[blow.unit].kind));
    let reached = reached.collect();
    bury(state, &fallen, side, events);
    reached
}

/// Rule 9.2.
fn desperation(state: &mut GameState, unit: usize, events: &mut Vec<GameEvent>) -> Vec<Reached> {
    let blows = occupants(state, neighbors(state.units[unit].tile()))
        .into_iter()
        .filter(|&target| exposed(state, &state.units[target]))
        .map(|target| Blow::plain(target, DESPERATION))
        .collect();
    let id = state.units[unit].id;
    smite(state, unit, blows, events, &[id])
}

/// Rules 9.8 and 9.12.
fn quake(state: &mut GameState, unit: usize, events: &mut Vec<GameEvent>) -> Vec<Reached> {
    let center = state.units[unit].tile();
    let blows = occupants(state, tiles_within(center, 1, QUAKE.len() as i32))
        .into_iter()
        .filter(|&index| {
            let target = &state.units[index];
            target.kind != UnitType::PoisonWisp && exposed(state, target)
        })
        .map(|index| {
            let target = &state.units[index];
            let power = QUAKE
                .get((distance(center, target.tile()) - 1) as usize)
                .copied();
            Blow::plain(index, reduce(power.unwrap_or(0), armor_of(state, target)))
        })
        .collect();
    smite(state, unit, blows, events, &[])
}

/// Rule 9.16: Shrubs on every empty tile next to every enemy mobile unit; then exhaustion.
fn encage(state: &mut GameState, furgon: usize, events: &mut Vec<GameEvent>) -> Vec<Reached> {
    let side = state.units[furgon].side;
    let enemies: Vec<_> = state
        .units
        .iter()
        .filter(|unit| unit.side != side && unit.kind.is_mobile())
        .map(|unit| unit.tile())
        .collect();
    for enemy in enemies {
        for tile in neighbors(enemy) {
            if unit_at(state, tile).is_none() {
                grow(state, side, tile, events);
            }
        }
    }
    state.units[furgon].exhausted = true;
    Vec::new()
}

fn special_of(kind: UnitType) -> Option<Special> {
    match kind {
        UnitType::Assassin => Some(Special {
            rule: "9.2",
            allowed: |state, unit| unit.hp < 5 && only_one(state, unit),
            perform: desperation,
        }),
        UnitType::MudGolem => Some(Special {
            rule: "9.8",
            allowed: only_one,
            perform: quake,
        }),
        UnitType::Furgon => Some(Special {
            rule: "9.16",
            allowed: |state, unit| {
                unit.enraged
                    && only_one(state, unit)
                    && neighbors(unit.tile()).all(|tile| {
                        unit_at(state, tile).is_some_and(|each| each.kind == UnitType::Shrub)
                    })
            },
            perform: encage,
        }),
        _ => None,
    }
}

/// Refuses a special attack the unit cannot make.
pub fn special_refusal(state: &GameState, unit: &UnitState) -> Result<(), RuleError> {
    let Some(special) = special_of(unit.kind) else {
        return Err(RuleError("3.9"));
    };
    if let Some(rule) = attack_barred(state, unit) {
        return Err(RuleError(rule));
    }
    if (special.allowed)(state, unit) {
        Ok(())
    } else {
        Err(RuleError(special.rule))
    }
}

/// Makes the unit's special attack, which must be legal, and returns the units it reached.
pub fn special(state: &mut GameState, unit: usize, events: &mut Vec<GameEvent>) -> Vec<Reached> {
    let id = state.units[unit].id;
    events.push(GameEvent::Attack {
        unit: id,
        target: None,
        special: true,
    });
    match special_of(state.units[unit].kind) {
        Some(special) => (special.perform)(state, unit, events),
        None => Vec::new(),
    }
}
