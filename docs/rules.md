# Rules

The game's rules, as Tactics Arena Online played them. Each rule is numbered so that a test and a fixture can name the rule they test; every rule of sections 1 to 9 has both, except 1.4 and 1.7. Each rule carries its source, and a rule no source confirms is marked **guess**.

Unit and ability names here are the original's. Spirecrown's own names, art, and text come later and do not change a rule.

## How to read this

### Which edition

Two editions of the original ran side by side and differ in a few numbers:

- **Legends**, the developer's own server (Digital Seed Entertainment), Rule Book 1.55.
- **Commercial**, the licensed server (TAO Gaming, Inc.), Rule Book 1.48.

This spec follows **Legends 1.55**: it is the developer's edition and the later rule set, and the Commercial client's own notes show it adopting the Legends changes afterward. Section 12 lists every place the two differ.

### Sources

Paths are relative to the reference archive, `games/spirecrown/tao-reference`. Three sources are not yet saved there and are cited by their address and Common Crawl capture: B, Mnrogar's damage charts, and Nad's page.

| Key | Source | Weight |
|---|---|---|
| L | Legends Rule Book 1.55, `pages/legends/guide_rules.php.txt`, cited by its own rule number | Official |
| C | Commercial Rule Book 1.48, `pages/commercial/guide_rules.php.txt` | Official |
| G | Legends game guide, `pages/legends/guide_battle.php.txt` and `guide_settings.php.txt` | Official |
| U | The unit's page on the Commercial site, `pages/units/units_unit.phpname-<Name>.txt`, and the 2005 Legends pages under `mirror/digisonline.com/tactics/beast/` | Official |
| N | Developer news, `pages/legends/archive.php.txt` (by entry number) and `mirror/digisonline.com/tactics/_news_*` | Official |
| B | The developer's post "TAO Blocking System" (Seed, 2006-03-30) and his replies below it, `flashgamer.blogspot.com/2006/03/tao-blocking-system.html`, Common Crawl `CC-MAIN-2009-2010`, captured 2009-12-09 | Official |
| A | Developer forum announcements, `forum/announcements/t-<number>.txt`, or Common Crawl's copy of the thread, `commoncrawl/pages/tacticsarena.com/forum/archive/index.php/t-<number>.html__*.html` | Official |
| S | Text the game drew, read from a video frame, `youtube/videos/` (by video id and time) | Official |
| P | Players: the 2007 beginner guide (`community/110thtileguard/tileguard-001.json`, entry 33), the FAQ's player reviews, video narration, the comments under B, players' forum threads (by thread number, as A's copies), Mnrogar's damage charts (2004, `www.4thfactor.com/damagechart.html`, Common Crawl `CC-MAIN-2009-2010`, captured 2010-02-08), and Nad's scout line-of-sight page (`www.freewebs.com/nadstaosite/nadsscoutlineofsight.htm`, Common Crawl `CC-MAIN-2012`, captured 2012-02-12) | Players |
| W | StrategyWiki's damage table, `community/strategywiki-Tactics_Arena_Online-Units.wiki` | Players |
| R | The fan remake's code, `community/tactics-rebuild/src/` (by file and line) | Fan code |

A rule tagged only **R** rests on the fan remake alone. The remake's aim is fidelity and it agrees with every official number it can be checked against, but an R-only rule is unconfirmed for the original. A rule tagged **guess** has no source and is this spec's own choice; section 13 lists them all.

### Terms

- **Distance** between two tiles is the number of columns apart plus the number of rows apart (R `tactics/Board.js` 416–419; the 2005 range diagrams, U).
- A **turn** is one player's turn. A **round** is one turn by each player.
- **Mobile** units can move; **immobile** units (the two wards) cannot (L 2.1, 2.2).

## 1. The board

**1.1** The board is an 11 by 11 grid with three tiles cut from each corner, 109 tiles in all. Columns `x` and rows `y` run 0 to 10. Columns 2 to 8 have every row; columns 1 and 9 have rows 1 to 9; columns 0 and 10 have rows 2 to 8. (R `tactics/Board.js` 17–51; P, the clan's "109 tiles"; S I5rdiJxog5c 07:44, measured. No official page states the size.)

```
     x: 0 1 2 3 4 5 6 7 8 9 10
y = 0   . . # # # # # # # . .
y = 1   . # # # # # # # # # .
y = 2   # # # # # # # # # # #
y = 3   # # # # # # # # # # #
y = 4   # # # # # # # # # # #
y = 5   # # # # # # # # # # #
y = 6   # # # # # # # # # # #
y = 7   # # # # # # # # # # #
y = 8   # # # # # # # # # # #
y = 9   . # # # # # # # # # .
y = 10  . . # # # # # # # . .
```

**1.2** A tile touches only its four orthogonal neighbors. North is `y - 1`, south `y + 1`, east `x + 1`, west `x - 1`. (R `tactics/Board.js` 47–50.)

**1.3** A unit faces north, east, south, or west. The wards face no direction. (S, the four arrows in `screenshots/battless7.jpg`; L 2.2 b.)

**1.4** A game is between two players. (N, "one-on-one battles".) One sits north and one south.

**1.5** A formation is set before the game, on rows 0 to 4 of the north side (49 tiles). The south player's formation is the same one turned half a circle: a unit at (x, y) stands at (10 − x, 10 − y). Row 5 starts empty. (G, formation set in Settings; S zmXrvPRjaFM 00:40, a five-row band; R `tactics/Board.js` 547–548, `data/files/game/game_types.json` 9.)

**1.6** Units start facing the other side: north's face south and south's face north. (R `tactics/Unit.js` 16.)

**1.7** Players in the original sometimes started on adjacent sides of the board (P; S 39pl1t8AOxs 00:50). This spec seats the two players opposite each other only. **guess**: the adjacent seating is left out because no source gives its rule.

## 2. Building a team

**2.1** A team has at most 10 units on the field. (L 2.8; G.)

**2.2** The Dragon Tyrant counts as 2 of the 10. (L 2.8.)

**2.3** A team must have at least one mobile unit. (G.)

**2.4** A team may have fewer than 10 units. (R `tactics/GameType.js` 376–378.)

**2.5** Limits per type: 3 Knights, 1 Scout, 1 Lightning Ward, 1 Stone Golem, 1 Dragon Tyrant, 1 Furgon, 1 Golem Ambusher. (L 2.9 for the first six. The Ambusher's limit is not in either Rule Book: it is on the Commercial site's unit page, U, and in the remake's Legends team rules, R `data/files/game/game_types.json` 691–716.) No other type has a limit of its own; the 10 places are the only cap. (L 2.9.)

**2.6** Duplicates are otherwise legal. (P, "2x cleric set"; S.)

**2.7** The default team, the original's free "gray" set, for the north side: Cleric (5,0); Dark Magic Witch (2,1); Pyromancers (3,1) and (7,1); Enchantress (8,1); Assassin (1,2); Knights (4,2), (5,2), and (6,2); Scout (9,2). (R `game_types.json` 134–164, described there as the original's default set.)

## 3. A turn

**3.1** Who takes the first turn is chosen at random. (L 1.3.)

**3.2** On a turn a player commands at most one unit. (L 1.4.)

**3.3** That unit may move once, attack once, and change direction, in any combination. Moving and attacking may come in either order. (L 1.4 a–c; G.)

**3.4** Changing direction comes last and ends the turn at once. Choosing the direction the unit already faces also ends the turn. (L 1.4 d; G; R `tactics/GameState.js` 683–691.)

**3.5** Immobile units cannot change direction. (G.)

**3.6** A player may pass, ending the turn, at any point, with or without acting. (G; R `GameState.js` 606–608.)

**3.7** A unit can be commanded only if it has no wait left (section 6) and is not paralyzed. (L 5.1, 5.4.)

**3.8** No command can be undone. (L 1.7.)

**3.9** A special attack (the Assassin's, the Mud Golem's, the Furgon's) is the unit's one attack for the turn. (R `GameState.js` 167–169.)

**3.10** The turn ends by itself after an attack when the unit cannot do anything more: it has died, it has begun to focus, it is a Furgon that has used its Enraged Attack (rule 9.16), or it has already moved (or cannot move) and cannot turn. (R `GameState.js` 693–724.)

**3.11** When a turn starts for a player with no unit that can be commanded, the turn passes by itself. This includes the game's first turn. A turn that passes by itself is still a turn: it counts for the timer (rule 3.16) and for the draws of rules 8.4 and 8.5. (R `GameState.js` 800–817.)

### The start of a game

**3.12** Every unit that can deal damage, poison included, starts the game with the wait it would have after moving without attacking (rule 6.2). That is 1 turn for the Scout, Pyromancer, Dragonspeaker Mage, Dark Magic Witch, Mud Golem, Golem Ambusher, Dragon Tyrant, and Poison Wisp, and none for the rest. The Lightning Ward deals damage but cannot move, and an immobile unit has no wait for moving (rule 6.3), so it opens with none. (L 1.3 a; N news 12, 2006-01-26; R `tactics/unitData.js`, the same eight units flagged `waitFirstTurn`.)

**3.13** The player who goes second has 1 turn of wait cleared from every unit, as if that player had passed first. So the first player opens without those eight units, and the second player has every unit. (L 1.3 b.)

### The turn timer

**3.14** Each turn is timed. The limit runs from 2 minutes down to 1 minute as units are lost. (L 1.5; N entries 5 and 12.)

**3.15** The limit in seconds is `120 × (c + i − 2) / (2i − 2)`, where `i` is the product of the two teams' starting unit counts and `c` the product of their current counts, each count at least 1 and Shrubs not counted. Ten against ten gives 120; one against one gives 60. The limit is rounded down to a whole second. When both teams start with one unit, `i` is 1 and the formula has no value; the limit is then 60. (R `config/timeLimit.js` 65–76, which its help text says matches the original. The official text gives only the two ends.) **guess**: no source gives the rounding or the limit when both teams start with one unit. The limit is set when the turn starts, so a unit lost during the turn does not shorten it. **guess**: no source says when the limit is worked out.

**3.16** Turns 1 and 2 of the game, each player's first, have a limit of 300 seconds. A first turn that passes by itself (rule 3.11) is still turn 1. (R `config/timeLimit.js` 10–14 only.) **guess**: the turns are counted by the game's turn number, so a player whose first turn passes by itself has no turn of 300 seconds.

**3.17** When time runs out: if the player gave at least one command this turn, the turn ends; if none, the player surrenders. (L 1.6.)

## 4. Movement

**4.1** A unit's Movement is the most tiles it can move through in a turn. (L 3.4 a.) A unit moves one orthogonal step at a time and may end on any empty tile it can reach within its Movement. (U, the 2005 range diagrams; R `Board.js` 342–387.)

**4.2** A unit can never enter a tile holding an enemy unit, and never ends on an occupied tile. (R `Board.js` 357–363.)

**4.3** A unit may pass through a tile holding a friendly unit, which steps aside, unless that unit cannot step aside. (L 3.4 b.)

**4.4** Units that never step aside: Beast Rider, Berserker, Dragon Tyrant, the two wards, and Shrubs. (U; R `unitData.js`, `mPass: false`.)

**4.5** A unit cannot step aside while it is under a Barrier, focusing, paralyzed, poisoned, or (a Furgon) exhausted. (L 5.2 c, 5.3 c, 5.4 c, 5.7 b; U Furgon.)

**4.6** The Mud Golem, Dragon Tyrant, and Poison Wisp teleport: they may land on any empty tile within their Movement, whatever stands between. (L 4.1.)

**4.7** After a move the unit faces the direction of its last step. A teleporting unit faces toward its destination, judged by the larger of the column gap and the row gap; when the destination is exactly diagonal it keeps its facing if that is one of the two candidates, and otherwise faces the north or south candidate. (R `Unit.js` 1894–1909.) **guess**: the north or south candidate, where no source says which.

**4.8** When several shortest paths lead to the same tile, the path taken prefers the fewest tiles with a friendly unit. Among those, it takes one with the fewest steps in the direction of its last step, so the unit ends facing along the shorter leg of its move. If that still leaves two facings, it ends facing north or south. Rule 4.7 makes this matter, since the last step sets the facing. (R `Board.js` 568–641.) **guess**: the second and third preferences, after the remake's step costs.

## 5. Attacks

### Targeting

**5.1** Each unit's attack reaches the tiles its row in section 9 gives. An attack may be aimed at an empty tile. A line attack (the Dark Magic Witch's, the Dragon Tyrant's, and the Beast Rider's) is aimed at the tile next to the unit on its line. (R `Unit.js` 93–133, 1929–1956.)

**5.2** Attacks do not tell friend from enemy: every unit in the area is affected, the attacker's own included. The one exception is the Cleric's heal, which reaches only its own team. (U Cleric; P; R `Unit.js` 173–189. The official pages say "all units" without saying whose.)

**5.3** After attacking a tile, the attacker faces it, with the same diagonal rule as 4.7. (R `Unit.js` 1938–1949.)

**5.4** Line of sight. The Scout's arrow and the Dragon Tyrant's fireball hit the first unit along their line, friend or enemy. (U Scout, Dragon Tyrant.) No other attack needs a clear line. (P for the Ambusher; R.)

**5.5** The Dragon Tyrant fires only along a row or column. The Scout may aim at any tile within distance 6; the line runs from the center of the Scout's tile to the center of the target tile, and the first tile it crosses that holds a unit takes the arrow. (R `Unit.js` 240–299, `unitData.js` 53–54; P, players' line-of-sight charts and angles past Shrubs; P, Nad's page: aimed at the empty tile beside a unit, the arrow takes that unit.)

**5.6** A tile counts as crossed when the line passes through the tile's interior. A line that only touches a corner does not cross that tile. **guess**: the remake tests against a slightly shrunken tile drawn in screen pixels (R `utils/Polygon.js` 10–37); this spec states the same intent on the grid so that it does not depend on pixel sizes.

### The three kinds of attack

**5.7** A **blockable** attack can be blocked (rules 5.11 to 5.20): the Knight's, Scout's, Assassin's ordinary attack, Mud Golem's punch, Golem Ambusher's, Beast Rider's, and Berserker's. (U, Power cells without "Unblockable"; R `unitData.js`, `aType: melee`.)

**5.8** An **unblockable** attack always hits unless the target is under a Barrier: the Pyromancer's, Dragonspeaker Mage's, Dark Magic Witch's, Lightning Ward's, Dragon Tyrant's, the Assassin's Desperation Attack, and the Mud Golem's quake. (L 4.2; U.)

**5.9** A **focus spell** always takes effect and passes through Barriers: Paralyze, Poison, Barrier, and the Stone Golem's armor. (U, "cannot be blocked and can penetrate barriers".)

**5.10** When an attack reaches several units, every result is worked out from the board as it stood before the attack, and then all are applied. (R `Unit.js` 403–432.)

### Blocking

**5.11** A unit can block only if its Blocking is above 0 and it is neither focusing nor paralyzed. (L 5.3 b, 5.4; R `Unit.js` 2037–2039.) A poisoned unit can still block. (U Poison Wisp, 2005.)

**5.12** Where the attack comes from is judged by the larger of the column gap and the row gap between attacker and target. That gives one direction of travel, or two on an exact diagonal. (R `Board.js` 462–505.)

**5.13** **Back**: the attack travels the way the target faces. It cannot be blocked. (L 4.5 c.) **Front**: it travels against the target's facing. **Side**: otherwise. On an exact diagonal there is no side: the attack is from the back if either of its two directions is the target's facing, and otherwise from the front. (R `Unit.js` 350–356.)

**5.14** The chance to block from the front is `Blocking + modifier`, rounded down to a whole number. From the side it is half of that, rounded down. Either is then held between 0 and 100. The modifier is rule 5.17's. (L 4.5 b; B, Seed's reply: a Knight at +48 blocks 128 from the front, and from the side "you can just divided 128% by 2", so the half is taken of the sum before it is held; U, whose side values are the front values halved and rounded down: 33 gives 16, 45 gives 22, 25 gives 12; R `Unit.js` 357.) **guess**: the remake does not round the half; this spec rounds down so that the chance always equals the number the original's unit pages print. The sum is rounded down first because rule 5.19 leaves the modifier fractional.

**5.15** One number is drawn, uniform from 0 up to but not including 100. The attack is blocked if the number is below the chance to block. No number is drawn when the chance is 0 or 100. Each target of one attack gets its own draw, nearest the attacker first, and among targets at the same distance from north to south, then from west to east (**guess**: no source gives the order, and two engines must draw alike). No number is drawn for a target under a Barrier: the attack does nothing to it (rule 7.8). (R `Unit.js` 463–473.)

**5.16** A blocked attack does no damage and has no other effect. (L 4.5 a, 4.7.) A unit that blocks turns to face its attacker, judged by the larger of the column gap and the row gap. On an exact diagonal it keeps its facing, which already points at the attacker, since a block on a diagonal is always from the front (rule 5.13). (R `Unit.js` 489–496; S u1fIVDbCpMc 4:46, ItPiudXw6q0 4:10, zgBLUI3CkBA 1:50: in each, a Knight that blocks from the side turns to its attacker.)

**5.17** Each unit carries a blocking modifier, 0 at the start. The game shows it beside the unit's name. (L 4.5 d, e; N news 7, 2006-03-29; B: "The compensations to block percentages are now shown in game."; S nBZJkeG51JU 16:38, "Blocking -28".)

**5.18** When a blockable attack from the front or side hits, the target's modifier rises by its Blocking. When it is blocked, the modifier falls by `100 − Blocking` from the front, or `200 − Blocking` from the side. A hit from behind, or a hit on a unit that cannot block (rule 5.11), changes nothing. (B: a block lowers the next chance and a hit raises it, so that a Knight blocks about "8 out of every 10 consecutive attacks". These amounts are the ones that leave the modifier unchanged on average when a unit blocks at its own chance, from the front, and from the side before rounding. R `Unit.js` 332, 371–372, 481–499 for the amounts. S, the game's own readings of Knights: a block from the side, "Blocking -120" from 0 (u1fIVDbCpMc 4:46, ItPiudXw6q0 4:10, zgBLUI3CkBA 1:50), and a hit from the side, "Blocking +80" (ItPiudXw6q0 4:11). P, readings that fit them: an Assassin raised "from -15 to +50" by one hit and read on the next turn; a Knight that blocks once from the side and "can't block at all for many turns"; a Knight at "-180".)

