// The lessons, in order. Their words are held to the engine by lessons.test.ts. This module imports
// only types, so the lessons' list never waits for the rules' WebAssembly.
import type { Lesson } from "./lesson";

export const LESSONS: Lesson[] = [
  {
    id: "moving",
    title: "Moving and facing",
    about: "Select a unit, move it, end the turn, and turn to face the enemy.",
    pieces: [
      { side: "south", type: "knight", tile: "f9", facing: "N" },
      { side: "north", type: "knight", tile: "j5", facing: "S" },
    ],
    steps: [
      {
        say: "This is your Vanguard, on f9. Select it: click or tap it, or go to it with the arrow keys and press Enter.",
        hint: "First select your Vanguard on f9: click or tap it, or go to it with the arrow keys and press Enter.",
        goal: { kind: "select", unit: "f9" },
      },
      {
        say: "The dots mark every tile the Vanguard can reach this turn. Its Movement is 3: it moves up to 3 tiles, one step at a time to the north, east, south, or west. Move it to f6, the tile marked at its corners.",
        hint: "Move the Vanguard to f6, the tile marked at its corners: choose f6 while the dots show.",
        goal: { kind: "move", unit: "f9", to: ["f6"] },
      },
      {
        say: "A unit faces the way it last stepped, so your Vanguard now faces north. Each turn you command one unit, and you can end the turn at any point. Press End turn.",
        hint: "Press End turn to end your turn here.",
        goal: { kind: "pass" },
        reply: [{ kind: "move", unit: "j5", to: "h6" }],
      },
      {
        say: "North's Vanguard has come to h6, east of yours. A unit blocks best from the front and can't block from behind, so turn your Vanguard to face it: select it and press the E button in the panel. Turning comes last: it ends your turn.",
        hint: "Select your Vanguard on f6 and press the E button, to face east toward North's Vanguard.",
        goal: { kind: "face", unit: "f9", facing: "E" },
      },
    ],
    done: "A unit moves up to its Movement, one step at a time. End turn ends a turn whenever you like, and turning a unit comes last and ends it too. Keep your units' fronts toward the enemy.",
    more: { part: "moving", name: "Moving" },
  },
  {
    id: "attacking",
    title: "Attacking",
    about: "Move next to an enemy, aim, read what the attack would do, then strike.",
    pieces: [
      { side: "south", type: "knight", tile: "e9", facing: "N" },
      { side: "north", type: "cleric", tile: "f7", facing: "S" },
    ],
    steps: [
      {
        say: "A unit can move and attack in the same turn. Your Vanguard's sword reaches one tile next to it. Select your Vanguard on e9 and move it next to North's Mender on f7: either tile marked at its corners.",
        hint: "Move your Vanguard to f8 or e7, a tile marked at its corners, next to the Mender.",
        goal: { kind: "move", unit: "e9", to: ["f8", "e7"] },
      },
      {
        say: "The Vanguard has moved, so it is ready to attack: the stripes mark the tiles it can aim at. Choose f7 once. The first choice only aims; nothing happens yet.",
        hint: "Choose f7, the Mender's tile, once, to aim at it.",
        goal: { kind: "aim", unit: "e9", at: "f7" },
      },
      {
        say: "The panel now shows what the attack would do: a 100% chance and 22 damage. The Mender's Block is 0%, so it can't block. Choose f7 again, or press Attack f7, to strike.",
        hint: "Choose f7 a second time, or press Attack f7, to strike.",
        goal: { kind: "attack", unit: "e9", at: "f7" },
      },
    ],
    done: "Every attack takes two choices. The first aims and shows the chance and the damage; Escape takes it back. The second strikes.",
    more: { part: "attacking", name: "Attacking" },
  },
  {
    id: "blocking",
    title: "Blocking",
    about: "See why an attack from the side or the back beats one from the front.",
    pieces: [
      { side: "north", type: "knight", tile: "f6", facing: "S" },
      { side: "south", type: "knight", tile: "f7", facing: "N" },
      { side: "south", type: "knight", tile: "e6", facing: "E" },
      { side: "south", type: "knight", tile: "f5", facing: "S" },
    ],
    steps: [
      {
        say: "North's Vanguard on f6 faces south, toward your Vanguard on f7. Select your Vanguard on f7, press Attack (or A), and choose f6 once to aim. Don't strike yet.",
        hint: "Aim from f7 first: select the Vanguard on f7, press Attack, and choose f6 once.",
        goal: { kind: "aim", unit: "f7", at: "f6" },
      },
      {
        say: "From the front, a Vanguard blocks 80 times in 100, so you have a 20% chance. Now aim at f6 from your Vanguard on e6, at its side.",
        hint: "Not yet. Select your Vanguard on e6, press Attack, and choose f6 once.",
        goal: { kind: "aim", unit: "e6", at: "f6" },
      },
      {
        say: "From the side, the block is halved, to 40 in 100: a 60% chance. Now aim at f6 from your Vanguard on f5, behind it.",
        hint: "Not yet. Select your Vanguard on f5, press Attack, and choose f6 once.",
        goal: { kind: "aim", unit: "f5", at: "f6" },
      },
      {
        say: "From behind, an attack can't be blocked: a 100% chance. The damage, 17, is the same from every side. Strike.",
        hint: "Strike from f5: choose f6 again, or press Attack f6.",
        goal: { kind: "attack", unit: "f5", at: "f6" },
      },
    ],
    done: "Attack from the side or from behind when you can, and keep your own units facing the enemy. Each block and each hit also changes a unit's next chance to block; How to play explains how.",
    more: { part: "blocking", name: "Blocking" },
  },
  {
    id: "recovery",
    title: "Recovery",
    about: "Why a unit sits out turns after it acts, and how its wait counts down.",
    pieces: [
      { side: "south", type: "pyromancer", tile: "d8", facing: "N" },
      { side: "south", type: "knight", tile: "f8", facing: "N", wait: 1 },
      { side: "north", type: "knight", tile: "e6", facing: "S" },
    ],
    steps: [
      {
        say: "The number on a token is the unit's wait: how many of your turns it must sit out before you can command it again. Your Vanguard on f8 shows 1, so it can't act this turn. Your Flamecaster on d8 has none: throw fire at North's Vanguard on e6. Select the Flamecaster, press Attack (or A), and choose e6 twice. Fire can't be blocked.",
        hint: "Use the Flamecaster on d8, since the Vanguard is waiting: select it, press Attack, and choose e6 twice.",
        goal: { kind: "attack", unit: "d8", at: "e6" },
      },
      {
        say: "The fire hit for 11. A unit that attacks without moving waits half its Recovery, rounded up: the Flamecaster's Recovery is 3, so it will wait 2 turns. Moving it now as well would make that its full 3. Press End turn.",
        hint: "Press End turn. Moving the Flamecaster now would make it wait 3 turns instead of 2.",
        goal: { kind: "pass" },
      },
      {
        say: "North passed. At the end of your turn your Vanguard's wait counted down from 1 to 0, and the Flamecaster took its wait of 2. Move the Vanguard to f6, beside North's Vanguard.",
        hint: "Move your Vanguard from f8 to f6, the tile marked at its corners. The Flamecaster is waiting.",
        goal: { kind: "move", unit: "f8", to: ["f6"] },
      },
      {
        say: "Attack North's Vanguard on e6 from its side: choose e6 twice.",
        hint: "Choose e6 twice, or press Attack e6, to strike from f6.",
        goal: { kind: "attack", unit: "f8", at: "e6" },
      },
      {
        say: "The Vanguard moved and attacked, so it waits its full Recovery of 1. Press End turn, then watch both waits count down: with no unit able to act, your next turn passes by itself.",
        hint: "Press End turn.",
        goal: { kind: "pass" },
      },
    ],
    done: "A unit that moves and attacks waits its full Recovery; one that only moves waits half, rounded down; one that only attacks waits half, rounded up; one that only turns doesn't wait. Waits count down at the end of each of your turns, and a turn in which none of your units can act passes by itself, as yours just did.",
    more: { part: "recovery", name: "Recovery" },
  },
  {
    id: "opening",
    title: "The start of a game",
    about: "Why some units sit out the first turn, and why going second makes up for it.",
    pieces: [
      { side: "south", type: "knight", tile: "f9", facing: "N" },
      { side: "south", type: "scout", tile: "h9", facing: "N", wait: 1 },
      { side: "south", type: "pyromancer", tile: "d9", facing: "N", wait: 1 },
      { side: "north", type: "scout", tile: "f3", facing: "S" },
      { side: "north", type: "pyromancer", tile: "g4", facing: "S" },
    ],
    steps: [
      {
        say: "This is a game's first turn, and you go first. So that nobody strikes hard before the other side can answer, eight units start every game with a wait of 1, among them the Longbow and the Flamecaster: yours show the 1. Your Vanguard isn't one of them. Move it to f7.",
        hint: "Move your Vanguard from f9 to f7, the tile marked at its corners. Your Longbow and Flamecaster sit out this first turn.",
        goal: { kind: "move", unit: "f9", to: ["f7"] },
      },
      {
        say: "Your Vanguard could still attack or turn, but nothing is in reach. Press End turn and watch North's first turn.",
        hint: "Press End turn.",
        goal: { kind: "pass" },
        reply: [{ kind: "attack", unit: "f3", at: "f7" }],
      },
      {
        say: "North went second, so its units' opening wait was cleared: its Longbow shot at once, and your Vanguard blocked it from the front. At the end of your first turn your own waits counted down to 0. Now shoot North's Flamecaster on g4 with your Longbow on h9: select it, press Attack, and choose g4 twice.",
        hint: "Select your Longbow on h9, press Attack, and choose g4 twice.",
        goal: { kind: "attack", unit: "h9", at: "g4" },
      },
    ],
    done: "The Longbow, Flamecaster, Wyrmcaller, Hexer, Mire Titan, Boulder Titan, Elder Drake, and Blight Moth start each game waiting 1 turn. The player who goes second has that wait cleared, so the first player opens without those units and the second has every unit.",
    more: { part: "start", name: "The start of a game" },
  },
  {
    id: "focus",
    title: "Focus spells",
    about: "How a caster holds a spell on a unit for as long as it focuses, and how to break it.",
    pieces: [
      { side: "south", type: "knight", tile: "f9", facing: "N" },
      { side: "south", type: "scout", tile: "d8", facing: "N" },
      { side: "north", type: "frost-golem", tile: "f5", facing: "S" },
    ],
    steps: [
      {
        say: "North's Rime Titan on f5 can paralyze one unit up to 4 tiles away. Move your Vanguard to f7 to close in on it.",
        hint: "Move your Vanguard from f9 to f7, the tile marked at its corners.",
        goal: { kind: "move", unit: "f9", to: ["f7"] },
      },
      {
        say: "The Titan is still out of your Vanguard's reach. Press End turn.",
        hint: "Press End turn.",
        goal: { kind: "pass" },
        reply: [{ kind: "attack", unit: "f5", at: "f7" }],
      },
      {
        say: "The Titan paralyzed your Vanguard, marked Z: it can't be commanded or block. The spell is a focus: it lasts as long as the Titan keeps focusing, marked F, and a focusing unit can't block. Damage the caster and the focus breaks: shoot the Titan with your Longbow on d8, choosing f5 twice.",
        hint: "Your Vanguard is paralyzed. Select your Longbow on d8, press Attack, and choose f5 twice.",
        goal: { kind: "attack", unit: "d8", at: "f5" },
      },
    ],
    done: "The hit broke the focus, and your Vanguard is free. A focus ends when its caster is damaged, paralyzed, or poisoned, when the caster is given any command, or when every unit it holds is gone or has moved away. Five units cast focus spells: the Mesmer, the Aegis Spire, the Rime Titan, the Granite Titan, and the Blight Moth.",
    more: { part: "focus", name: "Focus" },
  },
  {
    id: "poison",
    title: "Poison and the Barrier",
    about:
      "Leave a Blight Moth's poison by moving, and shield a unit with the Aegis Spire's Barrier.",
    pieces: [
      { side: "south", type: "scout", tile: "f8", facing: "N" },
      { side: "south", type: "barrier-ward", tile: "d9" },
      { side: "north", type: "poison-wisp", tile: "f4", facing: "S" },
      { side: "north", type: "knight", tile: "i7", facing: "S" },
    ],
    steps: [
      {
        say: "North's Blight Moth on f4 can teleport up to 6 tiles, then poison every unit up to 2 tiles from it along its four straight lines. Press End turn and watch.",
        hint: "Press End turn.",
        goal: { kind: "pass" },
        reply: [
          { kind: "move", unit: "f4", to: "f6" },
          { kind: "attack", unit: "f4", at: "f6" },
        ],
      },
      {
        say: "Your Longbow is poisoned, marked V. Poison took 4 hit points when it landed and 4 more at the end of North's turn; it takes 4 at the end of every turn, but never below 1. A poisoned unit can't attack, but it can move and block, and moving leaves the poison behind. Move your Longbow to g9, out of the Moth's lines.",
        hint: "Move your Longbow to g9, the tile marked at its corners, to leave the poison.",
        goal: { kind: "move", unit: "f8", to: ["g9"] },
      },
      {
        say: "Your Longbow is free of the poison, though it still can't attack this turn. It has only moved, so it will wait 1 turn. Press End turn.",
        hint: "Press End turn.",
        goal: { kind: "pass" },
        reply: [{ kind: "move", unit: "i7", to: "g8" }],
      },
      {
        say: "North's Vanguard has come up behind your Longbow, on g8. Your Aegis Spire on d9 can put a Barrier on one unit up to 6 tiles away: a unit under a Barrier is untouched by every attack except focus spells. Select the Spire and choose g9 twice.",
        hint: "Select the Aegis Spire on d9 and choose g9 twice, to shield your Longbow.",
        goal: { kind: "attack", unit: "d9", at: "g9" },
        reply: [{ kind: "attack", unit: "i7", at: "g9" }],
      },
    ],
    done: "North's Vanguard struck from behind, and the Barrier stopped it. A Barrier ends when its unit moves or attacks, but turning keeps it, and the Spire's Barrier lasts only while the Spire focuses. Focus spells, such as poison and paralysis, get through it.",
    more: { part: "status", name: "Status effects" },
  },
  {
    id: "specials",
    title: "Special attacks",
    about: "The Thornkeeper's Wild Growth, the Shade's Last Rite, and the Mire Titan's Quake.",
    pieces: [
      { side: "south", type: "furgon", tile: "e8", facing: "N" },
      { side: "south", type: "knight", tile: "g9", facing: "N", hp: 10 },
      { side: "south", type: "assassin", tile: "f5", facing: "N", hp: 4 },
      { side: "south", type: "mud-golem", tile: "h8", facing: "N" },
      { side: "north", type: "knight", tile: "i9", facing: "W" },
      { side: "north", type: "knight", tile: "f4", facing: "S" },
      { side: "north", type: "scout", tile: "e5", facing: "E" },
    ],
    steps: [
      {
        say: "Three units have a special attack, made with a button in the panel. Each is the unit's attack for its turn, and each needs its unit to be the only one of its kind on the team. The Thornkeeper's needs Thornbushes on every side of it, so grow them first: select your Thornkeeper on e8, press Attack, and choose its own tile, e8, twice.",
        hint: "Select the Thornkeeper on e8, press Attack, and choose e8 twice, to grow Thornbushes around it.",
        goal: { kind: "attack", unit: "e8", at: "e8" },
      },
      {
        say: "Thornbushes block movement and line of sight, and any attack that reaches one destroys it. Press End turn.",
        hint: "Press End turn.",
        goal: { kind: "pass" },
        reply: [
          { kind: "move", unit: "i9", to: "g10" },
          { kind: "attack", unit: "i9", at: "g9" },
        ],
      },
      {
        say: "North destroyed your Vanguard, so your Thornkeeper is enraged until the end of this turn, and its wait is cleared. Enraged and walled in by Thornbushes, it can use Wild Growth: a Thornbush grows on every empty tile next to every North unit that can move. Select the Thornkeeper and press Wild Growth.",
        hint: "Select the Thornkeeper on e8 and press Wild Growth in the panel.",
        goal: { kind: "special", unit: "e8" },
      },
      {
        say: "North's units are walled in, and your Thornkeeper is exhausted: it waits 6 turns and can't block until then. Your Shade on f5 has 4 hit points. Below 5 she can use Last Rite: she is destroyed, and every unit next to her takes 99 damage that only a Barrier stops. Select her and press Last Rite.",
        hint: "Select the Shade on f5 and press Last Rite in the panel.",
        goal: { kind: "special", unit: "f5" },
      },
      {
        say: "Both North units beside the Shade are gone. Last, your Mire Titan's Quake hits every unit within 3 tiles of it, yours too: 15 damage at 1 tile, 10 at 2, and 5 at 3, less Armor. It also destroys Thornbushes in reach. Select the Titan on h8 and press Quake.",
        hint: "Select the Mire Titan on h8 and press Quake in the panel.",
        goal: { kind: "special", unit: "h8" },
      },
    ],
    done: "Quake took 5 from your own Thornkeeper and 4 from North's Vanguard, through its Armor, and cleared the Thornbushes in reach. Wild Growth needs its Thornkeeper enraged and walled in, Last Rite needs the Shade below 5 hit points, and Quake can be used whenever the Titan can attack.",
    more: { units: ["furgon", "assassin", "mud-golem"] },
  },
  {
    id: "ending",
    title: "How a game ends",
    about: "Win by leaving the enemy no unit that can move, and see the draws coming.",
    pieces: [
      { side: "south", type: "knight", tile: "e8", facing: "N" },
      { side: "north", type: "knight", tile: "f5", facing: "S", hp: 15 },
      { side: "north", type: "lightning-ward", tile: "i3" },
    ],
    steps: [
      {
        say: "A game is a draw when both players pass 3 turns in a row each, moving and attacking nothing. A turn that passes by itself counts; a turn in which a unit only turned doesn't. Press End turn: North will pass too.",
        hint: "Press End turn.",
        goal: { kind: "pass" },
      },
      {
        say: "One pass each. Press End turn once more.",
        hint: "Press End turn.",
        goal: { kind: "pass" },
      },
      {
        say: "Two passes each: one more each and the game is a draw. No attack has reached an enemy for 4 turns, either; after 30 such turns in a row, 15 each, the game is a draw as well. A move or an attack breaks the run of passes: move your Vanguard to e5, beside North's Vanguard.",
        hint: "Move your Vanguard from e8 to e5, the tile marked at its corners.",
        goal: { kind: "move", unit: "e8", to: ["e5"] },
      },
      {
        say: "You win when every enemy unit that can move is destroyed or paralyzed. North's Storm Spire can't move, so it doesn't count: the Vanguard is North's last unit that can. It has 15 hit points, and your attack from its side does 17. Choose f5 twice.",
        hint: "Choose f5 twice, or press Attack f5, to strike from e5.",
        goal: { kind: "attack", unit: "e8", at: "f5" },
      },
    ],
    done: "A game is also a draw when no unit that can move is left on either side. You can surrender at any time by holding Hold to surrender for a full second, and leaving an online game loses it.",
    more: { part: "game-end", name: "How a game ends" },
  },
  {
    id: "first-game",
    title: "Your first game",
    about: "Choose a team of 4 and play a whole game against the computer on Beginner.",
    game: {
      offer: ["knight", "assassin", "frost-golem", "scout", "pyromancer", "cleric"],
      choose: 4,
      tiles: ["e3", "f3", "g3", "f2"],
      north: [
        { type: "knight", tile: "e3" },
        { type: "knight", tile: "g3" },
        { type: "scout", tile: "f2" },
        { type: "cleric", tile: "f1" },
      ],
      level: "beginner",
      team: "A full team has up to 10 units, set out on your five home rows, and the team builder makes those. For this game, choose 4 of these 6 units; they stand on g9, f9, e9, and f10, in the order listed. North, the computer on Beginner, has two Vanguards, a Longbow, and a Mender. Nothing is timed.",
      play: "Win by destroying or paralyzing every North unit that can move. You move first. Everything from the lessons applies, and How to play has every rule.",
    },
    done: "The team builder makes teams of up to 10 units, each on the tile you choose, and keeps them on this device for games against the computer or a friend.",
    more: { part: "team", name: "Your team" },
  },
];

/** The address of a lesson on the play page. */
export function lessonHref(id: string): string {
  return `/play.html?lesson=${id}`;
}
