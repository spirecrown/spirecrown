use serde::{Deserialize, Serialize};
#[cfg(feature = "typescript")]
use tsify::Tsify;

use crate::attacks::{engage, guard, harm};
use crate::effects::{POISON, holding};
use crate::types::{
    Applied, AttackKind, FocusKind, GameEvent, GameState, PerSide, UnitId, UnitState, UnitType,
};

/// What one side did in a game, and what its chances to hit and to block were worth.
#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Totals {
    /// Attacks its units made: ordinary attacks, heals, spells, and specials.
    pub attacks: i32,
    /// Hit points the other side's units lost to its attacks and poison. A blow counts no more
    /// than the hit points it took.
    pub damage_dealt: i32,
    /// Damage dealt with each blockable blow counted at its chance to hit, in hundredths of a hit
    /// point.
    pub expected_damage: i32,
    /// Hit points its units lost to the other side's attacks and poison.
    pub damage_taken: i32,
    /// Hit points its units lost to its own attacks and poison.
    pub own_damage: i32,
    /// Its units destroyed by a blow, and a Shade that made its Last Rite. Thornbushes don't
    /// count, nor units that leave the board when their side has lost or surrendered (rules 8.2
    /// and 8.7).
    pub units_lost: i32,
    /// Blocks its units made against the other side's attacks.
    pub blocks: i32,
    /// The sum of its units' chances to block those attacks, in hundredths of a block.
    pub expected_blocks: i32,
}

/// What each side did in a game: [`tally`] adds up one command at a time.
#[cfg_attr(feature = "typescript", tsify::declare)]
pub type Summary = PerSide<Totals>;

/// The attack an event belongs to: the state its blocks are drawn against, the attacker's index in
/// it, and whether the attack is its special.
struct UnderWay {
    state: GameState,
    attacker: usize,
    special: bool,
}

impl UnderWay {
    /// Rule 5.21: a blockable blow worth `worth` hit points counts for the attacker at its chance
    /// to hit, and for the target at its chance to block.
    fn odds(&self, summary: &mut Summary, target: usize, worth: i32) {
        let attacker = &self.state.units[self.attacker];
        let target = &self.state.units[target];
        let chance = guard(&self.state, attacker.tile(), target).chance;
        summary[attacker.side].expected_damage += (100 - chance) * worth;
        summary[target.side].expected_blocks += chance;
    }
}

/// Adds one applied command to the game's summary. `before` is the state the command was applied
/// to.
pub fn tally(summary: &mut Summary, before: &GameState, applied: &Applied) {
    let find = |id: UnitId| before.units.iter().position(|unit| unit.id == id);
    // Each unit's hit points, lowered by the command's blows and poison as they come.
    let mut hp: Vec<i32> = before.units.iter().map(|unit| unit.hp).collect();
    let mut under_way: Option<UnderWay> = None;
    let mut previous: Option<&GameEvent> = None;
    for event in &applied.events {
        match *event {
            GameEvent::Attack { unit, special, .. } => {
                if let Some(attacker) = find(unit) {
                    summary[before.units[attacker].side].attacks += 1;
                    let mut state = before.clone();
                    engage(&mut state, attacker, &mut Vec::new());
                    under_way = Some(UnderWay {
                        state,
                        attacker,
                        special,
                    });
                }
            }
            GameEvent::Block { unit } => {
                if let (Some(attack), Some(index)) = (&under_way, find(unit)) {
                    let attacker = &attack.state.units[attack.attacker];
                    let target = &attack.state.units[index];
                    if target.side != attacker.side {
                        let worth = harm(&attack.state, attacker, target).damage.min(hp[index]);
                        summary[target.side].blocks += 1;
                        attack.odds(summary, index, worth);
                    }
                }
            }
            GameEvent::Hit {
                unit,
                damage,
                poison,
            } => {
                if let Some(index) = find(unit) {
                    let lost = damage.min(hp[index]);
                    // `cast` emits a poison's first dose straight after the effect it starts.
                    let started = GameEvent::Effect {
                        kind: FocusKind::Poison,
                        unit,
                        on: true,
                    };
                    if !poison || previous == Some(&started) {
                        if let Some(attack) = &under_way {
                            blow(summary, attack, index, lost);
                        }
                    } else {
                        dose(summary, &applied.state, &before.units[index], lost);
                    }
                    hp[index] -= damage;
                }
            }
            GameEvent::Destroyed { unit } => {
                if let Some(index) = find(unit) {
                    let fallen = &before.units[index];
                    // Rule 9.2: the Shade falls with its Last Rite, whatever its hit points.
                    let rite = under_way
                        .as_ref()
                        .is_some_and(|attack| attack.special && attack.attacker == index);
                    if fallen.kind != UnitType::Shrub && (hp[index] <= 0 || rite) {
                        summary[fallen.side].units_lost += 1;
                    }
                }
            }
            _ => {}
        }
        previous = Some(event);
    }
}

/// A blow, or a poison's first dose, that took `lost` hit points from the target.
fn blow(summary: &mut Summary, attack: &UnderWay, target: usize, lost: i32) {
    let attacker = &attack.state.units[attack.attacker];
    let side = attack.state.units[target].side;
    if side == attacker.side {
        summary[side].own_damage += lost;
        return;
    }
    summary[attacker.side].damage_dealt += lost;
    summary[side].damage_taken += lost;
    if attacker.kind.stats().attack == AttackKind::Blockable && !attack.special {
        attack.odds(summary, target, lost);
    } else {
        summary[attacker.side].expected_damage += 100 * lost;
    }
}

/// Rule 7.11: poison's damage at a turn's end. The other side's doses count first, 4 hit points
/// each, and the rest is the unit's own side's.
fn dose(summary: &mut Summary, after: &GameState, target: &UnitState, lost: i32) {
    let foes = holding(after, target.id, FocusKind::Poison)
        .filter(|caster| caster.side != target.side)
        .count() as i32;
    let share = lost.min(POISON * foes);
    let (side, other) = (target.side, target.side.other());
    summary[other].damage_dealt += share;
    summary[other].expected_damage += 100 * share;
    summary[side].damage_taken += share;
    summary[side].own_damage += lost - share;
}
