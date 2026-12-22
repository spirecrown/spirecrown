//! The WebAssembly binding of `spirecrown-engine`: the functions of the TypeScript package
//! `@spirecrown/engine`, under their TypeScript names, over plain JavaScript values.
//!
//! Values cross through serde-wasm-bindgen as `JSON.parse` would give them: a missing value is
//! `null`, never `undefined`, and a map is a plain object. Where the rules can refuse, a function
//! gives `{ ok: value }` or `{ refused: rule }`, and the package throws its `RuleError` for the
//! second, since wasm-bindgen can't export a class that extends `Error`. Input that isn't the
//! shape its type names throws an ordinary `Error`, and none of it may panic: built with
//! `panic = "abort"`, a panic traps, and an instance that has trapped can't be called again.
//!
//! That holds for arguments that are plain data: values from `JSON.parse`, a structured clone, or
//! the engine itself. An argument with a getter that throws, or a `Proxy`, can throw while
//! serde-wasm-bindgen reads it, and the exception unwinds through the WebAssembly without
//! running its cleanup; after enough of those, the instance traps.

use serde::de::value::{Error as ValueError, StrDeserializer};
use serde::de::{DeserializeOwned, IntoDeserializer};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use spirecrown_engine::{
    self as engine, Command, DEFAULT_TEAM, Direction, GameState, Level, Placement, RULES_VERSION,
    Refused, RuleError, Side, Summary, TEAM_PLACES, Tile, UnitId, UnitType,
};
use tsify::{Ts, Tsify};
use wasm_bindgen::prelude::*;

/// What a function the rules can refuse gives.
#[derive(Serialize, Tsify)]
#[serde(rename_all = "lowercase")]
pub enum Outcome<T> {
    Ok(T),
    /// The number, in docs/rules.md, of the rule broken.
    Refused(&'static str),
}

/// Plain JavaScript values, as `JSON.parse` gives them.
fn plain<T: Serialize + ?Sized>(value: &T) -> Result<JsValue, JsError> {
    let serializer = serde_wasm_bindgen::Serializer::new()
        .serialize_missing_as_null(true)
        .serialize_maps_as_objects(true);
    Ok(value.serialize(&serializer)?)
}

fn outcome<T: Serialize>(result: Result<T, RuleError>) -> Result<JsValue, JsError> {
    plain(&match result {
        Ok(value) => Outcome::Ok(value),
        Err(RuleError(rule)) => Outcome::Refused(rule),
    })
}

fn read<T: DeserializeOwned>(value: JsValue) -> Result<T, JsError> {
    Ok(serde_wasm_bindgen::from_value(value)?)
}

/// A unit named by its id. Anything that isn't an id, a string or not, names no unit on the
/// board, which breaks rule 3.2 as any absent unit does.
fn unit_id(value: &JsValue) -> Result<UnitId, RuleError> {
    let text = value.as_string().ok_or(RuleError("3.2"))?;
    text.parse().map_err(|_| RuleError("3.2"))
}

/// What the rules say about one unit of the state.
fn ask<T: Serialize>(
    state: Ts<GameState>,
    unit: &JsValue,
    question: impl FnOnce(&GameState, UnitId) -> Result<T, RuleError>,
) -> Result<JsValue, JsError> {
    let state = state.to_rust()?;
    outcome(unit_id(unit).and_then(|unit| question(&state, unit)))
}

/// A unit type by its name. Anything that isn't the name of a type, a string or not, is read as
/// a Shrub, which no team may field, so the team rules treat it as TypeScript did: it takes one
/// place, has no limit of its own, and breaks rule 2.1.
fn unit_type(name: Option<&str>) -> UnitType {
    let known = |name: &str| {
        let name: StrDeserializer<ValueError> = name.into_deserializer();
        UnitType::deserialize(name).ok()
    };
    name.and_then(known).unwrap_or(UnitType::Shrub)
}

fn any_unit_type<'de, D: Deserializer<'de>>(deserializer: D) -> Result<UnitType, D::Error> {
    Ok(unit_type(Some(&String::deserialize(deserializer)?)))
}

/// A unit of a formation as the team functions read it, with any string as its type.
#[derive(Deserialize)]
struct Member {
    #[serde(rename = "type", deserialize_with = "any_unit_type")]
    kind: UnitType,
    x: i32,
    y: i32,
}

fn members<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Vec<Placement>, D::Error> {
    let members = Vec::<Member>::deserialize(deserializer)?;
    Ok(members
        .into_iter()
        .map(|Member { kind, x, y }| Placement { kind, x, y })
        .collect())
}

fn formation(value: JsValue) -> Result<Vec<Placement>, JsError> {
    Ok(members(serde_wasm_bindgen::Deserializer::from(value))?)
}

/// A table of every unit type, as an object from each type's name to what `F` gives for it.
struct TypeTable<F>(F);

impl<F: Fn(UnitType) -> T, T: Serialize> Serialize for TypeTable<F> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_map(UnitType::ALL.map(|kind| (kind, (self.0)(kind))))
    }
}

