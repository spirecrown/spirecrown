use std::fmt;
use std::ops::{Index, IndexMut};
use std::str::FromStr;

use serde::de::{self, Deserializer, Visitor};
use serde::{Deserialize, Serialize, Serializer};
#[cfg(feature = "typescript")]
use tsify::Tsify;

#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    North,
    South,
}

impl Side {
    pub fn other(self) -> Side {
        match self {
            Side::North => Side::South,
            Side::South => Side::North,
        }
    }
}

pub const SIDES: [Side; 2] = [Side::North, Side::South];

#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub enum Direction {
    N,
    E,
    S,
    W,
}

#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, Serialize, Deserialize)]
pub struct Tile {
    pub x: i32,
    pub y: i32,
}

#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum UnitType {
    Knight,
    Scout,
    Assassin,
    Cleric,
    Pyromancer,
    Enchantress,
    DragonspeakerMage,
    DarkMagicWitch,
    LightningWard,
    BarrierWard,
    MudGolem,
    GolemAmbusher,
    FrostGolem,
    StoneGolem,
    DragonTyrant,
    Berserker,
    BeastRider,
    PoisonWisp,
    Furgon,
    Shrub,
}

#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AttackKind {
    Blockable,
    Unblockable,
    Focus,
    Heal,
    Summon,
    None,
}

/// A unit type's numbers, from the stats table in docs/rules.md section 9.
#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub struct UnitStats {
    pub hp: i32,
    pub power: i32,
    pub armor: i32,
    pub blocking: i32,
    pub recovery: i32,
    pub movement: i32,
    pub teleports: bool,
    pub attack: AttackKind,
}

/// Rules 3.12 and 4.4 as flags of a unit type, for players' reference.
#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnitTraits {
    pub opens_waiting: bool,
    pub holds_ground: bool,
}

/// One unit of a formation. Both sides give theirs as the north side would (rule 1.5).
#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub struct Placement {
    #[serde(rename = "type")]
    pub kind: UnitType,
    pub x: i32,
    pub y: i32,
}

/// A placement, written short for formations kept in source.
pub const fn at(kind: UnitType, x: i32, y: i32) -> Placement {
    Placement { kind, x, y }
}

#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FocusKind {
    Paralyze,
    Poison,
    Barrier,
    Armor,
}

/// A unit's id, written "n1", "s2", ...: its side's letter and its number.
#[cfg_attr(feature = "typescript", derive(Tsify), tsify(type = "string"))]
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub struct UnitId {
    pub side: Side,
    pub number: u32,
}

impl fmt::Display for UnitId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let letter = match self.side {
            Side::North => 'n',
            Side::South => 's',
        };
        write!(f, "{letter}{}", self.number)
    }
}

/// An id that is not a unit id's own spelling.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct BadUnitId;

impl fmt::Display for BadUnitId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("not a unit id such as \"n1\"")
    }
}

impl std::error::Error for BadUnitId {}

impl FromStr for UnitId {
    type Err = BadUnitId;

    /// Reads only an id's own spelling: "n01" or "n+1" names no unit, as in TypeScript.
    fn from_str(text: &str) -> Result<Self, BadUnitId> {
        let side = match text.as_bytes().first() {
            Some(b'n') => Side::North,
            Some(b's') => Side::South,
            _ => return Err(BadUnitId),
        };
        let id = text[1..]
            .parse()
            .map(|number| UnitId { side, number })
            .map_err(|_| BadUnitId)?;
        if id.to_string() == text {
            Ok(id)
        } else {
            Err(BadUnitId)
        }
    }
}

impl Serialize for UnitId {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(self)
    }
}

impl<'de> Deserialize<'de> for UnitId {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct IdVisitor;
        impl Visitor<'_> for IdVisitor {
            type Value = UnitId;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("a unit id such as \"n1\"")
            }
            fn visit_str<E: de::Error>(self, text: &str) -> Result<UnitId, E> {
                text.parse()
                    .map_err(|_| E::custom(format!("bad unit id {text}")))
            }
        }
        deserializer.deserialize_str(IdVisitor)
    }
}

#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, PartialEq, Debug, Serialize, Deserialize)]
pub struct Focus {
    pub kind: FocusKind,
    /// Ids of the units this focus holds.
    pub targets: Vec<UnitId>,
}

#[cfg_attr(feature = "typescript", derive(Tsify), tsify(missing_as_null))]
#[derive(Clone, PartialEq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnitState {
    pub id: UnitId,
    #[serde(rename = "type")]
    pub kind: UnitType,
    pub side: Side,
    pub x: i32,
    pub y: i32,
    /// None for the wards and Shrubs, which face no direction.
    pub facing: Option<Direction>,
    pub hp: i32,
    /// Turns of its owner's still to sit out (rule 6.1).
    pub wait: i32,
    /// Rule 5.17. It decays by a factor of 0.9 (rule 5.19), so it is not always whole.
    pub block_modifier: f64,
    pub focus: Option<Focus>,
    /// Furgon only (rules 9.15 and 9.16).
    pub enraged: bool,
    pub exhausted: bool,
}

impl UnitState {
    pub fn tile(&self) -> Tile {
        Tile {
            x: self.x,
            y: self.y,
        }
    }
}

#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum WinBy {
    Units,
    Surrender,
}

#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DrawBy {
    Units,
    Passes,
    NoContact,
}

/// How a game ended. TypeScript names it `Result`, which Rust's own `Result` takes here.
#[cfg_attr(feature = "typescript", derive(Tsify), tsify(rename = "Result"))]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum GameResult {
    Win { winner: Side, by: WinBy },
    Draw { by: DrawBy },
}

