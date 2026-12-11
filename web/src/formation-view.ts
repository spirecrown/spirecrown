import { formationTiles } from "@spirecrown/engine";
import type { Tile, UnitType } from "@spirecrown/engine";
import { html } from "./dom";
import { faces } from "./figures";
import { createGrid, tokenImage, unitToken } from "./grid";
import { marking, UNIT_NAMES } from "./names";
import { tileName } from "./notation";
import type { Builder, Hand } from "./roster";
import type { Look } from "./settings";

/** Rule 1.5: the row nearest the other side. */
const FRONT_ROW = 4;

/** How far a pointer travels before a press becomes a drag, in CSS pixels. */
const DRAG_START = 8;

/** The events that end a drag: a release, or the browser taking the pointer back. */
const ENDS = ["pointerup", "pointercancel", "lostpointercapture"] as const;

/**
 * Every token faces south on North's round base, as North places the formation (rule 1.6), from
 * North's own side: the back row nearest, the front row at the top, so a figure shows its back.
 */
function fieldToken(doc: Document, type: UnitType, look: Look): SVGGElement {
  return unitToken(doc, type, "north", faces(type) ? "S" : null, "north", look);
}

function sameHand(a: Hand | null, b: Hand): boolean {
  if (a?.from === "roster" && b.from === "roster") return a.type === b.type;
  if (a?.from === "field" && b.from === "field") return tileName(a.tile) === tileName(b.tile);
  return false;
}

/**
 * The formation as North places it, from North's own side: the back row nearest, the front row at
 * the top. The 49 tiles of rows 0 to 4 as the board's own grid, the "On the field" list, and
 * pointer dragging, which ends in the same Builder calls as choosing does. `onChange` runs after
 * every call the view makes on the builder.
 */
