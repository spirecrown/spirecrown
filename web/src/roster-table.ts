import { placesFor, UNITS } from "@spirecrown/engine";
import type { UnitType } from "@spirecrown/engine";
import { html, svg } from "./dom";
import { unitSwatch } from "./grid";
import { STATS, UNIT_NAMES } from "./names";
import type { Builder } from "./roster";
import type { Look } from "./settings";
import { CODE_TYPES } from "./team-code";
import { unitHref } from "./unit-guide";

/** A closed lock, beside the words that say why a unit can't be added. */
function lock(doc: Document): SVGSVGElement {
  return svg(
    doc,
    "svg",
    { class: "lock", viewBox: "0 0 12 14", "aria-hidden": "true" },
    svg(doc, "path", { d: "M3 6.5V4a3 3 0 0 1 6 0v2.5" }),
    svg(doc, "rect", { x: 1.5, y: 6, width: 9, height: 7.5, rx: 1 }),
  );
}

/**
 * The roster: one row per unit type with its token, numbers, and how many are placed against its
 * limit. The name is a toggle button that takes the unit in hand; a unit that can't be added says
 * why in words. The tokens are drawn in the look `look` gives.
 */
export function createRosterTable(
  doc: Document,
  builder: Builder,
  onChange: () => void,
  look: () => Look = () => "figures",
) {
  /** The unit last chosen here, whose button takes the focus back from the field. */
  let chosen: UnitType | undefined;
  /** The look the swatches are drawn in. */
  let drawn = look();
  const rows = CODE_TYPES.map((type) => {
    const placedId = `roster-${type}-placed`;
    const button = html(
      doc,
      "button",
      {
        type: "button",
        class: "pick",
        "data-type": type,
        "aria-pressed": "false",
        "aria-describedby": placedId,
      },
      unitSwatch(doc, type, drawn),
      UNIT_NAMES[type].name,
    );
    button.addEventListener("click", () => {
      chosen = type;
      builder.choose(type);
      onChange();
    });
    const placed = html(doc, "td", { id: placedId, class: "placed" });
    const row = html(
      doc,
      "tr",
      {},
      html(doc, "th", { scope: "row" }, button),
      ...STATS.map(({ text }) => html(doc, "td", {}, text(UNITS[type]))),
      placed,
      html(
        doc,
        "td",
        {},
        html(
          doc,
          "a",
          { href: unitHref(type), "data-unit": type },
          "About",
          html(doc, "span", { class: "visually-hidden" }, ` the ${UNIT_NAMES[type].name}`),
        ),
      ),
    );
    return { type, row, button, placed };
  });

  const table = html(
    doc,
    "table",
    { class: "roster" },
    html(
      doc,
      "thead",
      {},
      html(
        doc,
        "tr",
        {},
        html(doc, "th", { scope: "col" }, "Unit"),
        ...STATS.map(({ name }) => html(doc, "th", { scope: "col" }, name)),
        html(doc, "th", { scope: "col" }, "Placed"),
        html(doc, "th", { scope: "col" }, "Guide"),
      ),
    ),
    html(doc, "tbody", {}, ...rows.map(({ row }) => row)),
  );
  // One landmark, the scrolling region, takes the heading's name; the section around it is plain.
  const element = html(
    doc,
    "section",
    { class: "roster-section" },
    html(doc, "h2", { id: "roster-heading" }, "Roster"),
    html(
      doc,
      "p",
      { class: "hint" },
      "Choose a unit, then a tile. It stays in hand for the next tile until you press Escape or choose it again. You can also drag a unit onto the field.",
    ),
    // A wide table scrolls sideways on a narrow screen, by keyboard too (WCAG 1.4.10).
    html(
      doc,
      "div",
      { class: "roster-scroll", role: "region", "aria-labelledby": "roster-heading", tabindex: 0 },
      table,
    ),
  );

  function update(): void {
    const { roster, hand } = builder.view();
    const shown = look();
    if (shown !== drawn) {
      drawn = shown;
      for (const { type, button } of rows) {
        button.querySelector(".swatch")?.replaceWith(unitSwatch(doc, type, shown));
      }
    }
    for (const { type, row, button, placed } of rows) {
      const line = roster.find((each) => each.type === type);
      if (line) {
        button.setAttribute("aria-pressed", String(hand?.from === "roster" && hand.type === type));
        row.classList.toggle("is-blocked", line.blocked !== null);
        const count = line.limit === null ? String(line.placed) : `${line.placed} of ${line.limit}`;
        const needs = placesFor(type);
        placed.replaceChildren(
          needs > 1 ? `${count} (takes ${needs} places)` : count,
          ...(line.blocked
            ? [
                html(doc, "span", { class: "visually-hidden" }, ", "),
                html(doc, "span", { class: "blocked" }, lock(doc), line.blocked),
              ]
            : []),
        );
      }
    }
  }

  /** Puts the focus on the unit last chosen, or the first. */
  function focus(): void {
    (rows.find((row) => row.type === chosen) ?? rows[0])?.button.focus();
  }

  return { element, update, focus };
}
