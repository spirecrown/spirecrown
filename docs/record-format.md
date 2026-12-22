# The game record format

A finished game of Spirecrown can be written as a small text file: the teams, who moved first, and every command with the draws it used. The rules are deterministic given the draws, so that is the whole game. The format is shaped like chess's Portable Game Notation ([PGN](https://www.saremba.de/chessgml/standards/pgn/pgn-complete.htm)): a header of tag pairs, a blank line, and the commands. My games (`/games`) downloads and opens these files, and its replay links carry the same text, compressed. This document is the contract for any other program that reads or writes them.

## An example

```
[Game "Spirecrown"]
[Rules "1"]
[Date "2026-12-10"]
[North "cleric f1, dark-magic-witch c2, pyromancer d2, pyromancer h2, enchantress i2, assassin b3, knight e3, knight f3, knight g3, scout j3"]
[South "cleric f11, dark-magic-witch i10, pyromancer h10, pyromancer d10, enchantress c10, assassin j9, knight g9, knight f9, knight e9, scout b9"]
[First "South"]
[Result "South wins"]

1. f9-f6 pass
2. f3-f5 f5xf6/90 surrender-north
```

Both sides play the default team, and South moves first. In turn 1, South's knight on f9 moves to f6 and South ends its turn. In turn 2, North's knight on f3 moves to f5 and attacks f6, the block draw is 90, and North surrenders.

## Grammar

```
record   = { tag newline } newline commands
tag      = "[" name space+ '"' value '"' "]"
name     = letter-or-digit { letter-or-digit }
value    = { any character but '"' and "\", or "\" followed by any character }
commands = { turn-number | comment | command }, separated by white space
turn-number = digit { digit } "." { "." }
comment  = "{" { any character but "}" } "}"
command  = ( tile "-" tile        a move
           | tile "x" tile        an attack, at the second tile
           | tile "*"             the special attack
           | tile ">" direction   a turn to face
           | "pass" | "timeout" | "surrender-north" | "surrender-south" ) { draw }
tile     = column row             a1 to k11
column   = "a" to "k"
row      = 1 to 11
direction = "N" | "E" | "S" | "W"
draw     = "/" number             from 0 up to but not including 100
```

## Tags

A tag is `[Name "value"]`, one to a line. Inside a value, `\"` stands for a quotation mark and `\\` for a backslash. A reader skips tags it doesn't know.

These are required:

- `Game`: exactly `Spirecrown`. Without it, the text isn't a record.
- `Rules`: a whole number, the version of the rules the game was played under (`RULES_VERSION` in `crates/spirecrown-engine`). A reader refuses a record under any version but its own, since the game could replay differently under other rules.
- `North` and `South`: each team as a comma-separated list of `type tile`, in the team's order. The type is the engine's unit type, as `docs/rules.md` names it in sections 2.7 and 9 (`knight`, `dark-magic-witch`), which stays the same when a display name changes. The tile is where the unit starts on the board. The order numbers the units, so it is kept. North places its team as it stands; South's tiles are on the board, turned half round, so a reader turns each back into a placement with (10 − x, 10 − y), where a1 is (0, 0).
- `First`: `North` or `South`, the side that moved first.

These are written for people and not read:

- `Date`: the day the game ended, in UTC, as `YYYY-MM-DD`.
- `Result`: `North wins`, `South wins`, or `A draw`.

A writer puts them in this order: Game, Rules, Date, North, South, First, Result.

## Commands

After the blank line come the commands, separated by white space. A reader skips turn numbers such as `12.` and comments in braces, `{good move}`, which don't nest; it counts commands from 1, leaving those out.

A command names its unit by the tile the unit stands on just before the command, as chess names a piece by its square:

| Command | Meaning |
|---|---|
| `d2-d4` | The unit on d2 moves to d4. |
| `d4xd6` | The unit on d4 attacks d6. The target may be the unit's own tile. |
| `d4*` | The unit on d4 makes its special attack. |
| `d4>E` | The unit on d4 turns to face east. |
| `pass` | The side to move ends its turn. |
| `timeout` | The clock ends the turn (rule 3.17). |
| `surrender-north`, `surrender-south` | That side surrenders. |

Who gave a command isn't written: a timeout is the clock's, a surrender is its own side's, and every other command is the side to move's.

Any command may be followed by `/N` for each block draw it used, in order (rule 5.15). A writer writes each draw's whole part: the engine compares a draw with the chance to block, a whole number (rule 5.14), and nowhere else (rule 5.15), so the whole part decides the same block. A reader takes decimals too. A command with a draw too few or too many is an error.

A reader applies the commands in turn from the game the teams set up, and refuses a record whose game hasn't ended at its last command, or that has a command after the end.

## Export

A writer writes the same bytes for the same game: the tags in the order above, a blank line, then one turn to a line, each led by the number of the turn before its first command and a period, with LF line ends and a newline at the end.

## Versions

The `Rules` tag is the format's version as well. A change to the rules after which a recorded game could replay differently raises `RULES_VERSION`, and with it the version a record is written under; so would any rule that read a draw other than against a whole-number chance, since files keep only the whole part.