export function createFormationView(
  doc: Document,
  builder: Builder,
  onChange: () => void,
  look: () => Look = () => "figures",
) {
  const act = (call: () => void) => {
    call();
    onChange();
  };
  const grid = createGrid(doc, {
    tiles: formationTiles(),
    label: "Formation, as North",
    className: "board field",
    // As tight as the tiles allow, so a tile is 24 pixels tall on a phone 390 pixels wide.
    viewBox: "-292 48 456 266",
    // In the empty upper-right corner, clear of the front row's tokens, which rise toward it.
    compass: { left: 118, top: 150 },
    seat: "north",
    start: "f3",
    onActivate: (tile) => act(() => builder.activate(tile)),
  });
  const { element, cells } = grid;

  element.addEventListener("keydown", (event) => {
    const cell = grid.cellOf(event.target);
    if (cell && (event.key === "Delete" || event.key === "Backspace")) {
      event.preventDefault();
      act(() => builder.remove(cell.tile));
    }
  });

  const items = html(doc, "ul", { class: "on-field", "aria-describedby": "on-field-keys" });
  const heading = html(doc, "h2", { id: "on-field-heading", tabindex: -1 }, "On the field");
  const list = html(
    doc,
    "section",
    { class: "on-field-wrap", "aria-labelledby": "on-field-heading" },
    heading,
    html(
      doc,
      "p",
      { id: "on-field-keys", class: "hint" },
      "The list is one Tab stop: the Up and Down arrows move between units.",
    ),
    items,
  );

  // The list is one tab stop, its Remove buttons a roving focus, so ten units cost one Tab.
  const buttons = () => [...items.querySelectorAll("button")];
  /** The button holding the list's tab stop: by its unit's tile, else by its place in the list. */
  let stop: { tile: string | undefined; index: number } = { tile: undefined, index: 0 };
  const rove = (to: HTMLButtonElement) => {
    const left = buttons();
    stop = { tile: to.dataset["at"], index: left.indexOf(to) };
    for (const button of left) button.tabIndex = button === to ? 0 : -1;
  };
  items.addEventListener("focusin", (event) => {
    const button = (event.target as Element).closest("button");
    if (button) rove(button);
  });
  items.addEventListener("keydown", (event) => {
    const left = buttons();
    const at = left.indexOf(event.target as HTMLButtonElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: left.length - 1 }[event.key];
    const next =
      at >= 0 && to !== undefined ? left[Math.max(0, Math.min(to, left.length - 1))] : null;
    if (!next) return;
    event.preventDefault();
    rove(next);
    next.focus();
  });

  /** Takes `from` in hand, unless it is held already, so that a drag starts as a choice would. */
  function take(from: Hand): void {
    if (sameHand(builder.view().hand, from)) return;
    builder.cancel();
    if (from.from === "roster") builder.choose(from.type);
    else builder.activate(from.tile);
  }

  /**
   * Follows a press from the roster or the field. Once it moves, the unit is in hand; let go on a
   * tile, it is placed there; let go off the field, a field unit is removed and a roster unit put
   * back. A press that never moves is left to the click it becomes, and a drag the browser cancels
   * puts the unit back.
   */
  function drag(start: PointerEvent, from: Hand, type: UnitType): void {
    // Touch scrolls the roster, so a roster unit is placed there by tapping it, then a tile.
    if (!start.isPrimary || start.button !== 0) return;
    if (start.pointerType === "touch" && from.from === "roster") return;
    const holder = start.currentTarget as Element | null;
    let ghost: SVGSVGElement | null = null;
    let over: SVGGElement | null = null;
    const target = (event: PointerEvent) =>
      grid.cellOf(doc.elementFromPoint(event.clientX, event.clientY));
    const ours = (event: PointerEvent) => event.pointerId === start.pointerId;

    const move = (event: PointerEvent) => {
      if (!ours(event)) return;
      const far = Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY);
      if (!ghost && far < DRAG_START) return;
      if (!ghost) {
        act(() => take(from));
        ghost = tokenImage(doc, "drag-ghost", fieldToken(doc, type, look()));
        doc.body.append(ghost);
        // Once it is a drag, the element listening holds the pointer, so its release arrives even
        // outside the window; it stays in place while the field redraws. A plain press isn't held,
        // so its click still reaches the button it was on.
        try {
          holder?.setPointerCapture(start.pointerId);
        } catch {
          // A pointer the browser no longer knows, as from a press made up by a script.
        }
      }
      ghost.style.transform = `translate(${event.clientX}px, ${event.clientY}px)`;
      over?.classList.remove("is-drop");
      over = target(event)?.element ?? null;
      over?.classList.add("is-drop");
    };
    const end = (event: PointerEvent) => {
      if (!ours(event)) return;
      for (const name of ENDS) doc.removeEventListener(name, end);
      doc.removeEventListener("pointermove", move);
      over?.classList.remove("is-drop");
      if (!ghost) return;
      ghost.remove();
      if (event.type !== "pointerup") {
        act(() => builder.cancel());
        return;
      }
      // The click that ends a drag is not a choice of its own.
      const swallow = (click: Event) => click.stopPropagation();
      doc.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => doc.removeEventListener("click", swallow, { capture: true }));
      const cell = target(event);
      if (cell) act(() => builder.activate(cell.tile));
      else if (from.from === "field") act(() => builder.remove(from.tile));
      else act(() => builder.cancel());
    };
    doc.addEventListener("pointermove", move);
    for (const name of ENDS) doc.addEventListener(name, end);
  }

  element.addEventListener("pointerdown", (event) => {
    const cell = grid.cellOf(event.target);
    const unit =
      cell &&
      builder.view().formation.find(({ x, y }) => tileName({ x, y }) === tileName(cell.tile));
    if (cell && unit) drag(event, { from: "field", tile: cell.tile }, unit.type);
  });

  function update(): void {
    const { formation, hand } = builder.view();
    const units = new Map(formation.map((unit) => [tileName(unit), unit]));
    const held = hand?.from === "field" ? tileName(hand.tile) : null;
    const shown = look();
    for (const [name, cell] of cells) {
      const unit = units.get(name);
      const token = unit ? `${unit.type} ${shown}` : null;
      // A token that hasn't changed stays, so a drag never loses the one under the pointer.
      if (cell.piece.getAttribute("data-token") !== token) {
        cell.piece.replaceChildren(...(unit ? [fieldToken(doc, unit.type, shown)] : []));
        if (token) cell.piece.setAttribute("data-token", token);
        else cell.piece.removeAttribute("data-token");
      }
      cell.element.classList.toggle("has-unit", !!unit);
      cell.element.classList.toggle("is-selected", name === held);
      if (name === held) cell.element.setAttribute("aria-selected", "true");
      else cell.element.removeAttribute("aria-selected");
      const marked = unit ? marking(unit.type, shown) : "";
      const notes = [
        ...(unit ? [UNIT_NAMES[unit.type].name] : []),
        ...(marked ? [marked] : []),
        ...(cell.tile.y === FRONT_ROW ? ["front row"] : []),
        ...(name === held ? ["in hand"] : []),
      ];
      cell.element.setAttribute(
        "aria-label",
        notes.length > 0 ? `${name}: ${notes.join(", ")}` : name,
      );
    }

    // The list is drawn again, so the tab stop, and the focus if it had it, go to the same unit's
    // button, or to the one now in its place.
    const focused = buttons().some((button) => button === doc.activeElement);
    const sorted = [...formation].sort((a, b) => a.y - b.y || a.x - b.x);
    items.replaceChildren(
      ...(sorted.length === 0
        ? [html(doc, "li", { class: "hint" }, "No units yet. Choose one from the roster.")]
        : sorted.map((unit) => {
            const where = `${UNIT_NAMES[unit.type].name} at ${tileName(unit)}`;
            const remove = html(
              doc,
              "button",
              { type: "button", "aria-label": `Remove ${where}`, "data-at": tileName(unit) },
              "Remove",
            );
            const tile: Tile = { x: unit.x, y: unit.y };
            remove.addEventListener("click", () => act(() => builder.remove(tile)));
            return html(doc, "li", {}, html(doc, "span", {}, where), remove);
          })),
    );
    const left = buttons();
    const next =
      left.find((button) => button.dataset["at"] === stop.tile) ??
      left[Math.min(stop.index, left.length - 1)];
    for (const button of left) button.tabIndex = button === next ? 0 : -1;
    if (focused) (next ?? heading).focus();
  }

  return { element, list, update, focus: grid.focus, drag };
}