/// What the unit commanded this turn has done so far (rule 3.3).
#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, PartialEq, Debug, Serialize, Deserialize)]
pub struct Acted {
    pub unit: UnitId,
    pub moved: bool,
    pub attacked: bool,
}

/// What the turn in progress has done that a later command or the turn's end looks back on.
#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, PartialEq, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnNotes {
    /// An attack has reached an opposing unit (rule 8.6).
    pub contact: bool,
    /// The commanded unit moved out of poison, so it cannot attack (rule 7.12).
    pub left_poison: bool,
    /// Units of the side to move that a stun gave a wait they did not have when the turn began.
    pub stunned: Vec<UnitId>,
}

/// One number for each side, as TypeScript's `Record<Side, number>`.
#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Debug, Default, Serialize, Deserialize)]
pub struct PerSide<T> {
    pub north: T,
    pub south: T,
}

impl<T> Index<Side> for PerSide<T> {
    type Output = T;
    fn index(&self, side: Side) -> &T {
        match side {
            Side::North => &self.north,
            Side::South => &self.south,
        }
    }
}

impl<T> IndexMut<Side> for PerSide<T> {
    fn index_mut(&mut self, side: Side) -> &mut T {
        match side {
            Side::North => &mut self.north,
            Side::South => &mut self.south,
        }
    }
}

/// The whole game. Its JSON shape is the one fixtures, stored games, and messages use.
#[cfg_attr(feature = "typescript", derive(Tsify), tsify(missing_as_null))]
#[derive(Clone, PartialEq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameState {
    pub units: Vec<UnitState>,
    pub to_move: Side,
    /// 1 for the game's first turn, rising by 1 with every turn of either player.
    pub turn: i32,
    pub acted: Option<Acted>,
    #[cfg_attr(feature = "typescript", tsify(type = "Result | null"))]
    pub result: Option<GameResult>,
    /// Each side's unit count when the game began (rule 3.15).
    pub starting_units: PerSide<i32>,
    /// The number the next unit of each side takes, so that a Shrub gets an id never used before.
    pub next_number: PerSide<u32>,
    /// Turns in a row in which no unit was commanded (rule 8.4).
    pub passes: i32,
    /// Turns in a row with no contact between opposing units (rule 8.5).
    pub quiet_turns: i32,
    pub notes: TurnNotes,
}

#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, PartialEq, Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Command {
    Move {
        unit: UnitId,
        to: Tile,
    },
    Attack {
        unit: UnitId,
        target: Tile,
    },
    /// The Assassin's Desperation Attack, the Mud Golem's quake, or the Furgon's Enraged Attack.
    Special {
        unit: UnitId,
    },
    /// Change direction, which ends the turn (rule 3.4).
    Face {
        unit: UnitId,
        direction: Direction,
    },
    Pass,
    Surrender {
        side: Side,
    },
    /// The turn's time ran out (rule 3.17).
    Timeout,
}

#[cfg_attr(feature = "typescript", derive(Tsify), tsify(missing_as_null))]
#[derive(Clone, PartialEq, Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum GameEvent {
    Move {
        unit: UnitId,
        to: Tile,
        /// The tiles the unit steps onto, in order, ending with `to`; empty for a teleport
        /// (rule 4.6), which passes through none.
        path: Vec<Tile>,
    },
    Attack {
        unit: UnitId,
        target: Option<Tile>,
        special: bool,
    },
    Hit {
        unit: UnitId,
        damage: i32,
        /// Rule 7.11: poison's damage, at its cast or at a turn's end, rather than a blow's.
        poison: bool,
    },
    Block {
        unit: UnitId,
    },
    Heal {
        unit: UnitId,
        amount: i32,
    },
    Effect {
        kind: FocusKind,
        unit: UnitId,
        on: bool,
    },
    Stun {
        unit: UnitId,
    },
    Summon {
        unit: UnitId,
        at: Tile,
    },
    Destroyed {
        unit: UnitId,
    },
    TurnEnd {
        side: Side,
    },
    Result {
        #[cfg_attr(feature = "typescript", tsify(type = "Result"))]
        result: GameResult,
    },
}

/// Status effects on a unit, worked out from every unit's focus.
#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, Copy, PartialEq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Effects {
    pub paralyzed: bool,
    pub poisoned: bool,
    pub barriered: bool,
    pub focusing: bool,
    pub armor_bonus: i32,
    pub power_bonus: i32,
}

#[cfg_attr(feature = "typescript", derive(Tsify))]
#[derive(Clone, PartialEq, Debug, Serialize, Deserialize)]
pub struct Applied {
    pub state: GameState,
    pub events: Vec<GameEvent>,
}

/// A command the rules do not allow, with the number, in docs/rules.md, of the rule it breaks.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct RuleError(pub &'static str);

impl fmt::Display for RuleError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "The command breaks rule {}.", self.0)
    }
}

impl std::error::Error for RuleError {}

/// Why `apply` did not apply a command. Either way the state it was given is unchanged.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Refused {
    /// The rules do not allow the command.
    Rule(RuleError),
    /// The command needed a block draw (rule 5.15) and the roll gave no number.
    NoDraw,
}

impl From<RuleError> for Refused {
    fn from(error: RuleError) -> Self {
        Refused::Rule(error)
    }
}

impl fmt::Display for Refused {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Refused::Rule(error) => error.fmt(f),
            Refused::NoDraw => {
                f.write_str("The command needs a block draw, and the roll gave none.")
            }
        }
    }
}

impl std::error::Error for Refused {}

/// JavaScript's `Math.round`: the nearest whole number, halves rounded up, so -2.5 gives -2. The
/// rules round damage this way, as the TypeScript engine does, so both give the same numbers.
pub fn js_round(value: f64) -> f64 {
    let floor = value.floor();
    if value - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    }
}