**5.19** At the end of every turn, either player's, each modifier is multiplied by 0.9, and then a modifier nearer to 0 than 2 becomes 0. (B: the modifier "diminishes slightly each turn" until units "revert to their base blocking percentages". R `GameState.js` 1422–1424, 1473–1479 for the 0.9 and the cut-off at 2. S: each Knight of 5.18 that blocked from the side reads "Blocking -108" once the turn of the block ends (u1fIVDbCpMc 4:47, ItPiudXw6q0 4:14, zgBLUI3CkBA 1:59), so the modifier fades at the end of a turn in which the unit was attacked too, though B says it fades "if the unit is not attacked"; the Assassin's reading in 5.18 fits this as well, 55 and then 49.5.) **guess**: the order of the two steps.

**5.20** The wards block equally from every direction: the chance to block is `Blocking + modifier`, held between 0 and 100. For them a hit adds nothing and a block lowers the modifier by `100 − Blocking`, which is 0. (L 2.2 b; R `Unit.js` 334–345.) So a ward that is not focusing cannot be hurt by a blockable attack.

**5.21** Before an attack is confirmed the game shows its damage and its chance to hit. (G.)

### Damage and healing

**5.22** Damage is `Power × (100 − Armor) / 100`, rounded to the nearest whole number with halves rounded up. Power here is the unit's Power plus any bonus, not below 0; Armor is its Armor plus any bonus, held between 0 and 100. (L 3.2, 3.3, 5.5, 5.6; W, whose whole table fits this rounding, halves included; P, Mnrogar's damage chart, whose every cell fits this rounding (15 against 30 Armor gives 11); R `Unit.js` 232–239.)

