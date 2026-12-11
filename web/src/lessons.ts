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
];

/** The address of a lesson on the play page. */
export function lessonHref(id: string): string {
  return `/play.html?lesson=${id}`;
}
