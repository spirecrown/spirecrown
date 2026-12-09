import { effects, UNITS } from "@spirecrown/engine";
import type { Direction, GameState, Side } from "@spirecrown/engine";
import { tokenBody } from "./board-view";
import { html, svg } from "./dom";
import type { Match, MatchView, Mode } from "./match";
import { DIRECTION_NAMES, SIDE_NAMES, SPECIAL_NAMES, statusMarks, unitName } from "./names";
import { describeForecast } from "./log";
import { tileName } from "./notation";

/** Rule 8.7: the surrender button is held for one full second. */
const HOLD_MS = 1000;

type Act = (command: (match: Match) => void) => void;

/** "North to move", or "South (computer) is thinking" on the computer's turn. */
export function turnText(match: Match): string {
  const side = SIDE_NAMES[match.state.toMove];
  return match.locked ? `${side} (computer) is thinking` : `${side} to move`;
}

/** The Move and Attack buttons and their keys: Attack commits an aimed attack, or aims. */
export function choose(match: Match, mode: Mode): void {
  if (mode === "attack" && match.view().aimed) match.attack();
  else match.setMode(mode);
}

function clockText(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function swatch(doc: Document, side: Side): SVGSVGElement {
  return svg(
    doc,
    "svg",
    { class: `swatch side-${side}`, viewBox: "-16 -34 32 34", "aria-hidden": "true" },
    tokenBody(doc, side),
  );
}

/** A button that acts only once held for HOLD_MS, by pointer or by Enter or Space. */
function holdButton(doc: Document, text: string, onHeld: () => void): HTMLButtonElement {
  const button = html(doc, "button", { type: "button", class: "hold" }, text);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
    button.classList.remove("is-holding");
  };
  const start = () => {
    if (timer === undefined && !button.disabled) {
      button.classList.add("is-holding");
      timer = setTimeout(() => {
        stop();
        onHeld();
      }, HOLD_MS);
    }
  };
  button.addEventListener("pointerdown", start);
  for (const name of ["pointerup", "pointerleave", "pointercancel", "blur"]) {
    button.addEventListener(name, stop);
  }
  button.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!event.repeat) start();
    }
  });
  button.addEventListener("keyup", stop);
  return button;
}

