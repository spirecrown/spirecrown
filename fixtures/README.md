# Fixtures

Cases that any engine for the rules in `docs/rules.md` must pass, in whatever language it is written. `crates/spirecrown-engine/tests/rules/fixtures.rs` runs them against the Rust engine (`cargo test`), `engine/tests/fixtures.test.ts` runs them again through its WebAssembly build, as the game loads it (`pnpm test`), and a runner in another language does the same from this description.

Each `.json` file holds an array of cases for one part of the rules: `board`, `team`, `turn`, `movement`, `attacks` (targeting and the kinds of attack), `blocking`, `damage`, `recovery`, `status`, `endings`, and `units`. The cases do not depend on each other or on their order.

## A case

```json
{
  "name": "a draw below the chance to block blocks the attack",
  "rules": ["5.15", "5.14", "5.18", "5.16"],
  "setup": {
    "north": [{ "type": "knight", "x": 2, "y": 0 }],
    "south": [{ "type": "knight", "x": 2, "y": 0 }],
    "first": "north",
    "patch": { "n1": { "x": 5, "y": 4 }, "s1": { "x": 5, "y": 5 } },
    "clearWaits": true
  },
  "steps": [{ "command": { "type": "attack", "unit": "n1", "target": { "x": 5, "y": 5 } }, "rolls": [79] }],
  "expect": { "units": { "s1": { "hp": 50, "blockModifier": -20, "facing": "N" } } }
}
```

- `name` says what the case shows.
- `rules` lists the numbers of the rules it tests, as `docs/rules.md` numbers them. `"9"` stands for the stats and attacks tables of section 9, which have no number of their own.
- `setup`, `steps`, and `expect` are described below.

Every rule of sections 1 to 9 of `docs/rules.md` is named by at least one case, except two: 1.4, which holds by construction, since a game has a north side and a south side and no other, and 1.7, which describes what the spec leaves out. `crates/spirecrown-engine/tests/rules/coverage.rs` checks it.

## Setup

Build the starting position in three steps, in this order.

1. Create a game from `north`, `south`, and `first`. `north` and `south` are formations: lists of `{ "type", "x", "y" }`, both written as the north side would place them. The engine turns the south formation half a circle (rule 1.5), so a south unit given at (x, y) stands at (10 − x, 10 − y). `first` is the side that takes the first turn, `"north"` or `"south"`. Creating the game applies the starting facings (rule 1.6) and the opening waits (rules 3.12 and 3.13), and then rule 3.11: if no unit of `first` can be commanded, its first turn passes by itself before the next two steps. So a case whose `first` side should move gives that side a unit that opens ready, such as a knight. Units get the ids `n1`, `n2`, ... and `s1`, `s2`, ... in the order their formation lists them. A Shrub that grows later takes its side's next number.
2. If `clearWaits` is `true`, set every unit's wait to 0.
3. If there is a `patch`, it maps unit ids to fields. Overwrite each listed field on that unit. The fields are those of a unit's state: `x`, `y`, `facing`, `hp`, `wait`, `blockModifier`, and so on. `x` and `y` in a patch are real board coordinates; nothing is turned. Because the patch comes last, it can give a unit a wait after `clearWaits` has cleared them.

A patch can make a position that no game would reach, such as a unit deep in the other side's half on turn 1. The engine must take the position as given.

Unit types are written `knight`, `scout`, `assassin`, `cleric`, `pyromancer`, `enchantress`, `dragonspeaker-mage`, `dark-magic-witch`, `lightning-ward`, `barrier-ward`, `mud-golem`, `golem-ambusher`, `frost-golem`, `stone-golem`, `dragon-tyrant`, `berserker`, `beast-rider`, `poison-wisp`, `furgon`, and `shrub`.

## Steps

`steps` is a list of commands, applied in order to the position. `steps` may be empty, and then the case checks the starting position itself.

A command is one of:

