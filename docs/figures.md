# Figures

Each unit stands on its tile as a figure: a flat drawing in two tones, with its side's color as a trim, on a base in its side's shape (round for North, a shield for South). All the drawings are in one sprite, `web/src/figures.svg`, which the board, the team builder, the panel, the unit guide, the rules' small boards, and the home page's picture draw from with `<use href="#figure-…">`. Settings' "Units on the board" can swap them for the two-letter marks.

The figures are Spirecrown's own. Each is drawn from the brief below, not from the original game's images: the roles are the ones Tactics Arena Online players know, and the poses, shapes, mounts, and props are new. Anyone redrawing a figure, or painting a whole set, works to the same terms, and a set that keeps the ids and the box replaces the file with no change to the code.

## Views

A unit that faces has two views: a front, which looks toward the viewer's lower right, and a back, which looks toward the upper right. The other two directions are the same views mirrored, so the four facings come from two drawings. The board picks the view and the mirror from the facing as the screen shows it from the player's seat. The Storm Spire, the Aegis Spire, and the Thornbush face no direction (rules 1.3 and 9.14) and have a front only. That makes 37 views for the twenty figures.

Each view is a `<symbol>` with the id `figure-<engine type>-<front or back>`, such as `figure-dragonspeaker-mage-back`. The ids use the engine's type names, which never change.

## The box

Every view is drawn in `viewBox="0 0 40 44"`, with the feet at (20, 42), which the board puts at the tile's center. Half of the 3-unit outline lies outside the shape, and nothing touches the box's edge, so the tallest figures stop 40 units above the feet and the widest span 36. People stand 30 to 36 units tall, casters with hats or staffs up to 40, and the Titans and the Drake 36 to 40.

## Paint

A drawing carries no colors of its own. Each drawn element has exactly one of four classes, which `web/src/board.css` paints:

| Class | Paint |
|---|---|
| `fig-body` | The whole silhouette, weapons and props included, in the figure's tone (`--figure-tone`), outlined 3 units wide in `--token-line` |
| `fig-shade` | The second tone (`--figure-shade`) |
| `fig-trim` | The side's color, from `--trim`, which each token sets and the `<use>` passes on |
| `fig-detail` | Inner lines, 1.5 units wide in `--figure-detail`, a dark purple, unfilled |

The tones and the inner lines are the same in both color schemes. On the light tiles the outline draws the shape; on the dark tiles the tone does. The inner lines reach 3:1 on both tones and on both sides' trim, so a groove or a rune shows in either scheme.

## Rules

- Only `path`, `circle`, `ellipse`, `rect`, `polygon`, `polyline`, `line`, and `g`, each drawn element with exactly one of the four paint classes. No `fill`, `stroke`, `style`, `id`, `href`, text, images, gradients, or filters.
- The first element is the `fig-body`: one shape around the whole figure, so its outline goes round all of it. Everything else lies inside it.
- Every view has some trim, so each side's color shows from the front and the back.
- Every feature at least 3 units wide, counting its outline, and no detail that only shows when large. On a 390-pixel phone a figure is 18 to 26 pixels tall, the size of a system icon.
- Each figure reads as itself in solid black at a phone's size: no two units' silhouettes overlap by more than 85 percent.
- The back view is the same height as the front, and each view is the height the brief gives, within a unit.

`web/tests/figures.test.ts` and `web/tests/figure-legibility.test.ts` check these, the heights read from the brief below, the silhouettes rendered with resvg, and the sprite's budget: 64 KiB, and 20 KiB gzipped.

## The brief

"Front" looks toward the viewer's lower right; "back" toward the upper right. Height is from the feet to the top of the drawing.

| Unit (engine type) | Reads as | Silhouette: what tells it apart | Trim | Height |
|---|---|---|---|---|
| Vanguard (`knight`) | a knight | Full plate, a great helm with a tall fin-shaped crest, a round-topped tower shield held in front, a sword raised over the shoulder. Back: crest, cape, the shield's edge. | the shield's face (back: the cape) | 36 |
| Longbow (`scout`) | an archer | Short hooded cloak, a longbow taller than the figure held upright in front, arrows standing out of a quiver over the shoulder. Back: the quiver and arrows. | the hood | 34, bow to 40 |
| Shade (`assassin`) | a rogue | A low crouch, a deep cowl with a long scarf trailing behind, a curved dagger held out to each side (two, so mirroring changes nothing). | the scarf | 30 |
| Mender (`cleric`) | a healer | Long robe, a wide round pilgrim's hat, a lantern hanging from a short pole. | a stole down the front (back: across the shoulders) | 34 |
| Flamecaster (`pyromancer`) | a fire mage | Robe with flared sleeves, bare head, one arm raised high with a flame above the open hand, no staff. | the flame | 34, flame to 40 |
| Mesmer (`enchantress`) | a charmer | A slim figure in a long gown, a crescent circlet floating over the head, both arms held out with long hanging sleeves. | the sleeves' lining and the crescent | 36 |
| Wyrmcaller (`dragonspeaker-mage`) | a dragon priest | A heavy robe, a hood shaped as a horned dragon's skull, a tall staff ending in a hook. | a sash | 36, staff to 40 |
| Hexer (`dark-magic-witch`) | a witch | A tall pointed hat whose tip bends back, a ragged hem, a forked wand held forward. | the hat's band | 38 |
| Storm Spire (`lightning-ward`) | a ward tower | One tapering obelisk on a stepped plinth, a ring floating round its tip, a zigzag groove down its face. Front only. | the ring | 38 |
| Aegis Spire (`barrier-ward`) | a ward pylon | A short column on three feet, holding up a large round disc turned toward the viewer. Front only. | the disc's rim | 32 |
| Mire Titan (`mud-golem`) | a mud giant | A sagging, pear-shaped mass, the head sunk below the shoulders, long arms hanging to the floor, drips from the belly and hands. | a band of woven reeds at the waist | 36 |
| Boulder Titan (`golem-ambusher`) | a boulder thrower | A broad stone body with both arms up, holding a boulder over its head. | bands on the forearms | 40 with the boulder |
| Rime Titan (`frost-golem`) | an ice giant | An angular, faceted body, clusters of ice spikes on the shoulders and back, a pointed head. | a crystal set in the chest (back: between the shoulder spikes) | 38 |
| Granite Titan (`stone-golem`) | a fortress golem | Square and block-built, flat-topped, legs set wide, fists like slabs at its sides. | a band of carved runes across the chest (back: across the back) | 36 |
| Elder Drake (`dragon-tyrant`) | a dragon | On four legs, a long neck raised to a horned head, wings half spread up and back, the tail curled to the side. The widest figure. | the wings' membranes | 38 |
| Ravager (`berserker`) | a feral brute | Hunched forward, a shaggy mane over the shoulders, long arms each ending in three long claws, no weapon. | a torn sash | 32 |
| Lancer (`beast-rider`) | a mounted lancer | A rider on a long-horned ram, the mount side-on, a long lance angled forward and up past the ram's head. | the saddle cloth and a pennant on the lance | 38 |
| Blight Moth (`poison-wisp`) | a poison moth | Floating with nothing on the floor: broad rounded wings spread in a heart shape, feathered antennae, a short drip below. Its lowest point is 6 units above the feet line. | eye spots on the wings | 36 |
| Thornkeeper (`furgon`) | a forest warden | A tall shaggy figure in a cloak of brambles, branching antlers from the head, leaning on a gnarled crook. | a sash of leaves | 40 |
| Thornbush (`shrub`) | a bramble | A low, round tangle of thorny branches. Front only. | berries | 20 |
