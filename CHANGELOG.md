# Changelog

## Unreleased

### Fixed

- In Safari the logo's spire ran over the front of the crown and into the board: the gaps between the crown, the spire, and the tiles were drawn with SVG masks, which Safari skipped. The gaps are now cut into the shapes themselves, in both marks and the favicon, so every browser draws the same logo.

### Changed

- The page's description is now one plain line, "Turn-based tactics for the browser, one on one, ten units a side.", and the search description matches it: the old "bring ten units to the board, outmaneuver your opponent, and climb the Spire to its crown" read as generated.
- In light mode, the name and the logo are now a brighter purple (`#6B21A8`) and every line of text below them one darker purple (`#3B0F6B`): the old purple read as near-black, and the tagline and footer were a grayer purple than the rest. In dark mode, the tagline and footer are white like the rest of the text instead of lavender.
- The tagline is now "Ruse. Rise. Reign.": the old one ended on "Expire", which read as something running out.

### Added

- The game server, `server/`, and its messages, `protocol/`: the groundwork for playing a friend online. A room gets a short id for an invite link, the first two players to join take North and South, and the server checks every command with the engine, rolls every die, and runs the turn timer, so a dropped player still loses on time. The dice come from a secret seed the server commits to before the first move and reveals at the end, so either player can check that no roll was chosen after the fact. Players can ask for a rematch with sides swapped. Rooms store no names or addresses and are deleted a day after they were made if nobody played, or an hour after the game ends. Nothing on the site uses it yet; it runs locally with `pnpm --filter @spirecrown/server dev`.
- The board, `/play.html`: two players at one screen play a full game under the engine's rules, each with the default team, the first player chosen at random. The isometric board is SVG and an ARIA grid that the arrow keys walk by north, east, south, and west, with a compass rose to show which way is which. North's tokens are round and blue, South's shield-shaped and vermillion, and the tiles a unit can move to or aim at are marked with a pattern as well as a color. An attack takes two clicks: the first shows the area and each unit's hit chance and damage, and the second strikes. A refused command names the rule it breaks, the turn timer surrenders a player who gives no command in time, a log reads out every event in plain sentences, and the units go by Spirecrown's own names. The engine gains `attackArea`, `aimsAtSelf`, and `forecast`, so the board asks it what an aimed attack covers and does. The page isn't linked from the home page yet.
- The rules engine, `engine/`: the whole game of `docs/rules.md` as one pure function from a game and a command to the next game and what happened, with the state as plain data and every block draw supplied by the caller, so any game can be replayed exactly. 507 tests name the rule each one checks.
- The fixtures, `fixtures/`: 100 cases in JSON, each a setup, the commands with their draws, and the expected result, so a second engine in another language can be held to the same rules.
- The rules spec, `docs/rules.md`: the board, team building, the turn, movement, attacks and blocking, recovery, status effects, how a game ends, and all nineteen units, as Tactics Arena Online's Legends edition played them. Each rule is numbered and names its source, and the rules that rest on the fan remake alone or on this spec's own choice are listed at the end.
- The coming-soon page at spirecrown.com, the first page of `web/`: the mark, the name, the tagline, two sentences on the game, and "In development", in dark or light to match the viewer's setting.