**5.23** A unit whose Hit Points reach 0 is destroyed and leaves the board for good. (L 3.1.)

**5.24** Armor does not reduce healing or poison. (L 3.3 b.)

**5.25** Healing restores Hit Points up to the unit's starting value and no further. (R `Unit.js` 381–386, 477.)

**5.26** When a unit is destroyed, every focus on it ends, and every focus it held ends. (L 4.4 c; R `Unit.js` 531–567.)

## 6. Recovery

**6.1** After acting, a unit must wait before it can be commanded again. The wait is counted in its owner's turns. (L 3.5 a; R `GameState.js` 1454–1458.)

**6.2** The wait depends on what the unit did (L 3.5):

| What the unit did | Wait |
|---|---|
| Moved and attacked | Its Recovery |
| Moved only | Half its Recovery, rounded down |
| Attacked only | Half its Recovery, rounded up |
| Only changed direction, or nothing | None |

**6.3** An immobile unit waits its full Recovery after attacking. (L 2.2 c, d.)

**6.4** At the end of a player's turn, each of that player's units other than the one that acted loses 1 turn of wait, if it had any when the turn began. The unit that acted takes its new wait then. (R `GameState.js` 1439–1458.) So a unit with a wait of N sits out N of its owner's turns.

**6.5** Stun adds to the target's current wait. It has no effect if the attack is blocked. (L 4.7.)

