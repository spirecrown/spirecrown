# Changelog

## Unreleased

### Fixed

- In Safari the logo's spire ran over the front of the crown and into the board: the gaps between the crown, the spire, and the tiles were drawn with SVG masks, which Safari skipped. The gaps are now cut into the shapes themselves, in both marks and the favicon, so every browser draws the same logo.

### Changed

- The page's description is now one plain line, "Turn-based tactics for the browser, one on one, ten units a side.", and the search description matches it: the old "bring ten units to the board, outmaneuver your opponent, and climb the Spire to its crown" read as generated.
- In light mode, the name and the logo are now a brighter purple (`#6B21A8`) and every line of text below them one darker purple (`#3B0F6B`): the old purple read as near-black, and the tagline and footer were a grayer purple than the rest. In dark mode, the tagline and footer are white like the rest of the text instead of lavender.
- The tagline is now "Ruse. Rise. Reign.": the old one ended on "Expire", which read as something running out.

### Added

- The rules engine, `engine/`: the whole game of `docs/rules.md` as one pure function from a game and a command to the next game and what happened, with the state as plain data and every block draw supplied by the caller, so any game can be replayed exactly. 507 tests name the rule each one checks.
- The fixtures, `fixtures/`: 100 cases in JSON, each a setup, the commands with their draws, and the expected result, so a second engine in another language can be held to the same rules.
- The rules spec, `docs/rules.md`: the board, team building, the turn, movement, attacks and blocking, recovery, status effects, how a game ends, and all nineteen units, as Tactics Arena Online's Legends edition played them. Each rule is numbered and names its source, and the rules that rest on the fan remake alone or on this spec's own choice are listed at the end.
- The coming-soon page at spirecrown.com, the first page of `web/`: the mark, the name, the tagline, two sentences on the game, and "In development", in dark or light to match the viewer's setting.
