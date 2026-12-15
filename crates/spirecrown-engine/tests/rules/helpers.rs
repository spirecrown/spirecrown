//! What the rule tests share: the Rust form of `engine/tests/helpers.ts`.
//!
//! Unit ids are written as strings ("n1"), as in the TypeScript tests, and the fields a test
//! sets on a unit are written as JSON, as the fixtures write them, so that a patch is an
//! `Object.assign` of the same names.

#![allow(dead_code)]

use std::fmt::Display;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use spirecrown_engine::{
    Abilities, Acted, Applied, Effects, Placement, Refused, RuleError, UnitId, UnitState,
};

pub use spirecrown_engine::Direction::{E, N, S, W};
pub use spirecrown_engine::Side::{North, South};
pub use spirecrown_engine::UnitType::*;
pub use spirecrown_engine::{Command, Direction, GameEvent, GameState, Side, Tile, UnitType};

// Rule 2.7: the team the web game gives both sides.
pub use spirecrown_engine::DEFAULT_TEAM;

/// A path written from the crate's folder, as `../../fixtures`.
pub fn from_crate(path: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(path)
}

/// The nineteen unit types of section 9, in the stats table's order.
pub const TYPES: [UnitType; 19] = [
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
];

/// The JSON name of a unit type, as the fixtures write it ("dragonspeaker-mage").
pub fn type_name(kind: UnitType) -> String {
    serde_json::to_value(kind)
        .expect("a unit type is JSON")
        .as_str()
        .expect("a unit type is a string")
        .to_string()
}

/// The unit id a string names ("n1", "s2").
pub fn id(text: &str) -> UnitId {
    serde_json::from_value(Value::String(text.to_string()))
        .unwrap_or_else(|error| panic!("{text} is not a unit id: {error}"))
}

/// The string a unit id is written as.
pub fn name(unit: UnitId) -> String {
    serde_json::to_value(unit)
        .expect("a unit id is JSON")
        .as_str()
        .expect("a unit id is a string")
        .to_string()
}

pub fn tile(x: i32, y: i32) -> Tile {
    Tile { x, y }
}

/// No tiles, for comparing with a list that must be empty.
pub fn no_tiles() -> Vec<Tile> {
    Vec::new()
}

pub fn tiles(pairs: &[(i32, i32)]) -> Vec<Tile> {
    pairs.iter().map(|&(x, y)| tile(x, y)).collect()
}

/// Every grid point whose distance from the center is between least and most.
pub fn ring(cx: i32, cy: i32, least: i32, most: i32) -> Vec<Tile> {
    let mut found = Vec::new();
    for x in cx - most..=cx + most {
        for y in cy - most..=cy + most {
            let far = (x - cx).abs() + (y - cy).abs();
            if far >= least && far <= most {
                found.push(tile(x, y));
            }
        }
    }
    found
}

fn in_order(mut list: Vec<Tile>) -> Vec<Tile> {
    list.sort_by_key(|tile| (tile.y, tile.x));
    list
}

/// Expects the same tiles, in any order.
#[track_caller]
pub fn expect_tiles(actual: Vec<Tile>, expected: Vec<Tile>) {
    assert_eq!(in_order(actual), in_order(expected));
}

/// A position: a game as `create_game` makes it, then edited. The fixtures use the same shape.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Setup {
    pub north: Vec<Placement>,
    pub south: Vec<Placement>,
    pub first: Side,
    /// Unit ids to the fields to overwrite on that unit.
    #[serde(default)]
    pub patch: Map<String, Value>,
    #[serde(default)]
    pub clear_waits: bool,
}

/// A command and the numbers its block draws must give, in order. The fixtures' steps have the
/// same shape.
#[derive(Clone, Debug, Deserialize)]
pub struct Step {
    pub command: Command,
    #[serde(default)]
    pub rolls: Vec<f64>,
}

/// A unit of the state, which must be there.
#[track_caller]
pub fn unit<'a>(state: &'a GameState, unit: &str) -> &'a UnitState {
    let wanted = id(unit);
    state
        .units
        .iter()
        .find(|candidate| candidate.id == wanted)
        .unwrap_or_else(|| panic!("no unit {unit}"))
}

pub fn has(state: &GameState, unit: &str) -> bool {
    let wanted = id(unit);
    state.units.iter().any(|candidate| candidate.id == wanted)
}