/// Section 9's stats table.
#[wasm_bindgen(unchecked_return_type = "Record<UnitType, UnitStats>")]
pub fn units() -> Result<JsValue, JsError> {
    plain(&TypeTable(UnitType::stats))
}

/// Rules 3.12 and 4.4 for each unit type.
#[wasm_bindgen(unchecked_return_type = "Record<UnitType, UnitTraits>")]
pub fn traits() -> Result<JsValue, JsError> {
    plain(&TypeTable(UnitType::traits))
}

#[wasm_bindgen(js_name = defaultTeam, unchecked_return_type = "Placement[]")]
pub fn default_team() -> Result<JsValue, JsError> {
    plain(&DEFAULT_TEAM)
}

/// One of the computer's prepared teams, as the page reads it: its id, its formation as North
/// places it, and the levels that field it. The self-play numbers stay in Rust.
#[derive(Serialize, Tsify)]
pub struct ComputerTeam {
    pub id: String,
    pub formation: Vec<Placement>,
    pub levels: Vec<Level>,
}

#[wasm_bindgen(js_name = computerTeams, unchecked_return_type = "ComputerTeam[]")]
pub fn computer_teams() -> Result<JsValue, JsError> {
    let levels = Level::ALL.map(|level| (level, engine::computer_teams(level)));
    let teams: Vec<ComputerTeam> = engine::COMPUTER_TEAMS
        .iter()
        .map(|team| ComputerTeam {
            id: team.id.to_string(),
            formation: team.formation.to_vec(),
            levels: levels
                .iter()
                .filter(|(_, fielded)| fielded.iter().any(|each| each.id == team.id))
                .map(|&(level, _)| level)
                .collect(),
        })
        .collect();
    plain(&teams)
}

#[wasm_bindgen(js_name = teamPlaces)]
pub fn team_places() -> usize {
    TEAM_PLACES
}

#[wasm_bindgen(js_name = rulesVersion)]
pub fn rules_version() -> u32 {
    RULES_VERSION
}

#[derive(Deserialize)]
struct Setup {
    #[serde(deserialize_with = "members")]
    north: Vec<Placement>,
    #[serde(deserialize_with = "members")]
    south: Vec<Placement>,
    first: Side,
}

#[wasm_bindgen(js_name = createGame, unchecked_return_type = "Outcome<GameState>")]
pub fn create_game(
    #[wasm_bindgen(
        unchecked_param_type = "{ north: Placement[]; south: Placement[]; first: Side }"
    )]
    setup: JsValue,
) -> Result<JsValue, JsError> {
    let Setup {
        north,
        south,
        first,
    } = read(setup)?;
    outcome(engine::create_game(&north, &south, first))
}

/// What `apply` does with a command Rust's types can't hold, as the TypeScript engine did.
enum Order {
    Command(Command),
    /// A command to a unit that no id names, which breaks rule 3.2.
    NoUnit,
    /// A turn to a way that isn't N, E, S, or W, which breaks rule 1.3 once every other rule
    /// that applies to the turn is kept.
    NoWay(UnitId),
}

