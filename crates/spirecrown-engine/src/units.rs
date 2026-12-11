use crate::types::{
    AttackKind, FocusKind, Side, Tile, UnitId, UnitState, UnitStats, UnitTraits, UnitType,
};

#[allow(
    clippy::too_many_arguments,
    reason = "the stats table's columns, as in units.ts"
)]
const fn stats(
    hp: i32,
    power: i32,
    armor: i32,
    blocking: i32,
    recovery: i32,
    movement: i32,
    attack: AttackKind,
    teleports: bool,
) -> UnitStats {
    UnitStats {
        hp,
        power,
        armor,
        blocking,
        recovery,
        movement,
        teleports,
        attack,
    }
}

impl UnitType {
    /// Every unit type, in the order of section 9's stats table.
    pub const ALL: [UnitType; 20] = [
        UnitType::Knight,
        UnitType::Scout,
        UnitType::Assassin,
        UnitType::Cleric,
        UnitType::Pyromancer,
        UnitType::Enchantress,
        UnitType::DragonspeakerMage,
        UnitType::DarkMagicWitch,
        UnitType::LightningWard,
        UnitType::BarrierWard,
        UnitType::MudGolem,
        UnitType::GolemAmbusher,
        UnitType::FrostGolem,
        UnitType::StoneGolem,
        UnitType::DragonTyrant,
        UnitType::Berserker,
        UnitType::BeastRider,
        UnitType::PoisonWisp,
        UnitType::Furgon,
        UnitType::Shrub,
    ];

    /// Section 9's stats table, column by column.
    pub const fn stats(self) -> UnitStats {
        use AttackKind::*;
        match self {
            UnitType::Knight => stats(50, 22, 25, 80, 1, 3, Blockable, false),
            UnitType::Scout => stats(40, 18, 8, 60, 2, 4, Blockable, false),
            UnitType::Assassin => stats(35, 18, 12, 70, 1, 4, Blockable, false),
            UnitType::Cleric => stats(24, 12, 0, 0, 5, 3, Heal, false),
            UnitType::Pyromancer => stats(30, 15, 0, 33, 3, 3, Unblockable, false),
            UnitType::Enchantress => stats(35, 0, 0, 0, 3, 3, Focus, false),
            UnitType::DragonspeakerMage => stats(30, 15, 0, 33, 3, 3, Unblockable, false),
            UnitType::DarkMagicWitch => stats(28, 24, 0, 20, 3, 3, Unblockable, false),
            UnitType::LightningWard => stats(56, 30, 18, 100, 4, 0, Unblockable, false),
            UnitType::BarrierWard => stats(32, 0, 0, 100, 2, 0, Focus, false),
            UnitType::MudGolem => stats(60, 20, 0, 0, 2, 5, Blockable, true),
            UnitType::GolemAmbusher => stats(60, 20, 0, 0, 3, 2, Blockable, false),
            UnitType::FrostGolem => stats(60, 0, 0, 0, 2, 2, Focus, false),
            UnitType::StoneGolem => stats(60, 0, 30, 0, 4, 2, Focus, false),
            UnitType::DragonTyrant => stats(68, 28, 16, 40, 3, 4, Unblockable, true),
            UnitType::Berserker => stats(42, 22, 0, 25, 1, 3, Blockable, false),
            UnitType::BeastRider => stats(38, 19, 15, 45, 1, 4, Blockable, false),
            UnitType::PoisonWisp => stats(30, 4, 0, 0, 2, 6, Focus, true),
            UnitType::Furgon => stats(48, 0, 0, 50, 1, 3, Summon, false),
            UnitType::Shrub => stats(0, 0, 0, 0, 0, 0, None, false),
        }
    }
}

/// The tiles an attack reaches, worked out from the attacker's tile and the tile it aims at.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Area {
    /// The tile aimed at.
    Tile,
    /// The tile aimed at and its 4 neighbors.
    Cross,
    /// Every tile within `reach` of the attacker, its own excluded.
    Around { reach: i32 },
    /// All 4 straight lines from the attacker at once, `reach` tiles each.
    Star { reach: i32 },
    /// `length` tiles of the straight line toward the tile aimed at.
    Line { length: i32 },
    /// The tiles the line of sight to the tile aimed at crosses (rule 5.5).
    Sight,
    /// Every unit of the attacker's own team, wherever it stands.
    Team,
}

/// Where an attack may be aimed.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Aim {
    /// The distances from the attacker it may aim at.
    Within { least: i32, most: i32 },
    /// The tile next to it in one of the 4 directions.
    Line,
    /// No choice of target: the tile given is ignored.
    Itself,
}

/// How a unit's ordinary attack is aimed and what it reaches (section 9's attacks table).
#[derive(Clone, Copy, Debug)]
pub struct Attack {
    pub aim: Aim,
    pub area: Area,
    /// Rule 5.4: only the first unit in the area is reached.
    pub first_only: bool,
    /// The effect a focus spell holds its targets under.
    pub focus: Option<FocusKind>,
    /// Rule 9.11: a hit adds 1 turn to the target's wait.
    pub stuns: bool,
}