| Command | Meaning |
|---|---|
| `{ "type": "move", "unit": id, "to": { "x", "y" } }` | Move the unit to a tile. |
| `{ "type": "attack", "unit": id, "target": { "x", "y" } }` | Make the unit's ordinary attack, aimed at a tile. |
| `{ "type": "special", "unit": id }` | The Assassin's Desperation Attack, the Mud Golem's quake, or the Furgon's Enraged Attack. |
| `{ "type": "face", "unit": id, "direction": "N", "E", "S", or "W" }` | Change direction, which ends the turn. |
| `{ "type": "pass" }` | End the turn of the side to move. |
| `{ "type": "timeout" }` | The turn's time ran out (rule 3.17). |
| `{ "type": "surrender", "side": "north" or "south" }` | That side surrenders. |

An attack that has no choice of target (the Assassin's, the Cleric's, the Enchantress's, and the Poison Wisp's) is aimed at the attacker's own tile, and the engine ignores the target. In these cases a line attack (the Dark Magic Witch's, the Dragon Tyrant's, and the Beast Rider's) is always aimed at the first tile of its line, the one next to the attacker.

A turn ends on `face`, on `pass`, on a `timeout` that follows a command, or by itself (rule 3.10). When a turn ends, the engine does everything the rules place at the end of a turn, and passes the next turn by itself if rule 3.11 says so, before the next step is applied.

`rolls`, when a step has it, lists the numbers the engine draws for blocks during that step (rule 5.15), each from 0 to 99, in the order it draws them. The engine must draw exactly as many numbers as the step lists, and none when the step has no `rolls`. A case fails if the engine asks for a number the step does not have, or leaves one unused. When one attack draws for several targets, it draws for the nearest first, and among targets at the same distance from north to south, then from west to east (rule 5.15).

## Expect

`expect` takes one of two forms.

**A refusal.** `{ "error": "3.7" }` means every step but the last is applied without error, and the last step is refused as breaking that rule. When `steps` is empty, creating the game is what is refused: `createGame` with `north`, `south`, and `first` must refuse the formations as breaking that rule. Nothing else is checked.

**A position.** Otherwise every step is applied without error, and the position after the last step is checked against whichever of these keys are present:

- `units` maps unit ids to what must be true of each. `null` means no unit with that id is on the board, because it was destroyed, left with a beaten side, or never existed. An object lists fields of the unit's state, and each listed field must equal the unit's field. A field that is not listed is not checked. A listed field may itself be `null`: `"facing": null` is a unit that faces no direction, and `"focus": null` is a unit that is not focusing.
- `effects` maps unit ids to status effects worked out for that unit: `paralyzed`, `poisoned`, `barriered`, and `focusing` are `true` or `false`, and `armorBonus` and `powerBonus` are numbers. Each listed one must match, and the others are not checked.
- `toMove` is the side whose turn it is, `"north"` or `"south"`.
- `result` is `null` while the game is still going. A finished game is `{ "kind": "win", "winner": side, "by": "units" or "surrender" }` or `{ "kind": "draw", "by": "units", "passes", or "no-contact" }`.
- `turnTimeLimit` is the time limit in seconds of the turn the position starts, as rules 3.15 and 3.16 set it. The limit is set when a turn starts, so a case checks it only at the start of a turn: a unit lost during a turn does not change that turn's limit.
- `forecast` is `{ "unit": id, "aimed": { "x", "y" }, "reached": [...] }`: what the game shows before that unit's attack aimed at that tile (rule 5.21), one `{ "unit", "chance", "damage", "heal" }` for each unit the attack would touch, nearest first, as in rule 5.15. `chance` is the chance in 100 to hit. The list must have exactly these units, in order, and each listed field must match; a forecast may carry more fields, such as how its numbers are worked out, which are not checked.

A key that is absent is not checked. `"result": null` is a check: the game must not have ended.

## A unit's state

| Field | Value |
|---|---|
| `id` | `n1`, `s2`, ... |
| `type` | A unit type, as above. |
| `side` | `"north"` or `"south"`. |
| `x`, `y` | The tile, in the coordinates of rule 1.1. |
| `facing` | `"N"`, `"E"`, `"S"`, `"W"`, or `null` for the wards and Shrubs. North is `y − 1`. |
| `hp` | Hit Points left. |
| `wait` | Turns of its owner's still to sit out (rule 6.1). |
| `blockModifier` | Rule 5.17. |
| `focus` | `null`, or `{ "kind": "paralyze", "poison", "barrier", or "armor", "targets": [ids] }`. |
| `enraged`, `exhausted` | `true` or `false`; the Furgon's states (rules 9.15 and 9.16). |