fn order(value: JsValue) -> Result<Order, JsError> {
    let error = match serde_wasm_bindgen::from_value(value.clone()) {
        Ok(command) => return Ok(Order::Command(command)),
        Err(error) => error,
    };
    let field = |name: &str| {
        js_sys::Reflect::get(&value, &JsValue::from_str(name))
            .ok()
            .and_then(|field| field.as_string())
    };
    match (field("unit").map(|unit| unit.parse()), field("type")) {
        (Some(Err(_)), _) => Ok(Order::NoUnit),
        (Some(Ok(unit)), Some(kind)) if kind == "face" => Ok(Order::NoWay(unit)),
        _ => Err(error.into()),
    }
}

const NO_ROLL: &str = "This attack needs a block draw (rule 5.15), and no roll was given.";

/// Applies a command. `roll` is called once per block draw; when it throws, the command stops
/// and its error is thrown on unchanged.
#[wasm_bindgen(unchecked_return_type = "Outcome<Applied>")]
pub fn apply(
    state: Ts<GameState>,
    #[wasm_bindgen(unchecked_param_type = "Command")] command: JsValue,
    #[wasm_bindgen(unchecked_param_type = "(() => number) | undefined")] roll: Option<
        js_sys::Function,
    >,
) -> Result<JsValue, JsValue> {
    let state = state.to_rust().map_err(JsError::from)?;
    let applied = match order(command)? {
        Order::Command(command) => {
            let mut thrown = None;
            let mut draw = || match roll.as_ref()?.call0(&JsValue::UNDEFINED) {
                Ok(number) if number.as_f64().is_some() => number.as_f64(),
                Ok(_) => {
                    let error = JsError::new("The roll gave something other than a number.");
                    thrown = Some(error.into());
                    None
                }
                Err(error) => {
                    thrown = Some(error);
                    None
                }
            };
            match engine::apply(&state, &command, &mut draw) {
                Ok(applied) => Ok(applied),
                Err(Refused::Rule(error)) => Err(error),
                Err(Refused::NoDraw) => {
                    return Err(thrown.unwrap_or_else(|| JsError::new(NO_ROLL).into()));
                }
            }
        }
        // A game that is over refuses every command first (rule 8.1).
        Order::NoUnit if state.result.is_some() => Err(RuleError("8.1")),
        Order::NoUnit => Err(RuleError("3.2")),
        // The rules that refuse the same turn the other way come first.
        Order::NoWay(unit) => {
            let turn = Command::Face {
                unit,
                direction: Direction::N,
            };
            match engine::apply(&state, &turn, &mut || None) {
                Err(Refused::Rule(error)) => Err(error),
                _ => Err(RuleError("1.3")),
            }
        }
    };
    Ok(outcome(applied)?)
}

/// What the computer opponent is asked for: its level, the seed of its draws, and its time.
#[derive(Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    pub level: Level,
    /// Any number; the same number gives the same draws, as JavaScript's `mulberry32` gave.
    pub seed: f64,
    /// How long Hard may search, in milliseconds from the call; with none, only `SEARCH_NODES`
    /// limits it.
    #[serde(default)]
    #[tsify(optional)]
    pub think_ms: Option<f64>,
}

#[wasm_bindgen(js_name = chooseCommand, unchecked_return_type = "Outcome<Command>")]
pub fn choose_command(state: Ts<GameState>, options: Ts<Choice>) -> Result<JsValue, JsError> {
    let state = state.to_rust()?;
    let Choice {
        level,
        seed,
        think_ms,
    } = options.to_rust()?;
    let mut random = engine::Mulberry32::from_number(seed);
    let until = think_ms.map(|ms| js_sys::Date::now() + ms);
    let mut out_of_time = || until.is_some_and(|until| js_sys::Date::now() >= until);
    outcome(engine::choose_command(
        &state,
        level,
        &mut || random.draw(),
        &mut out_of_time,
    ))
}

#[wasm_bindgen(unchecked_return_type = "Outcome<Abilities>")]
pub fn abilities(
    state: Ts<GameState>,
    #[wasm_bindgen(unchecked_param_type = "string")] unit: JsValue,
) -> Result<JsValue, JsError> {
    ask(state, &unit, engine::abilities)
}

#[wasm_bindgen(js_name = validateTeam)]
pub fn validate_team(
    #[wasm_bindgen(unchecked_param_type = "Placement[]")] team: JsValue,
) -> Result<Vec<String>, JsError> {
    let broken = engine::validate_team(&formation(team)?);
    Ok(broken.into_iter().map(String::from).collect())
}