## 7. Status effects

**7.1** All status effects stack. (L 5.8.)

### Focus

**7.2** A focus spell lasts for as long as its caster stays in focus. It has no count of turns. (L 4.4 a.) The casters are the Enchantress, Frost Golem, Stone Golem, Barrier Ward, and Poison Wisp. (U.)

**7.3** A focusing unit cannot block and cannot step aside. (L 5.3.) Its turn ends when it begins to focus. (R `Unit.js` 2008–2009.)

**7.4** Focus ends when the caster is damaged or paralyzed, when the caster is given any command (a change of direction included), or when its targets are gone, destroyed or freed by moving (rules 7.9 and 7.12). A focus spell that catches no unit starts no focus, though it is still the unit's attack for the turn. (L 4.4 b–d.) **guess**: a focus spell that catches no unit.

**7.5** Being poisoned also ends a caster's focus. (R `Unit.js` 573–585 only.)

**7.6** When focus ends, its effect leaves every unit it was holding. A unit held by two casters stays affected until the second lets go. (R, `tactics/Unit/Enchantress.js` 18–36 and the other casters' files.)

### Paralysis

**7.7** A paralyzed unit cannot be commanded, cannot block, and cannot step aside. Its wait still counts down. (L 5.4; R `Unit.js` 1983.)

### Barrier

**7.8** A unit under a Barrier is untouched by every attack that is not a focus spell, and by healing. (L 5.2 a.)

**7.9** A unit loses its Barrier if it moves or attacks. Changing direction keeps it. (L 5.2 b.) The Barrier Ward's Barrier on itself is lost only when the ward's focus ends. (R `Unit.js` 1804–1835.)

### Poison

**7.10** A poisoned unit cannot attack and cannot step aside. It can move and can block. (L 5.7 a, b; U Poison Wisp, 2005; A t-13032, 2004-11-26.)

**7.11** Poison does 4 damage when it lands and 4 more at the end of every turn, either player's. A unit held by two Poison Wisps loses 8 at the end of a turn (rule 7.1). Armor does not reduce it. It cannot take a unit below 1 Hit Point. (L 5.7 c; U Poison Wisp, 2005; A t-13032, 2004-11-26, for "every turn": "at the end of each turn (yours and your opponents')"; R `GameState.js` 1464–1471 for each Wisp's share.)

