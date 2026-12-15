// The unit guide: an entry for every unit type, on /units and in a dialog over a game or a
// team. Its words are unit-text.ts's; every number, flag, and marked tile is the engine's.
import {
  aimsAtSelf,
  attackableTiles,
  attackArea,
  movableTiles,
  placesFor,
  TEAM_PLACES,
  TRAITS,
  unitLimit,
  UNITS,
} from "@spirecrown/engine";
import type { UnitType } from "@spirecrown/engine";
import { drawPosition, position, stopWhileScrolling, tileOf, unitAt } from "./diagram";
import type { Diagram, Mark, Piece } from "./diagram";
import { afterNextFrame, goToHeading, html, term } from "./dom";
import { unitSwatch } from "./grid";
import { SPECIAL_NAMES, STATS, UNIT_NAMES } from "./names";
import { adoptLinks, pageDialog, plainClick } from "./page-dialog";
import { UNIT_TEXT } from "./unit-text";

const PAGE = "/units";
/** Section 9's order, which is the roster's. */
const TYPES = Object.keys(UNIT_NAMES) as UnitType[];
/** Where the unit an entry is about stands in its diagrams. */
const HOME = "f6";
/** `[words](address)`: a link in the words. */
const LINK = /\[([^\]]+)\]\(([^)]+)\)/;

const NO_NUMBERS =
  "It has no numbers: it can't act, and it is destroyed by any attack that can harm.";
const ALWAYS_ON = "(always on)";

/** "storm-spire": the unit's Spirecrown name, as its entry's anchor. */
export function unitSlug(type: UnitType): string {
  return UNIT_NAMES[type].name.toLowerCase().replace(/ /g, "-");
}

/** The unit type whose entry has this anchor, if any. */
export function typeOfSlug(slug: string): UnitType | undefined {
  return TYPES.find((type) => unitSlug(type) === slug);
}

/** "/units#vanguard": the address of the unit's entry. */
export function unitHref(type: UnitType): string {
  return `${PAGE}#${unitSlug(type)}`;
}

/** A line the guide writes when the engine says it holds, and the rules it explains. */
interface TraitLine {
  holds(type: UnitType): boolean;
  words(type: UnitType): string;
  rules: string[];
}

const line = (holds: TraitLine["holds"], words: string, rules: string[]): TraitLine => ({
  holds,
  words: () => words,
  rules,
});

const TRAIT_LINES: TraitLine[] = [
  line((type) => unitLimit(type) === 1, "A team may field only one.", ["2.5"]),
  {
    holds: (type) => (unitLimit(type) ?? 0) > 1,
    words: (type) => `A team may field up to ${unitLimit(type)}.`,
    rules: ["2.5"],
  },
  {
    holds: (type) => placesFor(type) > 1,
    words: (type) => `It takes ${placesFor(type)} of a team's ${TEAM_PLACES} places.`,
    rules: ["2.2"],
  },
  line(
    (type) => UNITS[type].attack === "blockable",
    "Its attack is [blockable](/rules#attack-kinds): it can be blocked from the front and side.",
    ["5.7"],
  ),
  line(
    (type) => UNITS[type].attack === "unblockable",
    "Its attack is [unblockable](/rules#attack-kinds): only a Barrier stops it.",
    ["5.8"],
  ),
  line(
    (type) => UNITS[type].attack === "focus",
    "Its attack is a [focus spell](/rules#focus): it lasts while the unit keeps focusing, and nothing stops it.",
    ["5.9"],
  ),
  line(
    (type) => UNITS[type].attack === "heal",
    "Its attack [heals](/rules#damage) and never harms.",
    ["5.25"],
  ),
  line(
    (type) => UNITS[type].movement === 0 && UNITS[type].attack !== "none",
    "It never moves, and it faces no way, so it can't turn.",
    ["1.3", "3.5"],
  ),
  line(
    (type) => UNITS[type].teleports,
    "It [teleports](/rules#teleport): it lands on any empty tile in reach, whatever stands between.",
    ["4.6"],
  ),
  line(
    (type) => TRAITS[type].holdsGround,
    "It never [steps aside](/rules#moving) to let a friend through.",
    ["4.4"],
  ),
  line(
    (type) => TRAITS[type].opensWaiting,
    "It [sits out](/rules#start) its side's first turn when its side moves first.",
    ["3.12", "3.13"],
  ),
];

const south = (tile: string): Piece => ({ side: "south", type: "knight", tile });
const north = (tile: string): Piece => ({ side: "north", type: "knight", tile });

