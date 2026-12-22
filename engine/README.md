# @spirecrown/engine

The rules of Spirecrown, as `docs/rules.md` numbers them, for TypeScript. Everything else in the repo plays through it.

The rules are written once, in Rust, in `../crates/spirecrown-engine`. This package loads their WebAssembly build, made from `../crates/spirecrown-wasm`, and gives every other package the same synchronous functions it always has. Its types (`GameState`, `Command`, and the rest) are generated from the Rust ones, so a change of shape in Rust is a type error here and in every package that uses them.

## Use

```ts
import { apply, createGame } from "@spirecrown/engine";

let state = createGame({ north, south, first: "north" });
({ state } = apply(state, { type: "move", unit: "n1", to: { x: 5, y: 5 } }));
```

- `createGame({ north, south, first })` starts a game from two formations, both written as the north side places them. It throws a `RuleError` for an illegal formation.
- `apply(state, command, roll?)` applies one command and returns the new state and the events it caused. It never changes the state it is given. A move event lists the tiles of its path (rule 4.8), so a board can walk it, and a hit event says whether the damage was poison's (`poison`, rule 7.11) rather than a blow's.
- `validateTeam(formation)` lists the numbers of the rules a formation breaks. Beside it, the team rules it is built on: `DEFAULT_TEAM` (rule 2.7), `TEAM_PLACES`, `placesFor(type)` and `placesUsed(formation)` (rules 2.1 and 2.2), `unitLimit(type)` (rule 2.5), `formationTiles()` (rule 1.5), and `addBlocker(formation, type)`, the rule that adding one more `type` would break.
- `COMPUTER_TEAMS` lists the computer's prepared teams: an id, the formation, and the levels (`beginner`, `easy`, `normal`, `hard`) that field each one. The levels come from the teams' self-play record in `crates/spirecrown-engine/src/computer_teams.rs`.
- `movableTiles(state, unit)` and `attackableTiles(state, unit)` list where a unit can move and aim, and `abilities(state, unit)` says which kinds of command it can be given now: `{ move, attack, special, face }`, each as `apply` would judge it.
- `hitChance(state, attacker, target)` and `damage(state, attacker, target)` give what the game shows before an attack (rule 5.21).
- `attackArea(state, unit, aimed)` gives the tiles an aimed attack covers, `aimsAtSelf(state, unit)` whether the unit's attack has no choice of target, and `forecast(state, unit, aimed)` the chance, damage, and heal for every unit the attack would touch, with how they are worked out: `guard` for the chance to block, `harm` for the damage, and `barrier` when a Barrier stops the attack.
- `tally(summary, before, command, rolls)` adds one command, applied to `before` with the block draws `rolls`, to a game's summary (null for the first): for each side the attacks made, damage dealt, taken, and done to its own units, units lost, blocks made, and the damage and blocks its chances were worth, in hundredths.
- `canSpecial(state, unit)` says whether the unit can make its special attack now.
- `chooseCommand(state, { level, seed, thinkMs? })` gives the computer opponent's next command for the side to move, at level `"beginner"`, `"easy"`, `"normal"`, or `"hard"`. The first three look one turn ahead; Hard looks three turns ahead, its own, the opponent's reply, and its own next, within a fixed count of positions, and, given `thinkMs`, stops deepening once that many milliseconds have passed. It draws only from `seed`, so without `thinkMs` the same seed gives the same command. Any number is a seed, read as the old `mulberry32` read it: -1 draws as 2^32 − 1 does, 2^32 + 7 as 7.
- `effects(state, unit)` gives a unit's status effects, worked out from every focus on the board.
- `turnTimeLimit(state)` gives the turn's limit in seconds.
- `isTile(x, y)`, `boardTiles()`, `distance(a, b)`, `UNITS`, the stats table, and `TRAITS`, rules 3.12 and 4.4 as flags (`opensWaiting`, `holdsGround`), describe the board and the units.
- `RULES_VERSION` is the version of the rules a recorded game was played under. A recorded game carries it, and a game under another version isn't replayed; the crate raises it in any change after which a record could replay differently.
- `RuleError` is what a refused command throws; its `rule` is the number of the rule broken.