**7.12** A poisoned unit that moves leaves the poison, and the Wisp's focus on it ends. It still cannot attack on that turn. (U Poison Wisp, 2005; A t-13032, 2004-11-26; R `Unit.js` 1837–1863.)

### Bonuses

**7.13** A Power bonus raises or lowers Power and has no effect on a unit with no damaging or healing Power. An Armor bonus raises or lowers Armor. Rule 5.22 gives the limits. (L 5.5, 5.6.)

## 8. How a game ends

**8.1** A player wins when every mobile unit of the opponent is destroyed or paralyzed, or when the opponent surrenders. Wards do not have to be destroyed. (L 1.1; U wards.)

**8.2** The check is made after every command. (R `GameState.js` 773–778.) When a player has lost, that player's remaining units leave the board. (R `GameState.js` 1430–1434.)

**8.3** The game is a draw when every mobile unit on both teams is destroyed or paralyzed. (L 1.2 a.)

**8.4** The game is a draw when both players pass 3 times each in a row without moving or attacking. A pass here is a turn in which the player commanded no unit, a turn that passed by itself (rule 3.11) included. A turn in which a unit only changed direction is not a pass. (L 1.2 b.) **guess**: what counts as a pass.

**8.5** The game is a draw when 30 turns in a row, 15 by each player, pass with no contact between opposing units. (L 1.2 c; N entry 50; R `GameState.js` 826–831, whose 15 rounds are the same 30 turns.)