/** Each Attack diagram's other pieces and aim, by the unit types that share it. */
const ATTACKS: { types: UnitType[]; pieces: Piece[]; aim: string }[] = [
  { types: ["knight", "mud-golem", "berserker"], pieces: [south("f7")], aim: "f7" },
  { types: ["scout"], pieces: [south("f9")], aim: "f9" },
  { types: ["assassin"], pieces: [south("f7"), north("e6")], aim: HOME },
  { types: ["cleric"], pieces: [north("d8"), north("h4")], aim: HOME },
  { types: ["pyromancer", "dragonspeaker-mage"], pieces: [south("f8"), south("g8")], aim: "f8" },
  { types: ["enchantress"], pieces: [south("f8"), north("e6")], aim: HOME },
  { types: ["dark-magic-witch"], pieces: [south("f8"), south("f9")], aim: "f7" },
  { types: ["lightning-ward"], pieces: [south("f8")], aim: "f8" },
  { types: ["barrier-ward"], pieces: [north("f8")], aim: "f8" },
  { types: ["golem-ambusher"], pieces: [south("f10")], aim: "f10" },
  { types: ["frost-golem"], pieces: [south("f9")], aim: "f9" },
  { types: ["stone-golem"], pieces: [north("e7"), north("g7")], aim: "f7" },
  { types: ["dragon-tyrant"], pieces: [south("f8"), south("f9")], aim: "f7" },
  { types: ["beast-rider"], pieces: [south("f7"), south("f8")], aim: "f7" },
  { types: ["poison-wisp"], pieces: [south("f8")], aim: HOME },
  { types: ["furgon"], pieces: [], aim: "f8" },
];

function traitsOf(type: UnitType): TraitLine[] {
  return TRAIT_LINES.filter(({ holds }) => holds(type));
}

/** Dots on every tile the unit, alone on f6, can move to; null for a unit that never moves. */
export function movesDiagram(type: UnitType): Diagram | null {
  if (UNITS[type].movement === 0) return null;
  return {
    state: () => position([{ side: "north", type, tile: HOME }]),
    marks: (state) => [
      { pattern: "pattern-dots", tiles: movableTiles(state, unitAt(state, HOME).id) },
    ],
  };
}

/**
 * Stripes on every tile the unit on f6 can aim at, left off when it aims at itself, and
 * crosshatch on what its attack reaches at the diagram's aim; null for a unit with no attack.
 */
export function attackDiagram(type: UnitType): Diagram | null {
  const shown = ATTACKS.find(({ types }) => types.includes(type));
  if (!shown) return null;
  return {
    state: () => position([{ side: "north", type, tile: HOME }, ...shown.pieces]),
    marks: (state) => {
      const unit = unitAt(state, HOME).id;
      const reach: Mark = {
        pattern: "pattern-hatch",
        tiles: attackArea(state, unit, tileOf(shown.aim)),
      };
      if (aimsAtSelf(state, unit)) return [reach];
      return [{ pattern: "pattern-stripes", tiles: attackableTiles(state, unit) }, reach];
    },
  };
}

/** The Moves caption, the same sentence for every unit but its name and its Movement. */
function movesCaption(type: UnitType): string {
  const { name } = UNIT_NAMES[type];
  const { movement, teleports } = UNITS[type];
  return teleports
    ? `Dots mark every tile the ${name} on ${HOME} can teleport to with its Movement of ${movement}: any empty tile that many steps away or fewer, whatever stands between.`
    : `Dots mark every tile the ${name} on ${HOME} can reach with its Movement of ${movement} on an empty board, one step at a time to the north, east, south, or west.`;
}

/** The rules an entry explains, in the spec's order. */
function rulesOf(type: UnitType): string[] {
  const cited = [...traitsOf(type).flatMap(({ rules }) => rules), ...UNIT_TEXT[type].rules];
  const order = (rule: string) => rule.split(".").map(Number) as [number, number];
  return [...new Set(cited)].sort((a, b) => {
    const [section, number] = order(a);
    const [otherSection, otherNumber] = order(b);
    return section - otherSection || number - otherNumber;
  });
}

/** "Rules 2.5, 5.7, and 9.1.": every entry explains more than one. */
function ruleNumbers(rules: string[]): string {
  return `Rules ${new Intl.ListFormat("en", { type: "conjunction" }).format(rules)}.`;
}

/**
 * An entry's words with its links made. A link to another unit's entry goes to it on the page,
 * and in the dialog is marked with the unit, which shows it there.
 */
function written(doc: Document, words: string, inDialog: boolean): (Node | string)[] {
  const pieces = words.split(new RegExp(LINK, "g"));
  return pieces.flatMap<Node | string>((piece, index) => {
    if (index % 3 === 0) return [piece];
    if (index % 3 === 2) return [];
    const href = pieces[index + 1] ?? "";
    const type = href.startsWith(`${PAGE}#`) ? typeOfSlug(href.slice(PAGE.length + 1)) : undefined;
    if (!type) return [html(doc, "a", { href }, piece)];
    return [
      inDialog
        ? html(doc, "a", { href, "data-unit": type }, piece)
        : html(doc, "a", { href: `#${unitSlug(type)}` }, piece),
    ];
  });
}

/** A diagram in its box, named by its visible caption. */
function figure(doc: Document, id: string, diagram: Diagram, caption: string): HTMLElement {
  const box = html(
    doc,
    "div",
    { class: "diagram", role: "img", "aria-labelledby": id },
    drawPosition(doc, diagram),
  );
  stopWhileScrolling(box);
  return html(doc, "figure", {}, box, html(doc, "figcaption", { id }, caption));
}

