# @spirecrown/engine

The rules of Spirecrown, as `docs/rules.md` numbers them, in plain TypeScript with no I/O. Everything else in the repo plays through it.

The same rules are written in Rust in `../crates/spirecrown-engine`, which passes the same fixtures and replays the games in `../crates/spirecrown-engine/tests/data/opponent-games.json` that this engine recorded. The next change makes this package a thin wrapper over that crate, built to WebAssembly, and removes the TypeScript rules. Until then a change to the rules here is made there too. `tests/opponent-games.test.ts` replays the recorded games here; `RECORD=1 pnpm --filter @spirecrown/engine test` records them again after a deliberate change to the opponent.

## Use

```ts
import { apply, createGame } from "@spirecrown/engine";

let state = createGame({ north, south, first: "north" });
({ state } = apply(state, { type: "move", unit: "n1", to: { x: 5, y: 5 } }));
```

- `createGame({ north, south, first })` starts a game from two formations, both written as the north side places them. It throws a `RuleError` for an illegal formation.
- `apply(state, command, roll?)` applies one command and returns the new state and the events it caused. It never changes the state it is given.
- `validateTeam(formation)` lists the numbers of the rules a formation breaks. Beside it, the team rules it is built on: `DEFAULT_TEAM` (rule 2.7), `TEAM_PLACES`, `placesFor(type)` and `placesUsed(formation)` (rules 2.1 and 2.2), `unitLimit(type)` (rule 2.5), `formationTiles()` (rule 1.5), and `addBlocker(formation, type)`, the rule that adding one more `type` would break.
- `movableTiles(state, unit)` and `attackableTiles(state, unit)` list where a unit can move and aim.
- `hitChance(state, attacker, target)` and `damage(state, attacker, target)` give what the game shows before an attack (rule 5.21).
- `attackArea(state, unit, aimed)` gives the tiles an aimed attack covers, `aimsAtSelf(state, unit)` whether the unit's attack has no choice of target, and `forecast(state, unit, aimed)` the chance, damage, and heal for every unit the attack would touch.
- `canSpecial(state, unit)` says whether the unit can make its special attack now.
- `chooseCommand(state, { level, random })` gives the computer opponent's next command for the side to move, at level `"easy"`, `"normal"`, or `"hard"`. It looks one turn ahead and draws only from the `random` it is given, so a seed replays its choices; `mulberry32(seed)` makes such a `random`, and `worth(type)` is the value it puts on each unit type.
- `effects(state, unit)` gives a unit's status effects, worked out from every focus on the board.
- `turnTimeLimit(state)` gives the turn's limit in seconds.
- `isTile(x, y)`, `boardTiles()`, `distance(a, b)`, and `UNITS`, the stats table, describe the board and the units.
- `RuleError` is what a refused command throws; its `rule` is the number of the rule broken.

## State and draws

A `GameState` is plain data: it survives `JSON.stringify` and `JSON.parse` unchanged, so it can be saved, sent, and compared. The engine draws no random numbers of its own. When an attack needs a block draw (rule 5.15), `apply` calls the `roll` it is given, once per draw, and never otherwise. Recording each command with the numbers its `roll` returned is enough to replay a game exactly.

## Fixtures

`../fixtures` holds the cases any engine for these rules must pass, in JSON, with `../fixtures/README.md` describing the format so that an engine in another language can run them too. `tests/fixtures.test.ts` runs them here, beside the tests in `tests/`, with `pnpm test`, and `cargo test` runs them against the Rust engine.
