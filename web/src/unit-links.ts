// The unit guide's addresses, and its dialog over a game or a team. The entries are
// unit-guide.ts's, which the dialog loads the first time it opens, so that the board and the team
// builder don't download the guide before a player asks for it.
import type { UnitType } from "@spirecrown/engine";
import { html } from "./dom";
import { UNIT_NAMES } from "./names";
import { adoptLinks, pageDialog, plainClick } from "./page-dialog";

const GUIDE_FAILED = "The unit guide couldn't load. Check your connection, then try again.";

/** The unit guide's own page. */
export const UNITS_PAGE = "/units";

/** Section 9's order, which is the roster's. */
export const UNIT_TYPES = Object.keys(UNIT_NAMES) as UnitType[];

/** "storm-spire": the unit's Spirecrown name, as its entry's anchor. */
export function unitSlug(type: UnitType): string {
  return UNIT_NAMES[type].name.toLowerCase().replace(/ /g, "-");
}

/** The unit type whose entry has this anchor, if any. */
export function typeOfSlug(slug: string): UnitType | undefined {
  return UNIT_TYPES.find((type) => unitSlug(type) === slug);
}

/** "/units#vanguard": the address of the unit's entry. */
export function unitHref(type: UnitType): string {
  return `${UNITS_PAGE}#${unitSlug(type)}`;
}

/**
 * Makes every link marked with a unit, `a[data-unit]`, show that unit's entry in a dialog on a
 * plain click. `open` shows a unit's entry there, once the guide has loaded. If the guide can't
 * load, the error is reported and the dialog says so, keeping its link to the unit's page.
 */
export function wireUnitGuide(
  doc: Document,
  options: { note?: string; fallback?: () => HTMLElement | null; app?: boolean } = {},
): { open(type: UnitType): Promise<void> } {
  let parts: ReturnType<typeof pageDialog> | null = null;

  /** The unit's entry, named by the dialog's heading, or words saying the guide couldn't load. */
  async function entryOf(type: UnitType, heading: string): Promise<HTMLElement> {
    try {
      const { unitEntry } = await import("./unit-guide");
      const entry = unitEntry(doc, type, { heading: false });
      entry.setAttribute("aria-labelledby", heading);
      return entry;
    } catch (error) {
      reportError(error);
      return html(doc, "p", {}, GUIDE_FAILED);
    }
  }

  async function open(type: UnitType): Promise<void> {
    parts ??= pageDialog(doc, { id: "unit-guide", title: "", href: UNITS_PAGE, ...options });
    const entry = await entryOf(type, parts.heading.id);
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
    void open(link.dataset["unit"] as UnitType);
  });
  return { open };
}