/** The entry; `heading: false` leaves out its h2, for the dialog, whose own heading names the unit. */
export function unitEntry(
  doc: Document,
  type: UnitType,
  options: { heading?: boolean } = {},
): HTMLElement {
  const { heading = true } = options;
  const { name } = UNIT_NAMES[type];
  const slug = unitSlug(type);
  const stats = UNITS[type];
  const { attack, passive, special, notes = [] } = UNIT_TEXT[type];
  const say = (words: string) => written(doc, words, !heading);
  const part = (title: string, words: string) => [
    html(doc, "h3", {}, title),
    html(doc, "p", {}, ...say(words)),
  ];
  const list = (className: string, lines: string[]) =>
    lines.length > 0
      ? [
          html(
            doc,
            "ul",
            { class: className },
            ...lines.map((each) => html(doc, "li", {}, ...say(each))),
          ),
        ]
      : [];

  const moves = movesDiagram(type);
  const attacks = attackDiagram(type);
  const diagrams = attacks
    ? [
        html(
          doc,
          "div",
          { class: "unit-diagrams" },
          moves
            ? figure(doc, `${slug}-moves`, moves, movesCaption(type))
            : html(doc, "p", {}, `The ${name} never moves.`),
          figure(doc, `${slug}-attack`, attacks, attack?.caption ?? ""),
        ),
      ]
    : [];

  return html(
    doc,
    "section",
    { class: "unit-entry", ...(heading ? { "aria-labelledby": slug } : {}) },
    ...(heading
      ? [html(doc, "h2", { id: slug, tabindex: -1 }, unitSwatch(doc, type), ` ${name}`)]
      : []),
    stats.attack === "none"
      ? html(doc, "p", {}, NO_NUMBERS)
      : html(
          doc,
          "dl",
          { class: "unit-stats" },
          ...STATS.flatMap((stat) => term(doc, stat.name, stat.text(stats))),
        ),
    ...(attack ? part(`Attack: ${attack.name}`, attack.text) : []),
    ...list(
      "unit-traits",
      traitsOf(type).map(({ words }) => words(type)),
    ),
    ...(passive ? part(`${passive.name} ${ALWAYS_ON}`, passive.text) : []),
    ...(special ? part(SPECIAL_NAMES[type] ?? "", special) : []),
    ...list("unit-notes", notes),
    ...diagrams,
    html(doc, "p", { class: "rule-numbers" }, ruleNumbers(rulesOf(type))),
  );
}

/**
 * Writes Contents and every unit's entry, in section 9's order, into `root`, and goes to the entry
 * the address names: it wasn't there yet when the browser looked for it. Each entry is written
 * after the last is drawn: the twenty at once held up the page for a moment on a phone, and so did
 * drawing several in one frame.
 */
export async function showUnitGuide(root: HTMLElement): Promise<void> {
  const doc = root.ownerDocument;
  const contents = html(
    doc,
    "nav",
    { class: "contents", "aria-labelledby": "contents-heading" },
    html(doc, "h2", { id: "contents-heading" }, "Contents"),
    html(
      doc,
      "ol",
      {},
      ...TYPES.map((type) =>
        html(doc, "li", {}, html(doc, "a", { href: `#${unitSlug(type)}` }, UNIT_NAMES[type].name)),
      ),
    ),
  );
  root.setAttribute("aria-busy", "true");
  root.replaceChildren(contents);
  try {
    for (const type of TYPES) {
      await afterNextFrame();
      root.append(unitEntry(doc, type));
    }
  } finally {
    root.removeAttribute("aria-busy");
  }
  // Read now, not at the start: a Contents link clicked before its entry was there names it. Going
  // there any sooner would scroll before what follows the entry exists, and that would then move.
  const named = typeOfSlug(doc.location.hash.slice(1));
  const heading = named && doc.getElementById(unitSlug(named));
  if (heading) goToHeading(heading);
}

/**
 * Makes every link marked with a unit, `a[data-unit]`, show that unit's entry in a dialog on a
 * plain click. `open` shows a unit's entry there.
 */
export function wireUnitGuide(
  doc: Document,
  options: { note?: string; fallback?: () => HTMLElement | null; app?: boolean } = {},
): { open(type: UnitType): void } {
  let parts: ReturnType<typeof pageDialog> | null = null;

  function open(type: UnitType): void {
    parts ??= pageDialog(doc, { id: "unit-guide", title: "", href: PAGE, ...options });
    const entry = unitEntry(doc, type, { heading: false });
    entry.setAttribute("aria-labelledby", parts.heading.id);
    adoptLinks(entry, parts.app, "[data-unit]");
    parts.body.replaceChildren(entry);
    parts.body.scrollTop = 0;
    parts.show(UNIT_NAMES[type].name, unitHref(type));
  }

  doc.body.addEventListener("click", (event) => {
    const link = (event.target as Element | null)?.closest?.<HTMLElement>("a[data-unit]");
    if (!link || !plainClick(event)) return;
    event.preventDefault();
    // Safari doesn't focus a link that is clicked, and the focus comes back to it on close.
    if (!parts?.dialog.contains(link)) link.focus();
    open(link.dataset["unit"] as UnitType);
  });
  return { open };
}