/// The ids of the units on the board, in the state's order.
pub fn unit_ids(state: &GameState) -> Vec<String> {
    state.units.iter().map(|each| name(each.id)).collect()
}

pub fn shrub_tiles(state: &GameState) -> Vec<Tile> {
    state
        .units
        .iter()
        .filter(|each| each.kind == Shrub)
        .map(|each| tile(each.x, each.y))
        .collect()
}

/// The ids a unit's focus holds, sorted as strings, or none when it is not focusing.
pub fn holds(state: &GameState, unit_id: &str) -> Vec<String> {
    let mut held: Vec<String> = unit(state, unit_id)
        .focus
        .iter()
        .flat_map(|focus| focus.targets.iter().map(|target| name(*target)))
        .collect();
    held.sort();
    held
}

/// The unit with the fields of `fields` written over its own, as `Object.assign` does.
fn overlay(unit: &UnitState, fields: &Value) -> UnitState {
    let mut json = serde_json::to_value(unit).expect("a unit is JSON");
    json.as_object_mut()
        .expect("a unit is an object")
        .extend(fields.as_object().expect("fields are an object").clone());
    serde_json::from_value(json).expect("the fields fit a unit")
}

/// A copy of the state with the fields of each listed unit overwritten. `patch` maps unit ids to
/// objects of fields, in the names of the fixtures (`hp`, `blockModifier`, `facing`, `type`...).
#[track_caller]
pub fn patched(state: &GameState, patch: Value) -> GameState {
    let mut next = state.clone();
    for (key, fields) in patch.as_object().expect("a patch is an object") {
        let wanted = id(key);
        let slot = next
            .units
            .iter_mut()
            .find(|candidate| candidate.id == wanted)
            .unwrap_or_else(|| panic!("no unit {key}"));
        *slot = overlay(slot, fields);
    }
    next
}

/// Clears the waits first, so that a patch can still set one.
#[track_caller]
pub fn position(setup: &Setup) -> GameState {
    let mut state = spirecrown_engine::create_game(&setup.north, &setup.south, setup.first)
        .unwrap_or_else(|error| panic!("the setup is not a game: {error:?}"));
    if setup.clear_waits {
        for each in &mut state.units {
            each.wait = 0;
        }
    }
    patched(&state, Value::Object(setup.patch.clone()))
}

pub fn place(kind: UnitType, x: i32, y: i32) -> Placement {
    Placement { kind, x, y }
}

/// A legal formation of these types, on rows 0 and 1.
pub fn formation(types: &[UnitType]) -> Vec<Placement> {
    types
        .iter()
        .enumerate()
        .map(|(index, &kind)| Placement {
            kind,
            x: 2 + (index % 7) as i32,
            y: (index / 7) as i32,
        })
        .collect()
}

/// A formation of the same unit type `count` times.
pub fn many(kind: UnitType, count: usize) -> Vec<UnitType> {
    vec![kind; count]
}

/// One unit of an arena: its type, the tile it stands on, and any other fields to set.
#[derive(Clone, Debug)]
pub struct Piece {
    pub kind: UnitType,
    pub x: i32,
    pub y: i32,
    pub fields: Value,
}

pub fn p(kind: UnitType, x: i32, y: i32) -> Piece {
    Piece {
        kind,
        x,
        y,
        fields: json!({}),
    }
}

impl Piece {
    /// The same piece with more fields set, written as a JSON object.
    pub fn with(mut self, fields: Value) -> Piece {
        self.fields
            .as_object_mut()
            .expect("fields are an object")
            .extend(fields.as_object().expect("fields are an object").clone());
        self
    }

    fn patch(&self) -> Value {
        let mut patch = json!({ "x": self.x, "y": self.y });
        patch.as_object_mut().expect("a patch is an object").extend(
            self.fields
                .as_object()
                .expect("fields are an object")
                .clone(),
        );
        patch
    }
}

/// A knight far from the middle, so that its side keeps a mobile unit it can command.
pub fn north_spare() -> Piece {
    p(Knight, 8, 0)
}

pub fn south_spare() -> Piece {
    p(Knight, 2, 10)
}

