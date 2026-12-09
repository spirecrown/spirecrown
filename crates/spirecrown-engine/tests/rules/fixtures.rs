//! The fixtures of `fixtures/*.json`, run natively: the Rust form of
//! `engine/tests/fixtures.test.ts`. `fixtures/README.md` describes the format.
//!
//! The TypeScript runner makes one test of each case. Here each file is one test that runs every
//! case of it and, when some fail, names them all by their titles (the rules, then the name).

use std::fs;
use std::path::PathBuf;

use serde::Deserialize;
use serde_json::Value;
use spirecrown_engine::{Command, Refused, apply};

use crate::helpers::*;

#[derive(Deserialize)]
struct Step {
    command: Command,
    #[serde(default)]
    rolls: Vec<f64>,
}

/// One case of fixtures/*.json.
#[derive(Deserialize)]
struct Fixture {
    name: String,
    rules: Vec<String>,
    setup: Setup,
    steps: Vec<Step>,
    expect: Value,
}

impl Fixture {
    /// The case's title, as the TypeScript runner gives it.
    fn title(&self) -> String {
        format!("{}: {}", self.rules.join(", "), self.name)
    }
}

fn folder() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures")
}

fn load(file: &str) -> Vec<Fixture> {
    let text = fs::read_to_string(folder().join(file))
        .unwrap_or_else(|error| panic!("cannot read fixtures/{file}: {error}"));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("fixtures/{file}: {error}"))
}

/// Applies one step, which must draw exactly the numbers it lists. A refusal is the inner error.
fn take(state: &GameState, step: &Step) -> Result<Result<GameState, Refused>, String> {
    let mut left = step.rolls.iter().copied();
    let applied = apply(state, &step.command, &mut || left.next());
    match applied {
        Err(Refused::NoDraw) => Err("the engine drew more numbers than the step gave".into()),
        Err(refused) => Ok(Err(refused)),
        Ok(_) if left.next().is_some() => Err("the engine left a number of the step unused".into()),
        Ok(done) => Ok(Ok(done.state)),
    }
}

/// Checks the position after the last step against whichever keys `expect` has.
fn check(state: &GameState, expect: &Value) -> Result<(), String> {
    for (key, fields) in expect
        .get("units")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
    {
        let there = has(state, key);
        if fields.is_null() {
            if there {
                return Err(format!("{key} is still on the board"));
            }
        } else if !there {
            return Err(format!("{key} is gone"));
        } else {
            let got = serde_json::to_value(unit(state, key)).expect("a unit is JSON");
            if !matches(&got, fields) {
                return Err(format!("{key}: expected {fields} within {got}"));
            }
        }
    }
    for (key, fields) in expect
        .get("effects")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
    {
        let got = serde_json::to_value(effects(state, key)).expect("effects are JSON");
        if !matches(&got, fields) {
            return Err(format!("effects of {key}: expected {fields} within {got}"));
        }
    }
    if let Some(side) = expect.get("toMove") {
        let got = serde_json::to_value(state.to_move).expect("a side is JSON");
        if &got != side {
            return Err(format!("toMove: expected {side}, got {got}"));
        }
    }
    if let Some(result) = expect.get("result") {
        let got = serde_json::to_value(state.result).expect("a result is JSON");
        if &got != result {
            return Err(format!("result: expected {result}, got {got}"));
        }
    }
    Ok(())
}

/// Runs one case: its setup, its steps, then its expectation.
fn run(fixture: &Fixture) -> Result<(), String> {
    let mut steps: Vec<&Step> = fixture.steps.iter().collect();
    let expected_rule = fixture.expect.get("error").and_then(Value::as_str);
    let refused = if expected_rule.is_some() {
        steps.pop()
    } else {
        None
    };
    let mut state = position(&fixture.setup);
    for step in steps {
        state = take(&state, step)?
            .map_err(|refused| format!("a step before the last was refused: {refused:?}"))?;
    }
    match (refused, expected_rule) {
        (Some(step), Some(rule)) => match take(&state, step)? {
            Err(got) if rule_of(&got) == Some(rule) => Ok(()),
            Err(got) => Err(format!("refused as {got:?}, not as rule {rule}")),
            Ok(_) => Err(format!("accepted, not refused as breaking rule {rule}")),
        },
        _ => check(&state, &fixture.expect),
    }
}

/// Runs every case of one file, and fails naming each case that fails.
fn run_file(file: &str) {
    let cases = load(file);
    assert!(!cases.is_empty(), "fixtures/{file} has no cases");
    let failures: Vec<String> = cases
        .iter()
        .filter_map(|case| {
            run(case)
                .err()
                .map(|why| format!("  {}: {why}", case.title()))
        })
        .collect();
    assert!(
        failures.is_empty(),
        "{} of {} cases of fixtures/{file} failed:\n{}",
        failures.len(),
        cases.len(),
        failures.join("\n")
    );
}

/// fixtures/attacks.json
#[test]
fn fixtures_attacks() {
    run_file("attacks.json");
}

/// fixtures/blocking.json
#[test]
fn fixtures_blocking() {
    run_file("blocking.json");
}

/// fixtures/board.json
#[test]
fn fixtures_board() {
    run_file("board.json");
}

/// fixtures/damage.json
#[test]
fn fixtures_damage() {
    run_file("damage.json");
}

/// fixtures/endings.json
#[test]
fn fixtures_endings() {
    run_file("endings.json");
}

/// fixtures/movement.json
#[test]
fn fixtures_movement() {
    run_file("movement.json");
}

/// fixtures/recovery.json
#[test]
fn fixtures_recovery() {
    run_file("recovery.json");
}

/// fixtures/status.json
#[test]
fn fixtures_status() {
    run_file("status.json");
}

/// fixtures/team.json
#[test]
fn fixtures_team() {
    run_file("team.json");
}

/// fixtures/turn.json
#[test]
fn fixtures_turn() {
    run_file("turn.json");
}

/// fixtures/units.json
#[test]
fn fixtures_units() {
    run_file("units.json");
}

/// fixtures: every .json file of fixtures/ has a test above
#[test]
fn fixtures_every_file_has_a_test() {
    let tested = [
        "attacks", "blocking", "board", "damage", "endings", "movement", "recovery", "status",
        "team", "turn", "units",
    ];
    let mut found: Vec<String> = fs::read_dir(folder())
        .expect("fixtures/ is there")
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .filter_map(|file| file.strip_suffix(".json").map(String::from))
        .collect();
    found.sort();
    assert_eq!(found, tested);
}