**8.6** Contact is an attack that reaches an opposing unit. These do not count: an attack on a Shrub, an attack the target is immune to (a Barrier, rule 7.8, or a ward's sure block, rule 5.20), an attack on one's own units, and a caster that has not moved renewing the same focus on the same units. (R `GameState.js` 852–901 only.)

**8.7** A player may surrender at any time by holding the surrender button for one full second. Every unit of that player is destroyed. (G; N entry 13; R `GameState.js` 610–624.)

**8.8** Leaving a game in progress loses it. (P; the Commercial FAQ.)

## 9. Units

Nineteen unit types. (N, "19 Unit Types".) The stats are the official stat sheet's, which the remake's unit data matches in every cell.

### Stats

Blocking is from the front; rule 5.14 gives the side. "Tele" marks teleport movement (rule 4.6). "Opens waiting" is rule 3.12.

| Unit | Hit Points | Power | Armor | Blocking | Recovery | Movement | Opens waiting |
|---|---|---|---|---|---|---|---|
| Knight | 50 | 22 | 25 | 80 | 1 | 3 | no |
| Scout | 40 | 18 | 8 | 60 | 2 | 4 | yes |
| Assassin | 35 | 18 | 12 | 70 | 1 | 4 | no |
| Cleric | 24 | 12 | 0 | 0 | 5 | 3 | no |
| Pyromancer | 30 | 15 | 0 | 33 | 3 | 3 | yes |
| Enchantress | 35 | 0 | 0 | 0 | 3 | 3 | no |
| Dragonspeaker Mage | 30 | 15 | 0 | 33 | 3 | 3 | yes |
| Dark Magic Witch | 28 | 24 | 0 | 20 | 3 | 3 | yes |
| Lightning Ward | 56 | 30 | 18 | 100 | 4 | 0 | no |
| Barrier Ward | 32 | 0 | 0 | 100 | 2 | 0 | no |
| Mud Golem | 60 | 20 | 0 | 0 | 2 | 5 Tele | yes |
| Golem Ambusher | 60 | 20 | 0 | 0 | 3 | 2 | yes |
| Frost Golem | 60 | 0 | 0 | 0 | 2 | 2 | no |
| Stone Golem | 60 | 0 | 30 | 0 | 4 | 2 | no |
| Dragon Tyrant | 68 | 28 | 16 | 40 | 3 | 4 Tele | yes |
| Berserker | 42 | 22 | 0 | 25 | 1 | 3 | no |
| Beast Rider | 38 | 19 | 15 | 45 | 1 | 4 | no |
| Poison Wisp | 30 | 4 | 0 | 0 | 2 | 6 Tele | yes |
| Furgon | 48 | 0 | 0 | 50 | 1 | 3 | no |

Sources: U for every cell; the Legends stat sheet, `commoncrawl/pages/digisonline.com/tactics/units/statsheet.php__d09f3a5d49.html`; N news 11 for the Poison Wisp's 30; R `unitData.js`. The Cleric's Power is its heal. The Poison Wisp's Power of 4 is its poison (L 5.7 c).

### Attacks

"Kind" is rule 5.7, 5.8, or 5.9.

| Unit | Attack | Kind | Reach and area |
|---|---|---|---|
| Knight | Sword | Blockable | One adjacent tile |
| Scout | Arrow | Blockable | Any tile within distance 6; the first unit on the line of sight (rule 5.5) |
| Assassin | Strike | Blockable | All 4 adjacent tiles at once |
| Cleric | Heal | Heal | Every unit of its own team, itself included; no range |
| Pyromancer | Fire | Unblockable | A tile within distance 3, its own included; that tile and its 4 neighbors |
| Enchantress | Paralyze | Focus | Every other unit within distance 2 |
| Dragonspeaker Mage | Fire | Unblockable | As the Pyromancer |
| Dark Magic Witch | Dark energy | Unblockable | One of the 4 straight lines; all 4 tiles of it |
| Lightning Ward | Lightning | Unblockable | One tile within distance 3, its own included |
| Barrier Ward | Barrier | Focus | One unit within distance 6, or itself |
| Mud Golem | Punch | Blockable | One adjacent tile |
| Golem Ambusher | Boulder | Blockable | One tile at distance 4 or 5 |
| Frost Golem | Paralyze | Focus | One unit within distance 4 |
| Stone Golem | Armor | Focus | Its own tile or an adjacent one; that tile and its 4 neighbors |
| Dragon Tyrant | Fireball | Unblockable | One of the 4 straight lines, up to 3 tiles; the first unit on it |
| Berserker | Claws | Blockable | One adjacent tile |
| Beast Rider | Polearm | Blockable | One of the 4 straight lines; both of the next 2 tiles |
| Poison Wisp | Poison | Focus | All 4 straight lines at once, 2 tiles each (8 tiles) |
| Furgon | Summon | Summon | A tile within distance 2, its own included; that tile and its 4 neighbors |

Sources: U for each unit's wording and its range diagram; R `unitData.js` and `Unit.js` 93–189 for the exact tiles. **guess**: the Lightning Ward's own tile, which it may aim at like the Pyromancer.

### Notes per unit

**9.1 Scout.** The arrow is blocked or not by the unit it actually hits, judged from the Scout's tile. (R `Unit.js` 176–179.)

**9.2 Assassin, Desperation Attack.** Usable when her Hit Points are below 5 and her team has exactly one Assassin. She is destroyed, and every unit on the 4 adjacent tiles takes 99 damage that armor does not reduce and that only a Barrier stops. (U Assassin; A t-13032, 2004-11-26; N entry 60.)

**9.3 Cleric.** The heal restores 12 to every unit of its team that is below its starting Hit Points, the Cleric included, and skips units under a Barrier. The Cleric may heal when nobody is hurt. (U; L 5.2 a; R `Unit/Cleric.js` 4–12.)

**9.4 Beast Rider.** Each of the two units gets its own block; the second is reached even when the first blocks. (U Beast Rider, 2005.)

**9.5 Dark Magic Witch.** Units on the line do not shield those behind them. (R `Unit.js` 117–130.)

**9.6 Lightning Ward.** Its turn ends when it attacks. (R `GameState.js` 693–724.)

**9.7 Barrier Ward.** While it holds a Barrier it is focusing, so it cannot block and can be hit, which ends the Barrier. (L 5.3 b.)

**9.8 Mud Golem, quake.** Usable when its team has exactly one Mud Golem. Every unit within distance 3, friend or enemy, takes an unblockable hit of Power 15 at distance 1, 10 at 2, and 5 at 3, reduced by armor. Poison Wisps are immune. Shrubs in its reach are destroyed. (U Mud Golem; U Poison Wisp; P, and the players' forum for the Shrubs: the Mud Golem "moves in and destroys" them.)

**9.9 Stone Golem.** Each unit in the area has +30 Armor for as long as the Golem focuses, and keeps it after moving away. The Golem may be in its own area. (U Stone Golem; S nBZJkeG51JU 16:38, "Armor : 8 +30".)

**9.10 Dragonspeaker Mage, Dragonspeak.** Passive. While a team has a Dragonspeaker Mage and a Dragon Tyrant, the Dragon gives 12 Power to each Pyromancer and Dragonspeaker Mage on the team. If that would take more than the Dragon's 28, the Dragon's Power falls to 0 and the 28 is shared evenly, rounded to the nearest whole number, halves up. With one caster the Dragon has 16 and the caster 27; with two, 4 and 27 each; with three, 0 and 24 each; with eight, 0 and 19 each. (U Dragonspeaker Mage; P, two players' charts: the FAQ's, and Mnrogar's, which also gives 22, 21, 20, 19, and 19 for four to eight casters; R `Unit/DragonspeakerMage.js` 36–93.) The bonus is worked out again whenever one of these units is destroyed. With two Dragonspeaker Mages and no Pyromancer the remake gives each Mage 14 and the Dragon 0; this spec follows the official wording, 12 to each caster, so the Mages have 27 each and the Dragon 4.

**9.11 Berserker.** A hit adds 1 turn to the target's wait. A blocked attack does not. (U Berserker; L 4.7.)

**9.12 Poison Wisp.** Immune to the Mud Golem's quake. (U.)

**9.13 Furgon, Summon.** A Shrub grows on every empty tile of the area; the area must have at least one. Summoning needs no focus. It is the Furgon's attack, for its wait as for the rest of its turn (rules 3.3 and 6.2). (U Furgon; R `Unit/Furgon.js` 75–90.) **guess**: Summon as the attack for the wait.

**9.14 Shrubs.** A Shrub belongs to the Furgon's team, has no Hit Points, cannot act, does not step aside, blocks movement and line of sight, and is destroyed by any blockable or unblockable attack that reaches it. Healing and focus spells ignore it. Shrubs do not wilt. (L 2.6; N entry 44; U Furgon, 2005; R `unitData.js` 390–395, `evergreen: true`.)

**9.15 Furgon, enraged.** When an enemy attack destroys a mobile unit of the Furgon's team, the Furgon's wait is cleared and it is enraged until the end of its owner's next turn. (U Furgon; R `Unit/Furgon.js` 21–66.)

**9.16 Furgon, Enraged Attack.** Usable when the Furgon is enraged, its team has exactly one Furgon, and Shrubs stand on every tile next to it: all 4, or fewer at the board's edge. A Shrub grows on every empty tile next to every enemy unit that is able to move, which is every enemy mobile unit, whatever its wait or paralysis. The Furgon is then exhausted for 6 turns: it waits 6 of its owner's turns, and until that wait is over it cannot block and cannot step aside. (U Furgon, which gives the conditions and the 6 turns; R `Unit/Furgon.js` 91–107, 209–243 for what the attack does, which the official page gives only as "encage all enemies in wild growth".) **guess**: "able to move" as every mobile unit, the 6 turns as a wait, and the Furgon at the board's edge.

## 10. Outside a game

These are recorded from the original. Spirecrown rates with Glicko-2 rather than the original's Elo (`server/README.md`, Ratings), and has no drops.

**10.1 Drops.** At unannounced times, about 5 a day, a red chat line names a unit, and the winner of every game then in progress receives one. A player not in a game gets nothing. A win because the opponent left counts. (G support page; A t-1491, t-2130; S 39pl1t8AOxs 01:03, "IF YOU ARE CURRENTLY IN BATTLE, THE WINNER WILL GAIN ONE ENCHANTRESS!!")

**10.2** The rate was about one per 72 hours at first, one per 30 hours from 2003-12-12, and 5 a day from 2003-12-24. (A t-1491, t-2130.)

**10.3** Legends drop lists. Common: Cleric, Pyromancer, Barrier Ward, Dark Magic Witch, Enchantress, Mud Golem. Rare: Assassin, Frost Golem, Beast Rider, Furgon. (`commoncrawl/pages/digisonline.com/tactics/play__a27dd47157.html`.)

**10.4 Accounts.** An account holds up to 10 units on the field and 25 more off it. (G.) Paying accounts were given further units outright: on Legends the Frost Golem, Golem Ambusher, Dragon Tyrant, Berserker, Beast Rider, and Furgon, and after a second payment the Mud Golem, Stone Golem, Dragonspeaker Mage, and Poison Wisp. (`pages/legends/gold_.txt`.)

**10.5 Ratings.** Each account has a rating, changed by each rated game from the two players' ratings and the result. (N entries 40, 42.) The remake's code, citing the original, uses the Elo formula on a 400-point scale with a factor of 32 below 1200, 22.4 from 1200 to 1399, and 16 from 1400. (R `utils/elo.js` 1–41 only.)

**10.6 Lobby.** A game starts when two players sit at the two sides of an empty arena. The lobby has nine floors. (G lobby page; W.)

## 11. Dated changes in the original

| Date | Change | Source |
|---|---|---|
| 2003-10-29 | The game goes online | N 1 |
| 2003-10-30 | Knight and Assassin blocking lowered; Dark Magic Witch Power raised | N 2 |
| 2003-11-02 | Two-minute turn timer | N 5 |
| 2003-11-12 | The timer shortens as units are lost | N 12 |
| 2003-11-13 | Surrender needs a one-second hold | N 13 |
| 2003-11-28 | Mud Golem released | A t-446 |
| 2003-12-02 | Dragon Tyrant released | A t-820 |
| 2003-12-10 | Beast Rider released | N 26 |
| 2003-12-11 | Stone Golem released | A t-1454 |
| 2003-12-20 | Off-field limit raised to 25 | N 31 |
| 2004-01-25 | Furgon released | N 41 |
| 2004-02-03 | Shrubs lose their Hit Points and fall to any attack | N 44 |
| 2004-02-27 | The 30-turn draw | N 50 |
| 2004-10-14 | Scouts and Furgons limited to 1 | N 57 |
| 2004-10-17 | Golem Ambusher released | N 58 |
| 2004-11-01 | Poison Wisp released | N 59 |
| 2004-11-15 | The Assassin's Desperation Attack | N 60 |
| by 2005-03-02 | Blocking compensates, unseen: a block lowers the unit's next chance and a hit raises it | B; P t-15394 |
| 2005-11-23 | The Furgon's Enraged Attack | N 64 |
| 2005-12-02 | Berserker released | N 66 |
| 2006-01-26 | Start-of-game waits (rules 3.12, 3.13); Poison Wisp to 30 Hit Points; Golem Ambusher range to 4–5 | N news 11, 12 |
| 2006-03-29 | The blocking modifier is shown, it fades each turn, and the side chance can no longer exceed the front | N news 7; B |

## 12. Where the two editions differ

This spec follows the Legends column.

| Rule | Legends 1.55 | Commercial 1.48 |
|---|---|---|
| Scouts on the field | 1 | 2 |
| Stone Golems on the field | 1 | 2 |
| Poison Wisp Hit Points | 30 | 34 |
| Golem Ambusher range | 4 to 5 | 5 to 6 |
| Barrier and changing direction | Kept | Lost |
| Start-of-game waits | Rules 3.12 and 3.13 | None |
| A ward's wait after attacking | Full Recovery | Half, rounded up |
| The blocking modifier | In the Rule Book | Not in the Rule Book |

## 13. What is unconfirmed

Rules that rest on the fan remake alone, to be replaced if an original source turns up: the board's size as a stated number (1.1, supported by measurement); automatic facing after a move or an attack (4.7, 5.3); the path preference (4.8); the geometry of front, side, and back (5.12, 5.13); the blocking modifier's amounts and its cut-off at 2 (5.18, 5.19), except a Knight's amounts after a block or a hit from the side, which the game's readings show; the timer's curve and the 300-second first turn (3.15, 3.16); that waits count down on the owner's turns only (6.4); that poison ends a caster's focus (7.5); what counts as contact (8.6); and what the Furgon's Enraged Attack does (9.16). Every one of those readings is of a Knight, whose Blocking of 80 gives the same 120 under `200 − Blocking` as under other forms of the side's fall, so they leave other units' amounts open; the developer's post gives what the amounts are for, not their size, and one player's reading of an Assassin fits the rise by Blocking.

This spec's own choices, marked **guess** above: opposite seating only (1.7); the order of block draws within one attack (5.15); the timer's rounding, its limit when both teams start with one unit, and the limit set as the turn starts (3.15); the 300 seconds counted by turn number (3.16); a teleport's facing on a diagonal it does not already point along (4.7); the path's second and third preferences (4.8); line of sight on the grid (5.6); the side block rounded down, and the sum rounded down before it is halved (5.14); the order of the modifier's two steps (5.19); a focus spell that catches no unit (7.4); what counts as a pass (8.4); the Lightning Ward's own tile in its reach (section 9's attacks table); Summon as the Furgon's attack for its wait (9.13); and the readings of "able to move", the 6 exhausted turns, and the Furgon at the board's edge (9.16).

The one lead still open is Nad's pictures, `knightSIDES.bmp` above all, which would confirm or correct the regions of front, side, and back (5.12, 5.13). Common Crawl and Arquivo.pt do not hold them; the Wayback Machine has not been asked yet.