/// A position with every unit on the tile given, in real board coordinates, and no waits.
#[track_caller]
pub fn arena_first(
    north: impl Into<Vec<Piece>>,
    south: impl Into<Vec<Piece>>,
    first: Side,
) -> GameState {
    let (north, south) = (north.into(), south.into());
    let mut patch = Map::new();
    for (prefix, pieces) in [('n', &north), ('s', &south)] {
        for (index, piece) in pieces.iter().enumerate() {
            patch.insert(format!("{prefix}{}", index + 1), piece.patch());
        }
    }
    let kinds =
        |pieces: &[Piece]| formation(&pieces.iter().map(|piece| piece.kind).collect::<Vec<_>>());
    position(&Setup {
        north: kinds(&north),
        south: kinds(&south),
        first,
        patch,
        clear_waits: true,
    })
}

/// North moves first.
#[track_caller]
pub fn arena(north: impl Into<Vec<Piece>>, south: impl Into<Vec<Piece>>) -> GameState {
    arena_first(north, south, North)
}

/// What `state.acted` holds after one unit has acted.
pub fn acted(unit: &str, moved: bool, attacked: bool) -> Option<Acted> {
    Some(Acted {
        unit: id(unit),
        moved,
        attacked,
    })
}

pub const PASS: Command = Command::Pass;

pub const TIMEOUT: Command = Command::Timeout;

pub fn mv(unit: &str, x: i32, y: i32) -> Command {
    Command::Move {
        unit: id(unit),
        to: tile(x, y),
    }
}

/// An attack with no choice of target is aimed at the attacker's own tile.
pub fn attack(unit: &str, x: i32, y: i32) -> Command {
    Command::Attack {
        unit: id(unit),
        target: tile(x, y),
    }
}

pub fn special(unit: &str) -> Command {
    Command::Special { unit: id(unit) }
}

pub fn face(unit: &str, direction: Direction) -> Command {
    Command::Face {
        unit: id(unit),
        direction,
    }
}

pub fn surrender(side: Side) -> Command {
    Command::Surrender { side }
}

/// `n` passes.
pub fn passes_of(count: usize) -> Vec<Command> {
    vec![PASS; count]
}

/// Applies a command that needs no block draw, which gives none: an attack that asks for one is
/// refused with `NoDraw`.
pub fn try_apply(state: &GameState, command: &Command) -> Result<Applied, Refused> {
    spirecrown_engine::apply(state, command, &mut || None)
}

/// As `try_apply`, for a command that must be accepted.
#[track_caller]
pub fn applied(state: &GameState, command: &Command) -> Applied {
    try_apply(state, command)
        .unwrap_or_else(|refused| panic!("{command:?} was refused: {refused:?}"))
}

/// Applies commands that need no block draw.
#[track_caller]
pub fn play(state: &GameState, commands: impl IntoIterator<Item = Command>) -> GameState {
    commands
        .into_iter()
        .fold(state.clone(), |current, command| {
            applied(&current, &command).state
        })
}

/// Applies one command with a roll that gives the same number for every draw.
#[track_caller]
pub fn apply_always(state: &GameState, command: &Command, draw: f64) -> Applied {
    spirecrown_engine::apply(state, command, &mut || Some(draw))
        .unwrap_or_else(|refused| panic!("{command:?} was refused: {refused:?}"))
}

/// Applies one command, which must draw exactly these numbers, in this order.
#[track_caller]
pub fn apply_rolls(state: &GameState, command: &Command, draws: &[f64]) -> Applied {
    let mut left = draws.iter().copied();
    let done =
        spirecrown_engine::apply(state, command, &mut || left.next()).unwrap_or_else(|refused| {
            match refused {
                Refused::NoDraw => panic!("the engine drew more numbers than the test gave"),
                other => panic!("{command:?} was refused: {other:?}"),
            }
        });
    assert_eq!(left.next(), None, "the engine left a number unused");
    done
}

#[track_caller]
pub fn play_rolls(state: &GameState, command: Command, draws: &[f64]) -> GameState {
    apply_rolls(state, &command, draws).state
}

/// The rule a refusal names, or none for a refusal that is not a rule's.
pub fn rule_of(refused: &Refused) -> Option<&'static str> {
    match refused {
        Refused::Rule(RuleError(rule)) => Some(*rule),
        _ => None,
    }
}

/// Expects a refusal that names this rule.
#[track_caller]
pub fn expect_refused(result: Result<Applied, Refused>, rule: &str) {
    match result {
        Err(refused) => assert_eq!(rule_of(&refused), Some(rule), "refused as {refused:?}"),
        Ok(_) => panic!("the command was accepted, not refused as breaking rule {rule}"),
    }
}

