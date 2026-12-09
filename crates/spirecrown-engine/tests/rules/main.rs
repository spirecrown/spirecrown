//! The rules of Spirecrown, tested: every test of `engine/tests/*.test.ts` in Rust, the fixtures
//! of `fixtures/*.json`, and the checks that only the Rust crate needs.
//!
//! One binary, with a module for each TypeScript test file. Each test's doc comment carries the
//! title of the TypeScript test it ports, rule number first, so that a list of the TypeScript
//! titles can be checked against these comments and show none missing. A TypeScript test that
//! runs several cases (`it.each`) is one Rust test that loops over them, naming the case in the
//! failure message, and carries the TypeScript title with its placeholders (`%s`, `%i`).

mod abilities;
mod attacks;
mod blocking;
mod board;
mod damage;
mod endings;
mod fixtures;
mod helpers;
mod input;
mod movement;
mod opponent;
mod opponent_games;
mod random;
mod recovery;
mod roll;
mod status;
mod team;
mod timer;
mod turn;
mod units;