#[wasm_bindgen(js_name = placesFor)]
pub fn places_for(#[wasm_bindgen(unchecked_param_type = "UnitType")] kind: JsValue) -> usize {
    engine::places_for(unit_type(kind.as_string().as_deref()))
}

#[wasm_bindgen(js_name = placesUsed)]
pub fn places_used(
    #[wasm_bindgen(unchecked_param_type = "Placement[]")] team: JsValue,
) -> Result<usize, JsError> {
    Ok(engine::places_used(&formation(team)?))
}

#[wasm_bindgen(js_name = unitLimit, unchecked_return_type = "number | null")]
pub fn unit_limit(
    #[wasm_bindgen(unchecked_param_type = "UnitType")] kind: JsValue,
) -> Result<JsValue, JsError> {
    plain(&engine::unit_limit(unit_type(kind.as_string().as_deref())))
}

#[wasm_bindgen(js_name = formationTiles, unchecked_return_type = "Tile[]")]
pub fn formation_tiles() -> Result<JsValue, JsError> {
    plain(&engine::formation_tiles())
}

#[wasm_bindgen(js_name = addBlocker, unchecked_return_type = "string | null")]
pub fn add_blocker(
    #[wasm_bindgen(unchecked_param_type = "Placement[]")] team: JsValue,
    #[wasm_bindgen(unchecked_param_type = "UnitType")] kind: JsValue,
) -> Result<JsValue, JsError> {
    plain(&engine::add_blocker(
        &formation(team)?,
        unit_type(kind.as_string().as_deref()),
    ))
}

#[wasm_bindgen(js_name = boardTiles, unchecked_return_type = "Tile[]")]
pub fn board_tiles() -> Result<JsValue, JsError> {
    plain(&engine::board_tiles())
}

/// Whether x and y name a tile of the board. Any numbers may be asked about, and only whole
/// ones name a tile, so 2^32 + 5 never passes for 5.
#[wasm_bindgen(js_name = isTile)]
pub fn is_tile(x: f64, y: f64) -> bool {
    // NaN and the infinities have no whole part, and a whole number past i32 saturates at one of
    // its ends, which are off the board.
    let whole = |number: f64| number.fract() == 0.0;
    whole(x) && whole(y) && engine::is_tile(x as i32, y as i32)
}

#[wasm_bindgen]
pub fn distance(a: Ts<Tile>, b: Ts<Tile>) -> Result<i32, JsError> {
    Ok(engine::distance(a.to_rust()?, b.to_rust()?))
}

#[wasm_bindgen(js_name = movableTiles, unchecked_return_type = "Outcome<Tile[]>")]
pub fn movable_tiles(
    state: Ts<GameState>,
    #[wasm_bindgen(unchecked_param_type = "string")] unit: JsValue,
) -> Result<JsValue, JsError> {
    ask(state, &unit, engine::movable_tiles)
}

#[wasm_bindgen(js_name = attackableTiles, unchecked_return_type = "Outcome<Tile[]>")]
pub fn attackable_tiles(
    state: Ts<GameState>,
    #[wasm_bindgen(unchecked_param_type = "string")] unit: JsValue,
) -> Result<JsValue, JsError> {
    ask(state, &unit, engine::attackable_tiles)
}

#[wasm_bindgen(js_name = attackArea, unchecked_return_type = "Outcome<Tile[]>")]
pub fn attack_area(
    state: Ts<GameState>,
    #[wasm_bindgen(unchecked_param_type = "string")] unit: JsValue,
    aimed: Ts<Tile>,
) -> Result<JsValue, JsError> {
    let aimed = aimed.to_rust()?;
    ask(state, &unit, |state, unit| {
        engine::attack_area(state, unit, aimed)
    })
}

#[wasm_bindgen(js_name = aimsAtSelf, unchecked_return_type = "Outcome<boolean>")]
pub fn aims_at_self(
    state: Ts<GameState>,
    #[wasm_bindgen(unchecked_param_type = "string")] unit: JsValue,
) -> Result<JsValue, JsError> {
    ask(state, &unit, engine::aims_at_self)
}