const fn plain(aim: Aim, area: Area) -> Attack {
    Attack {
        aim,
        area,
        first_only: false,
        focus: None,
        stuns: false,
    }
}

const fn spell(aim: Aim, area: Area, focus: FocusKind) -> Attack {
    Attack {
        aim,
        area,
        first_only: false,
        focus: Some(focus),
        stuns: false,
    }
}

const fn within(least: i32, most: i32) -> Aim {
    Aim::Within { least, most }
}

const FIRE: Attack = plain(within(0, 3), Area::Cross);

impl UnitType {
    pub const fn attack(self) -> Option<Attack> {
        Some(match self {
            UnitType::Knight => plain(within(1, 1), Area::Tile),
            UnitType::Scout => Attack {
                first_only: true,
                ..plain(within(1, 6), Area::Sight)
            },
            UnitType::Assassin => plain(Aim::Itself, Area::Around { reach: 1 }),
            UnitType::Cleric => plain(Aim::Itself, Area::Team),
            UnitType::Pyromancer => FIRE,
            UnitType::Enchantress => {
                spell(Aim::Itself, Area::Around { reach: 2 }, FocusKind::Paralyze)
            }
            UnitType::DragonspeakerMage => FIRE,
            UnitType::DarkMagicWitch => plain(Aim::Line, Area::Line { length: 4 }),
            UnitType::LightningWard => plain(within(0, 3), Area::Tile),
            UnitType::BarrierWard => spell(within(0, 6), Area::Tile, FocusKind::Barrier),
            UnitType::MudGolem => plain(within(1, 1), Area::Tile),
            UnitType::GolemAmbusher => plain(within(4, 5), Area::Tile),
            UnitType::FrostGolem => spell(within(1, 4), Area::Tile, FocusKind::Paralyze),
            UnitType::StoneGolem => spell(within(0, 1), Area::Cross, FocusKind::Armor),
            UnitType::DragonTyrant => Attack {
                first_only: true,
                ..plain(Aim::Line, Area::Line { length: 3 })
            },
            UnitType::Berserker => Attack {
                stuns: true,
                ..plain(within(1, 1), Area::Tile)
            },
            UnitType::BeastRider => plain(Aim::Line, Area::Line { length: 2 }),
            UnitType::PoisonWisp => spell(Aim::Itself, Area::Star { reach: 2 }, FocusKind::Poison),
            UnitType::Furgon => plain(within(0, 2), Area::Cross),
            UnitType::Shrub => return None,
        })
    }

    /// Rule 4.4: units that never step aside.
    pub fn holds_ground(self) -> bool {
        matches!(
            self,
            UnitType::BeastRider
                | UnitType::Berserker
                | UnitType::DragonTyrant
                | UnitType::LightningWard
                | UnitType::BarrierWard
                | UnitType::Shrub
        )
    }

    pub fn is_mobile(self) -> bool {
        self.stats().movement > 0
    }

    /// Rule 3.12: whether the unit can deal damage, poison included.
    pub fn deals_damage(self) -> bool {
        let UnitStats { power, attack, .. } = self.stats();
        power > 0 && attack != AttackKind::Heal
    }

    /// Rule 3.12: whether the unit starts the game with the wait of a move: it deals damage and
    /// can move.
    pub fn opens_waiting(self) -> bool {
        self.deals_damage() && recovery_wait(self, true, false) > 0
    }

    /// Rules 3.12 and 4.4 as flags, for players' reference.
    pub fn traits(self) -> UnitTraits {
        UnitTraits {
            opens_waiting: self.opens_waiting(),
            holds_ground: self.holds_ground(),
        }
    }
}

/// Rules 6.2 and 6.3: the wait a unit takes after its turn. Immobile units have no movement half.
pub fn recovery_wait(kind: UnitType, moved: bool, attacked: bool) -> i32 {
    let recovery = kind.stats().recovery;
    if !kind.is_mobile() {
        return if attacked { recovery } else { 0 };
    }
    match (moved, attacked) {
        (true, true) => recovery,
        (true, false) => recovery / 2,
        (false, true) => (recovery + 1) / 2,
        (false, false) => 0,
    }
}

/// A unit as it takes the field: full Hit Points, facing the other side (rule 1.6), and nothing
/// else on it.
pub fn new_unit(side: Side, number: u32, kind: UnitType, tile: Tile) -> UnitState {
    let facing = kind.is_mobile().then_some(match side {
        Side::North => crate::types::Direction::S,
        Side::South => crate::types::Direction::N,
    });
    UnitState {
        id: UnitId { side, number },
        kind,
        side,
        x: tile.x,
        y: tile.y,
        facing,
        hp: kind.stats().hp,
        wait: 0,
        block_modifier: 0.0,
        focus: None,
        enraged: false,
        exhausted: false,
    }
}