Two things changed when the rules moved to Rust. `chooseCommand` takes a seed where it took a `random` function, since a number crosses into WebAssembly, to a Worker, and over the network, and a function crosses none of them; and `abilities` is new, so that the board asks once rather than trying a command on every tile. `mulberry32` and `worth` left the package, since only the old engine's own tests used them; the crate keeps both.

## Refusals and errors

The WebAssembly gives `{ ok: value }` or `{ refused: rule }` wherever the rules can refuse, and this package throws a `RuleError` for the second, since a class that extends `Error` can't come from WebAssembly. As the TypeScript engine did, a unit type the game doesn't know breaks rule 2.1, anything that isn't a unit's id names no unit and breaks rule 3.2, and a turn to a way that isn't N, E, S, or W breaks rule 1.3 once every other rule on turning is kept. `isTile` answers for any numbers, and only whole numbers on the board are tiles.

Anything else malformed, such as a command of an unknown type, throws an ordinary `Error`. So does an attack that needs a block draw when no `roll` was given (rule 5.15). A `roll` that throws stops the command, and its own error reaches the caller unchanged. None of these harms the engine: the next call works as before.

All of this holds for arguments that are plain data, as `JSON.parse`, a structured clone, or the engine itself gives them. An argument with a getter that throws, or a `Proxy`, can throw while the WebAssembly reads it, and after enough of those the instance stops working until the page reloads.

## State and draws

A `GameState` is plain data: it survives `JSON.stringify` and `JSON.parse` unchanged, so it can be saved, sent, and compared, and a value that can be missing is `null`. The engine draws no random numbers of its own. When an attack needs a block draw (rule 5.15), `apply` calls the `roll` it is given, once per draw, and never otherwise. Recording each command with the numbers its `roll` returned is enough to replay a game exactly.

## Loading

The package imports its WebAssembly through one subpath import, `#wasm`, which each host resolves to its own loader in `src/load/`:

- `browser.ts`, the default, for pages and Workers in the browser: it fetches and compiles the module, streaming, with top-level await.
- `node.ts`, under the `node` condition, for the tests: it reads the file and compiles it at once.
- `workerd.ts`, under the `workerd` condition, for Cloudflare Workers, which can't compile WebAssembly from bytes: wrangler and the Vitest plugin import the file as a compiled module.

Since `src/index.ts` imports `#wasm`, nothing that imports the package runs before the module is ready, and every function is synchronous. A page waits for it: `web/src/start.ts` says "Loading the game…" meanwhile, and says the game couldn't start if the module can't load. A Worker that must answer at once listens before the package has loaded, and says "ready" once it has, so the page's deadline for the computer's turn leaves out the download (`web/src/opponent-worker.ts`).

## Building

`pnpm wasm` at the root runs the root's `scripts/build-wasm.ts` for this package's crate and for the server's picture, which says each step as it runs: given a crate and a folder (`node ../scripts/build-wasm.ts spirecrown-wasm engine/wasm`), it checks that the wasm-bindgen CLI is the version `Cargo.lock` names, compiles the crate with Cargo's `wasm` profile, binds it with `wasm-bindgen --target web`, and shrinks it with `wasm-opt -Oz` from the npm package `binaryen`. This package's output goes to `wasm/`, which is not committed. `pnpm dev`, `pnpm test`, `pnpm typecheck`, and `pnpm build` run it first; after changing the Rust while `pnpm dev` runs, run `pnpm wasm` again.

## Tests

The rules are tested in Rust, beside them (`cargo test`). The tests here are of the package itself: `tests/binding.test.ts` checks what crosses between JavaScript and the WebAssembly and how, `tests/types.test.ts` the generated types, and `tests/fixtures.test.ts` runs `../fixtures` through the WebAssembly and checks that crossing costs no more than the bench measured with JSON. `tests/wasm-size.json` holds the gzipped size of the `.wasm` as measured; a build more than 10 percent bigger fails the tests.