#[wasm_bindgen(unchecked_return_type = "Outcome<Forecast[]>")]
pub fn forecast(
    state: Ts<GameState>,
    #[wasm_bindgen(unchecked_param_type = "string")] unit: JsValue,
    aimed: Ts<Tile>,
) -> Result<JsValue, JsError> {
    let aimed = aimed.to_rust()?;
    ask(state, &unit, |state, unit| {
        engine::forecast(state, unit, aimed)
    })
}

#[wasm_bindgen(js_name = hitChance, unchecked_return_type = "Outcome<number>")]
pub fn hit_chance(
    state: Ts<GameState>,
    #[wasm_bindgen(unchecked_param_type = "string")] attacker: JsValue,
    #[wasm_bindgen(unchecked_param_type = "string")] target: JsValue,
) -> Result<JsValue, JsError> {
    ask(state, &attacker, |state, attacker| {
        engine::hit_chance(state, attacker, unit_id(&target)?)
    })
}

#[wasm_bindgen(unchecked_return_type = "Outcome<number>")]
pub fn damage(
    state: Ts<GameState>,
    #[wasm_bindgen(unchecked_param_type = "string")] attacker: JsValue,
    #[wasm_bindgen(unchecked_param_type = "string")] target: JsValue,
) -> Result<JsValue, JsError> {
    ask(state, &attacker, |state, attacker| {
        engine::damage(state, attacker, unit_id(&target)?)
    })
}

#[wasm_bindgen(js_name = canSpecial, unchecked_return_type = "Outcome<boolean>")]
pub fn can_special(
    state: Ts<GameState>,
    #[wasm_bindgen(unchecked_param_type = "string")] unit: JsValue,
) -> Result<JsValue, JsError> {
    ask(state, &unit, engine::can_special)
}

#[wasm_bindgen(unchecked_return_type = "Outcome<Effects>")]
pub fn effects(
    state: Ts<GameState>,
    #[wasm_bindgen(unchecked_param_type = "string")] unit: JsValue,
) -> Result<JsValue, JsError> {
    ask(state, &unit, engine::effects)
}

/// Every unit's id and status effects: what `effects` gives for each, for one reading of the state
/// rather than one a unit.
#[wasm_bindgen(js_name = allEffects, unchecked_return_type = "Outcome<[string, Effects][]>")]
pub fn all_effects(state: Ts<GameState>) -> Result<JsValue, JsError> {
    let state = state.to_rust()?;
    outcome(
        state
            .units
            .iter()
            .map(|unit| Ok((unit.id, engine::effects(&state, unit.id)?)))
            .collect::<Result<Vec<_>, _>>(),
    )
}

/// Adds one command, applied to `before` with the block draws `rolls`, to a game's summary. The
/// command is applied again here, so that its events never cross back from JavaScript: reading
/// them would cost the WebAssembly a deserializer for every kind of event.
#[wasm_bindgen(unchecked_return_type = "Outcome<Summary>")]
pub fn tally(
    #[wasm_bindgen(unchecked_param_type = "Summary | null")] summary: JsValue,
    before: Ts<GameState>,
    #[wasm_bindgen(unchecked_param_type = "Command")] command: JsValue,
    #[wasm_bindgen(unchecked_param_type = "number[]")] rolls: Vec<f64>,
) -> Result<JsValue, JsError> {
    let mut summary = if summary.is_null() {
        Summary::default()
    } else {
        read(summary)?
    };
    let before = before.to_rust()?;
    let mut rolls = rolls.into_iter();
    match engine::apply(&before, &read(command)?, &mut || rolls.next()) {
        Ok(applied) => {
            engine::tally(&mut summary, &before, &applied);
            outcome(Ok(summary))
        }
        Err(Refused::Rule(error)) => outcome::<Summary>(Err(error)),
        Err(Refused::NoDraw) => Err(JsError::new(NO_ROLL)),
    }
}

#[wasm_bindgen(js_name = turnTimeLimit)]
pub fn turn_time_limit(state: Ts<GameState>) -> Result<i32, JsError> {
    Ok(engine::turn_time_limit(&state.to_rust()?))
}