/// Expects a refusal by some rule.
#[track_caller]
pub fn expect_refused_any(result: Result<Applied, Refused>) {
    match result {
        Err(refused) => assert!(
            rule_of(&refused).is_some(),
            "refused, but not by a rule: {refused:?}"
        ),
        Ok(_) => panic!("the command was accepted, not refused"),
    }
}

/// Whether `actual` matches `expected` as Vitest's `toMatchObject` judges it: numbers by value,
/// objects by the keys expected, arrays element by element.
pub fn matches(actual: &Value, expected: &Value) -> bool {
    match (actual, expected) {
        (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
        (Value::Object(a), Value::Object(b)) => b
            .iter()
            .all(|(key, value)| a.get(key).is_some_and(|got| matches(got, value))),
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(got, value)| matches(got, value))
        }
        _ => actual == expected,
    }
}

/// `toMatchObject`: every field `expected` names must be what `actual` is, in its JSON form.
#[track_caller]
pub fn assert_matches(actual: &impl Serialize, expected: Value) {
    let actual = serde_json::to_value(actual).expect("the value is JSON");
    assert!(
        matches(&actual, &expected),
        "expected {expected} within {actual}"
    );
}

/// `toMatchObject` on one unit of a state.
#[track_caller]
pub fn assert_unit(state: &GameState, unit_id: &str, expected: Value) {
    let actual = serde_json::to_value(unit(state, unit_id)).expect("a unit is JSON");
    assert!(
        matches(&actual, &expected),
        "unit {unit_id}: expected {expected} within {actual}"
    );
}

/// `toBeCloseTo(expected, 9)`.
#[track_caller]
pub fn assert_close(actual: f64, expected: f64) {
    assert_close_because(
        actual,
        expected,
        format_args!("{actual} is not close to {expected}"),
    );
}

/// `assert_close`, failing with the case's own message.
#[track_caller]
pub fn assert_close_because(actual: f64, expected: f64, message: impl Display) {
    assert!((actual - expected).abs() < 0.5e-9, "{message}");
}

/// The queries of the engine, with unit ids written as strings and a unit that is not there a
/// failure of the test.
pub fn hit_chance(state: &GameState, attacker: &str, target: &str) -> i32 {
    spirecrown_engine::hit_chance(state, id(attacker), id(target)).expect("both units are there")
}

pub fn damage(state: &GameState, attacker: &str, target: &str) -> i32 {
    spirecrown_engine::damage(state, id(attacker), id(target)).expect("both units are there")
}

pub fn attackable_tiles(state: &GameState, unit: &str) -> Vec<Tile> {
    spirecrown_engine::attackable_tiles(state, id(unit)).expect("the unit is there")
}

pub fn movable_tiles(state: &GameState, unit: &str) -> Vec<Tile> {
    spirecrown_engine::movable_tiles(state, id(unit)).expect("the unit is there")
}

pub fn aims_at_self(state: &GameState, unit: &str) -> bool {
    spirecrown_engine::aims_at_self(state, id(unit)).expect("the unit is there")
}

/// What an attack would do to one unit it reaches (rule 5.21), with the unit's id as a string.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Reach {
    pub unit: String,
    pub chance: i32,
    pub damage: i32,
    pub heal: i32,
}

pub fn forecast(state: &GameState, unit: &str, aimed: Tile) -> Vec<Reach> {
    spirecrown_engine::forecast(state, id(unit), aimed)
        .expect("the unit is there")
        .into_iter()
        .map(|each| Reach {
            unit: name(each.unit),
            chance: each.chance,
            damage: each.damage,
            heal: each.heal,
        })
        .collect()
}

pub fn attack_area(state: &GameState, unit: &str, aimed: Tile) -> Vec<Tile> {
    spirecrown_engine::attack_area(state, id(unit), aimed).expect("the unit is there")
}

pub fn can_special(state: &GameState, unit: &str) -> bool {
    spirecrown_engine::can_special(state, id(unit)).expect("the unit is there")
}

pub fn effects(state: &GameState, unit: &str) -> Effects {
    spirecrown_engine::effects(state, id(unit)).expect("the unit is there")
}

pub fn abilities(state: &GameState, unit: &str) -> Abilities {
    spirecrown_engine::abilities(state, id(unit)).expect("the unit is there")
}