/** The side to move, the timer, the selected unit, the actions, and the result dialog. */
export function createPanel(doc: Document, act: Act, playAgain: () => void) {
  const button = (
    text: string,
    command: (match: Match) => void,
    attributes: Record<string, string> = {},
  ) => {
    const made = html(doc, "button", { type: "button", ...attributes }, text);
    made.addEventListener("click", () => act(command));
    return made;
  };

  const turn = html(doc, "p", { class: "turn" });
  const time = html(doc, "time", {}, "5:00");
  const clock = html(doc, "p", { class: "clock" }, "Time left ", time);
  const move = button("Move", (match) => choose(match, "move"), { "aria-keyshortcuts": "M" });
  const attack = button("Attack", (match) => choose(match, "attack"), {
    "aria-keyshortcuts": "A",
  });
  const special = button("Special", (match) => match.special());
  const faces = (["W", "N", "S", "E"] as const).map((way: Direction) =>
    button(way, (match) => match.face(way), {
      class: `face face-${way}`,
      "aria-label": `Face ${DIRECTION_NAMES[way]}`,
    }),
  );
  const pass = button("End turn", (match) => match.endTurn());
  const surrender = holdButton(doc, "Hold to surrender", () => act((match) => match.surrender()));
  const message = html(doc, "p", { class: "message", role: "status" });
  const details = html(doc, "section", { class: "details", "aria-label": "Selected unit" });

  const element = html(
    doc,
    "div",
    { class: "panel-body" },
    turn,
    clock,
    html(doc, "div", { class: "actions" }, move, attack, special),
    html(
      doc,
      "fieldset",
      { class: "facing" },
      html(doc, "legend", {}, "Face and end the turn"),
      html(doc, "div", { class: "rose" }, ...faces),
    ),
    html(doc, "div", { class: "actions" }, pass, surrender),
    message,
    details,
  );

  const heading = html(doc, "h2", { id: "result-heading" });
  const ending = html(doc, "p");
  const again = html(doc, "button", { type: "button", class: "primary" }, "Play again");
  again.addEventListener("click", playAgain);
  const dialog = html(
    doc,
    "dialog",
    { class: "result", "aria-labelledby": "result-heading" },
    heading,
    ending,
    again,
  );
  // The game is over, so Escape leaves the result up rather than an unplayable board.
  dialog.addEventListener("cancel", (event) => event.preventDefault());

  function showClock(match: Match): void {
    time.textContent = clockText(match.timeLeft());
  }

  function showDetails(state: GameState, view: MatchView): void {
    const unit = state.units.find((each) => each.id === view.selected);
    if (!unit) {
      details.replaceChildren(html(doc, "p", { class: "hint" }, "Choose a unit to see it."));
      return;
    }
    const stats = UNITS[unit.type];
    const row = (term: string, value: string) => [
      html(doc, "dt", {}, term),
      html(doc, "dd", {}, value),
    ];
    const status = statusMarks(effects(state, unit.id)).map(({ words }) => words);
    const facts = [
      ...row("Tile", tileName(unit)),
      ...(stats.hp > 0 ? row("Hit points", `${unit.hp} of ${stats.hp}`) : []),
      ...row("Power", String(stats.power)),
      ...row("Armor", String(stats.armor)),
      ...row("Block", `${stats.blocking}%`),
      ...row("Movement", String(stats.movement)),
      ...row("Recovery", String(stats.recovery)),
      ...(unit.facing ? row("Facing", DIRECTION_NAMES[unit.facing]) : []),
      ...row("Waiting", unit.wait > 0 ? String(unit.wait) : "ready"),
      ...(status.length > 0 ? row("Effects", status.join(", ")) : []),
    ];
    const reach = view.previews.flatMap((preview) => {
      const target = state.units.find((each) => each.id === preview.unit);
      return target
        ? [
            html(
              doc,
              "li",
              {},
              `${unitName(target)} at ${tileName(target)}: ${describeForecast(unit, preview)}`,
            ),
          ]
        : [];
    });
    details.replaceChildren(
      html(doc, "h2", {}, swatch(doc, unit.side), unitName(unit)),
      html(doc, "dl", {}, ...facts),
      ...(view.aimed
        ? [
            html(doc, "h3", {}, `Aimed at ${tileName(view.aimed)}`),
            reach.length > 0
              ? html(doc, "ul", { class: "previews" }, ...reach)
              : html(doc, "p", {}, "No unit in reach."),
          ]
        : []),
    );
  }

  function update(match: Match): void {
    const view = match.view();
    const { state } = match;
    const over = state.result !== null;
    turn.replaceChildren(swatch(doc, state.toMove), turnText(match));
    showClock(match);
    clock.hidden = over;

    move.disabled = !view.canMove;
    move.setAttribute("aria-pressed", String(view.mode === "move"));
    attack.disabled = !view.canAttack;
    attack.setAttribute("aria-pressed", String(view.mode === "attack"));
    attack.textContent = view.aimed ? `Attack ${tileName(view.aimed)}` : "Attack";
    const type = state.units.find((unit) => unit.id === view.selected)?.type;
    const name = type && SPECIAL_NAMES[type];
    special.hidden = !name || !view.commandable;
    special.textContent = name ?? "Special";
    special.disabled = !view.canSpecial;
    for (const face of faces) face.disabled = !view.canFace;
    pass.disabled = over;
    // Disabling the button would drop the keyboard focus on it; a locked match ignores it anyway.
    pass.setAttribute("aria-disabled", String(match.locked));
    surrender.disabled = over;
    message.textContent = view.message ?? "";
    showDetails(state, view);

    if (state.result && !dialog.open) {
      heading.textContent =
        state.result.kind === "win" ? `${SIDE_NAMES[state.result.winner]} wins` : "A draw";
      ending.textContent = match.ending ?? "";
      dialog.showModal();
    } else if (!state.result && dialog.open) {
      dialog.close();
    }
  }

  return { element, dialog, update, clock: showClock };
}
