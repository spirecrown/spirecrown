import { effects, otherSide, SIDES, unitIn, UNITS } from "@spirecrown/engine";
import type { Direction, Forecast, GameState, Side, UnitState } from "@spirecrown/engine";
import { GUEST_GAME_DAYS } from "@spirecrown/protocol";
import { changeSentences } from "@spirecrown/protocol/ratings";
import { tournamentPath } from "@spirecrown/protocol/tournament-words";
import { timeLeftText } from "@spirecrown/protocol/words";
import { tokenBody, turned, unitSwatch } from "./grid";
import {
  anyDialogOpen,
  html,
  keepFocus,
  noLongPressMenu,
  pressable,
  setLine,
  setText,
  svg,
  term,
} from "./dom";
import type { Match, MatchView, Mode } from "./match";
import {
  DIRECTION_NAMES,
  resultHeading,
  SIDE_NAMES,
  SPECIAL_NAMES,
  STATS,
  statusMarks,
  UNIT_NAMES,
  unitName,
} from "./names";
import { describeForecast, explainedIn, explainForecast, named } from "./log";
import { tileName } from "./notation";
import { teamLink } from "./team-code";
import type { SavedTeam } from "./team-store";
import type { OnlineGame } from "./online";
import type { Look } from "./settings";
import { gamePath, inApp, siteAddress } from "./site";
import { unitHref } from "./unit-links";
import { pointAt, READ_MORE, rulesLink } from "./how-to-play";
import { createSummary } from "./summary-view";
import { afterGameText, openNow } from "./tournament-lines";
import type { TournamentClient } from "./tournament-client";

/** Rule 8.7: the surrender button is held for one full second. */
const HOLD_MS = 1000;

/** The dice check at the end of an online game: null while the seed is on its way. */
export function diceText(checked: boolean | null): string {
  if (checked === null) return "Checking the dice…";
  return checked
    ? "Dice checked: every roll came from the seed the server fixed before the game."
    : "Dice check failed: the rolls don't match the seed the server fixed before the game, so they can't be trusted.";
}

/** Why a rated game changed no rating. */
const UNRATED = {
  unmoved: "Not rated: the game ended before both players had moved.",
  deleted: "Not rated: a player's account was deleted during the game.",
};

/**
 * What a rated game did to the ratings, once the archive holds it: for a player, "Your rating:
 * 1500? to 1742?, up 242. mira: 1540? to 1300?, down 240.", and for a spectator each player by
 * name, leaving out an account deleted since; or why no rating changed. Empty before the outcome
 * comes.
 */
function ratingLine(online: OnlineGame): string {
  const outcome = online.ratingOutcome;
  if (!outcome) return "";
  if (outcome.kind === "unrated") return UNRATED[outcome.why];
  const { side, names } = online;
  const who = (each: Side) => (each === side ? "Your rating" : (names[each] ?? "a guest"));
  return changeSentences(outcome.changes, side ? [side, otherSide(side)] : SIDES, who).join(" ");
}

type Act = (command: (match: Match) => void) => void;

/** The screen's corners from South's seat, top left, top right, bottom left, bottom right. */
const ROSE_CORNERS: Direction[] = ["W", "N", "S", "E"];

/**
 * "North to move", or on the other side's turn "South (computer) is thinking" or "South to move
 * (your opponent)". A spectator has no opponent: "South to move".
 */
export function turnText(match: Match): string {
  const { toMove } = match.state;
  const side = SIDE_NAMES[toMove];
  if (match.plays(toMove) || match.watching) return `${side} to move`;
  return match.online ? `${side} to move (your opponent)` : `${side} (computer) is thinking`;
}

/** What the live region adds when the board turns at one screen. */
export function seatText(seat: Side): string {
  return `The board turns so ${SIDE_NAMES[seat]}'s side is nearest you.`;
}

/**
 * The Move and Attack buttons and their keys: each commits what is aimed in its own mode, or
 * switches to it.
 */
export function choose(match: Match, mode: Mode): void {
  const view = match.view();
  if (view.mode === mode && view.aimed) match.commit();
  else match.setMode(mode);
}

/**
 * The panel's keys, on the whole page: M presses Move, A presses Attack, Escape clears, and F
 * flips a spectator's board. They stand aside while a dialog is open.
 */
export function wireKeys(doc: Document, act: Act): void {
  doc.addEventListener("keydown", (event) => {
    // A held key repeats, and a repeated A would commit the attack its first press aimed. A key
    // a control took, as the phrases' list takes Escape to close, is not the board's.
    const held = event.repeat || event.altKey || event.ctrlKey || event.metaKey;
    if (held || event.defaultPrevented || anyDialogOpen(doc)) return;
    const key = event.key.toLowerCase();
    if (key === "escape") act((current) => current.cancel());
    else if (key === "m") act((current) => choose(current, "move"));
    else if (key === "a") act((current) => choose(current, "attack"));
    else if (key === "f") act((current) => current.flip());
  });
}

/** The status line's prompt while a move waits to be confirmed. */
function confirmText(tile: string): string {
  return `Move to ${tile}? Choose ${tile} again, or press Move.`;
}

/** The turn's time left: "59:59" under an hour, and in words from an hour, "1 day 3 hours". */
function clockText(seconds: number): string {
  if (seconds >= 60 * 60) return timeLeftText(seconds * 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** The side's mark, its token's shape and color, for a line that names the side. */
export function swatch(doc: Document, side: Side): SVGSVGElement {
  return svg(
    doc,
    "svg",
    { class: `swatch side-${side}`, viewBox: "-16 -34 32 34", "aria-hidden": "true" },
    tokenBody(doc, side),
  );
}

/**
 * A button that acts once held for HOLD_MS, by pointer or by Enter or Space. A click that ends no
 * hold, such as a quick tap or a screen reader's, calls `onClick` instead, which asks first.
 */
function holdButton(
  doc: Document,
  text: string,
  onHeld: () => void,
  onClick: () => void,
): HTMLButtonElement {
  const button = html(doc, "button", { type: "button", class: "hold" }, text);
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The hold just acted, so the click that ends it is not a click of its own. */
  let held = false;
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
    button.classList.remove("is-holding");
  };
  const start = () => {
    held = false;
    if (timer === undefined && !button.disabled) {
      button.classList.add("is-holding");
      timer = setTimeout(() => {
        stop();
        held = true;
        onHeld();
      }, HOLD_MS);
    }
  };
  noLongPressMenu(button);
  button.addEventListener("pointerdown", start);
  for (const name of ["pointerup", "pointerleave", "pointercancel", "blur"]) {
    button.addEventListener(name, stop);
  }
  const holdKey = (event: KeyboardEvent) => event.key === "Enter" || event.key === " ";
  button.addEventListener("keydown", (event) => {
    if (holdKey(event)) {
      event.preventDefault();
      if (!event.repeat) start();
    }
  });
  button.addEventListener("keyup", (event) => {
    // A key's hold never ends in a click, so there is none to skip.
    if (holdKey(event)) {
      event.preventDefault();
      held = false;
    }
    stop();
  });
  button.addEventListener("click", () => {
    if (held) held = false;
    else if (!button.disabled) onClick();
  });
  return button;
}

/**
 * What the result dialog says of rematches: who has asked, whether the opponent is there to, and
 * whether this page's ask is waiting for the connection.
 */
function rematchText(online: OnlineGame): string {
  const { side, rematches, status } = online;
  const opponent = side && SIDE_NAMES[side === "north" ? "south" : "north"];
  if (!opponent) return "";
  if (rematches.you && status.connection !== "open") {
    return "Not connected. Your rematch will be asked for once the connection is back.";
  }
  if (!status.opponentConnected) {
    return `${opponent} lost connection, so a rematch waits until they are back.`;
  }
  if (rematches.you) return `Waiting for ${opponent} to accept.`;
  return rematches.opponent ? `${opponent} wants a rematch.` : "";
}

/** What a spectator's result dialog says of rematches: "North wants a rematch.", or nothing. */
export function watcherRematchText(online: OnlineGame): string {
  return online.asking.map((side) => `${SIDE_NAMES[side]} wants a rematch.`).join(" ");
}

/** Whether Rematch can be pressed: not once asked, and not while the opponent is away. */
function canRematch(online: OnlineGame): boolean {
  return !online.rematches.you && online.status.opponentConnected;
}

/**
 * A link from the result dialog. On the site it opens a new tab, and says so, so that an online
 * game's room stays open. The apps have one window, so there it opens in place, and a link to
 * the site opens in the browser.
 */
function aside(link: HTMLAnchorElement, app = inApp()): HTMLAnchorElement {
  if (!app) {
    link.target = "_blank";
    link.append(" (opens in a new tab)");
  }
  return link;
}

/**
 * The side to move, the timer, the selected unit, the actions, and the result dialog. After an
 * online game the dialog offers `rematch`, unless it was a daily game, and checks the dice, and
 * after an arena game it offers `newOpponent` too; after a watched game it offers `watchOthers` in
 * their place. After a tournament's game it offers neither, but the player's place in the
 * tournament, Pause, and the way back to it. `playAgain` opens a new game, and `openRules` opens
 * How to play at a part. A spectator's panel shows no actions.
 */
export function createPanel(
  doc: Document,
  act: Act,
  playAgain: () => void,
  rematch: () => void = () => undefined,
  newOpponent: () => void = () => undefined,
  watchOthers: () => void = () => undefined,
  openRules: (part: string) => void = () => undefined,
) {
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
  // The name starts with the letter shown, so that a player who says what they see reaches it
  // (WCAG 2.5.3).
  const faces = Object.fromEntries(
    ROSE_CORNERS.map((way) => [
      way,
      button(way, (match) => match.face(way), {
        class: `face face-${way}`,
        "aria-label": `${way}: face ${DIRECTION_NAMES[way]}`,
      }),
    ]),
  ) as Record<Direction, HTMLButtonElement>;
  const rose = html(doc, "div", { class: "rose" }, ...ROSE_CORNERS.map((way) => faces[way]));
  /** The seat the buttons are ordered for, so that they move only when it changes. */
  let ordered: Side = "south";
  const pass = button("End turn", (match) => match.endTurn());
  const surrenderNow = () => act((match) => match.surrender());
  const surrender = holdButton(doc, "Hold to surrender", surrenderNow, () => confirming(true));
  // A click on Hold to surrender asks first, so that it surrenders by choice, not by a slip.
  const confirmed = html(doc, "button", { type: "button" }, "Surrender");
  const keep = html(doc, "button", { type: "button", class: "primary" }, "Keep playing");
  const confirm = html(
    doc,
    "span",
    { class: "confirm", role: "group", "aria-labelledby": "confirm-surrender", hidden: "" },
    html(doc, "span", { id: "confirm-surrender" }, "Surrender the game?"),
    confirmed,
    keep,
  );
  function confirming(open: boolean): void {
    surrender.hidden = open;
    confirm.hidden = !open;
    if (open) keep.focus();
  }
  confirmed.addEventListener("click", () => {
    confirming(false);
    surrenderNow();
  });
  keep.addEventListener("click", () => {
    confirming(false);
    surrender.focus();
  });
  const message = html(doc, "p", { class: "message", role: "status" });
  const card = html(doc, "div");
  // Made once and never removed, so that its open state and the focus survive every redraw.
  const working = html(doc, "div");
  const rules = rulesLink(doc, openRules);
  const why = html(
    doc,
    "details",
    { class: "why", hidden: "" },
    html(doc, "summary", {}, "Why?"),
    working,
    html(doc, "p", {}, READ_MORE, rules),
  );
  const details = html(
    doc,
    "section",
    { class: "details", "aria-label": "Selected unit" },
    card,
    why,
  );
  // Made once and kept, since the details are made again on every update and the focus comes
  // back to this link when the unit guide's dialog closes.
  const aboutLink = html(doc, "a", {});
  const about = html(doc, "p", { class: "about-unit", hidden: "" }, aboutLink);

  // Hidden from a spectator, not disabled, so that no one tabs through controls that never work.
  const controls = [
    html(doc, "div", { class: "actions" }, move, attack, special),
    html(
      doc,
      "fieldset",
      { class: "facing" },
      html(doc, "legend", {}, "Face and end the turn"),
      rose,
    ),
    html(doc, "div", { class: "actions" }, pass, surrender, confirm),
  ];
  const element = html(
    doc,
    "div",
    { class: "panel-body" },
    turn,
    clock,
    ...controls,
    message,
    details,
    about,
  );

  const heading = html(doc, "h2", { id: "result-heading" });
  const ending = html(doc, "p", { id: "result-ending" });
  const dice = html(doc, "p", { class: "dice", role: "status" });
  const archiveLink = aside(html(doc, "a", {}, "This game's page"));
  const archiveKept = doc.createTextNode("");
  const archiveWords = [
    archiveLink,
    doc.createTextNode(", to watch it again or share it. "),
    archiveKept,
  ];
  // A status region shown with the dice line and filled once the game is written, so that the
  // link is read out as it comes (WCAG 4.1.3).
  const archive = html(doc, "p", { class: "result-archive", role: "status" });
  // Filled with what a rated game did to the ratings, as the archive's write tells it.
  const rating = html(doc, "p", { class: "result-rating", role: "status" });
  const asked = html(doc, "p", { class: "rematch-line", role: "status" });
  // Built once and only reworded, so that a redraw doesn't drop the focus on the link.
  const fieldedWords = html(doc, "span");
  const fieldedLink = html(doc, "a");
  const fieldedLine = html(doc, "p", { class: "result-team" }, fieldedWords, fieldedLink);
  const again = html(doc, "button", { type: "button" }, "Play again");
  again.addEventListener("click", playAgain);
  // Marked unavailable once asked, not disabled, so that the focus stays on it.
  const rematchButton = html(doc, "button", { type: "button", class: "primary" }, "Rematch");
  rematchButton.addEventListener("click", () => {
    if (pressable(rematchButton)) rematch();
  });
  const opponentButton = html(doc, "button", { type: "button" }, "New opponent");
  opponentButton.addEventListener("click", newOpponent);
  const othersButton = html(
    doc,
    "button",
    { type: "button", class: "primary" },
    "Watch other games",
  );
  othersButton.addEventListener("click", watchOthers);
  // A status region there before it is filled, so that it is read as it comes (WCAG 4.1.3).
  const standing = html(doc, "p", { class: "result-tournament", role: "status" });
  let tournament: TournamentClient | null = null;
  const pauseButton = html(doc, "button", { type: "button" }, "Pause");
  pauseButton.addEventListener("click", () => tournament?.pause());
  const back = html(doc, "a", {}, "Back to the tournament");
  const actions = [rematchButton, opponentButton, othersButton, pauseButton, back, again];
  // Filled by `kept` once the game is kept in My games, or couldn't be.
  const kept = html(doc, "p", { class: "result-kept", role: "status" });
  /** The game whose dialog this is, so that the next game's starts with no kept line. */
  let shown: Match | null = null;
  const summary = createSummary(doc);
  // The ending says how the game ended, which the dialog's name alone doesn't (WCAG 4.1.3).
  const dialog = html(
    doc,
    "dialog",
    { class: "result", "aria-labelledby": "result-heading", "aria-describedby": "result-ending" },
    heading,
    ending,
    fieldedLine,
    dice,
    archive,
    rating,
    asked,
    standing,
    // Filled by createPhrases after an online game.
    html(doc, "div", {
      class: "result-phrases",
      role: "group",
      "aria-label": "Phrases",
      hidden: "",
    }),
    html(doc, "p", { class: "result-said", role: "status" }),
    // Filled by createReport after an online game against a signed-in opponent.
    html(doc, "p", { class: "result-report", hidden: "" }),
    html(doc, "p", { class: "result-actions" }, ...actions),
    kept,
    summary.element,
  );
  // The game is over, so Escape leaves the result up rather than an unplayable board.
  dialog.addEventListener("cancel", (event) => event.preventDefault());

  function showClock(match: Match): void {
    if (match.timed) time.textContent = clockText(match.timeLeft());
  }

  /**
   * The working of each unit in reach, under its own heading, and a link to the part of How to
   * play that explains the attack. With none, "Why?" is hidden, and a focus inside it first goes
   * to Attack, where the aim began, or to End turn when Attack is disabled, as it is once the
   * attack is made (WCAG 2.4.3).
   */
  function showWhy(attacker: UnitState | undefined, reach: [UnitState, Forecast][]): void {
    if (attacker && reach.length > 0) {
      working.replaceChildren(
        ...reach.flatMap(([target, preview]) => [
          html(doc, "h4", {}, named(target)),
          html(
            doc,
            "ol",
            { class: "working" },
            ...explainForecast(attacker, target, preview).map((line) => html(doc, "li", {}, line)),
          ),
        ]),
      );
      pointAt(rules, explainedIn(attacker.type));
      why.hidden = false;
      return;
    }
    if (why.contains(doc.activeElement)) (attack.disabled ? pass : attack).focus();
    why.hidden = true;
  }

  function showDetails(state: GameState, view: MatchView, look: Look): void {
    const unit = unitIn(state, view.selected);
    const aimed = view.mode === "attack" ? view.aimed : null;
    const reach = view.previews.flatMap((preview): [UnitState, Forecast][] => {
      const target = unitIn(state, preview.unit);
      return target ? [[target, preview]] : [];
    });
    showWhy(unit, aimed ? reach : []);
    if (!unit) {
      card.replaceChildren(html(doc, "p", { class: "hint" }, "Choose a unit to see it."));
      return;
    }
    const stats = UNITS[unit.type];
    const status = statusMarks(effects(state, unit.id)).map(({ words }) => words);
    // A Thornbush has no Hit points, the first number.
    const numbers = STATS.flatMap(({ name, text }, index) =>
      index > 0 || stats.hp > 0 ? term(doc, name, text(stats, unit)) : [],
    );
    const facts = [
      ...term(doc, "Tile", tileName(unit)),
      ...numbers,
      ...(unit.facing ? term(doc, "Facing", DIRECTION_NAMES[unit.facing]) : []),
      ...term(doc, "Waiting", unit.wait > 0 ? String(unit.wait) : "ready"),
      ...(status.length > 0 ? term(doc, "Effects", status.join(", ")) : []),
    ];
    card.replaceChildren(
      html(doc, "h2", {}, unitSwatch(doc, unit.type, look, unit.side), unitName(unit)),
      html(doc, "dl", {}, ...facts),
      ...(aimed
        ? [
            html(doc, "h3", {}, `Aimed at ${tileName(aimed)}`),
            reach.length > 0
              ? html(
                  doc,
                  "ul",
                  { class: "previews" },
                  ...reach.map(([target, preview]) =>
                    html(doc, "li", {}, `${named(target)}: ${describeForecast(unit, preview)}`),
                  ),
                )
              : html(doc, "p", {}, "No unit in reach."),
          ]
        : []),
    );
  }

  /**
   * The dialog's online parts: the dice check, the game's page once the archive holds it with the
   * ratings' change for a rated game, and the rematch, or for a spectator the dice check, the page,
   * the ratings, and the way to other games, or none after a local game.
   */
  function showOnline(online: OnlineGame | null): void {
    const { screen } = online ?? {};
    const over = screen?.kind === "over" ? screen : null;
    const watcher = online?.role === "watcher";
    // A daily room and a tournament's keep no rematch, so they say nothing of one.
    const made = online?.tournament ?? null;
    const played = !!over && !!made && !watcher;
    const once = online?.daily === true || made !== null;
    for (const part of [dice, archive]) part.hidden = !over;
    asked.hidden = !over || once;
    rating.hidden = !over || !online?.rated;
    rematchButton.hidden = !over || watcher || once;
    opponentButton.hidden = !over || watcher || online?.arena !== true;
    standing.hidden = !played;
    back.hidden = !played;
    if (made) back.href = siteAddress(tournamentPath(made.id));
    const { info, entry, paired } = tournament ?? {};
    setLine(
      standing,
      played ? afterGameText(info ?? null, entry ?? null, paired ?? null, online?.room ?? "") : "",
      played && paired ? openNow(paired.room) : null,
    );
    // Pause gives the focus to the way back once it goes, so that it isn't lost in the dialog.
    const focused = doc.activeElement;
    pauseButton.hidden =
      !played || !entry || entry.state === "paused" || info?.status !== "started" || !!paired;
    keepFocus(focused, back);
    othersButton.hidden = !over || !watcher;
    again.textContent = online ? "New game" : "Play again";
    again.classList.toggle("primary", !over);
    if (!online || !over) return;
    setText(dice, diceText(over.diceChecked));
    if (online.archived) {
      archiveLink.href = siteAddress(gamePath(online.archived));
      const { north, south } = online.names;
      const words =
        north || south
          ? "It's kept while a player's account exists."
          : `It's kept for ${GUEST_GAME_DAYS} days.`;
      // Changed only when it changes, so that the live region doesn't read it again.
      if (archiveKept.data !== words) archiveKept.data = words;
      if (!archive.hasChildNodes()) archive.append(...archiveWords);
    } else {
      archive.replaceChildren();
    }
    setText(rating, ratingLine(online));
    setText(asked, watcher ? watcherRematchText(online) : rematchText(online));
    rematchButton.setAttribute("aria-disabled", String(!canRematch(online)));
  }

  /** The prepared team the computer played, linked to the team builder, or no line. */
  function showFielded(fielded: SavedTeam | null): void {
    fieldedLine.hidden = !fielded;
    if (!fielded) return;
    setText(fieldedWords, `The computer played ${fielded.name}. `);
    fieldedLink.href = teamLink(fielded.code, fielded.name);
    setText(fieldedLink, `Open ${fielded.name} in the team builder`);
  }

  /**
   * Shows the match, with the rose's corners as seen from `seat`, the board's, and its units in
   * `look`; `fielded` is the prepared team the computer played, if it played one. The result
   * dialog waits until the board is `still`, so the last blow is seen. After a tournament's game,
   * `client` is the tournament's.
   */
  function update(
    match: Match,
    online: OnlineGame | null = null,
    seat = match.seat,
    fielded: SavedTeam | null = null,
    look: Look = "figures",
    still = true,
    client: TournamentClient | null = null,
  ): void {
    tournament = client;
    const view = match.view();
    const { state } = match;
    const over = state.result !== null;
    if (match !== shown) {
      shown = match;
      kept.replaceChildren();
    }
    // A lesson's game ends with no dialog over the panel, so the turn line says how it ended.
    if (state.result) turn.replaceChildren(resultHeading(state.result));
    else turn.replaceChildren(swatch(doc, state.toMove), turnText(match));
    showClock(match);
    // A delayed game's clock would count down a turn already over.
    clock.hidden = over || !match.timed || (match.watching && online?.delayed === true);
    for (const part of controls) part.hidden = match.watching;

    const aimed = view.aimed && tileName(view.aimed);
    const moveTo = view.mode === "move" ? aimed : null;
    move.disabled = !view.canMove;
    move.setAttribute("aria-pressed", String(view.mode === "move"));
    move.textContent = moveTo ? `Move to ${moveTo}` : "Move";
    attack.disabled = !view.canAttack;
    attack.setAttribute("aria-pressed", String(view.mode === "attack"));
    attack.textContent = aimed && view.mode === "attack" ? `Attack ${aimed}` : "Attack";
    const type = unitIn(state, view.selected)?.type;
    about.hidden = !type;
    if (type) {
      aboutLink.setAttribute("href", unitHref(type));
      aboutLink.dataset["unit"] = type;
      setText(aboutLink, `About the ${UNIT_NAMES[type].name}`);
    }
    const name = type && SPECIAL_NAMES[type];
    special.hidden = !name || !view.commandable;
    special.textContent = name ?? "Special";
    special.disabled = !view.canSpecial;
    for (const face of Object.values(faces)) face.disabled = !view.canFace;
    if (seat !== ordered) {
      ordered = seat;
      rose.replaceChildren(...ROSE_CORNERS.map((way) => faces[turned(way, seat)]));
    }
    pass.disabled = over;
    // Disabling the button would drop the keyboard focus on it; a locked match ignores it anyway.
    pass.setAttribute("aria-disabled", String(match.locked));
    surrender.disabled = over || match.ended;
    // A lesson has no surrender: Start over and All lessons take its place.
    if (surrender.disabled || match.coached) confirming(false);
    surrender.hidden = match.coached || !confirm.hidden;
    setText(message, view.message ?? (moveTo ? confirmText(moveTo) : ""));
    showDetails(state, view, look);
    showOnline(online);
    showFielded(fielded);

    // Over an online game, only its "over" screen shows the result: a notice such as "replaced"
    // takes its place, with its Reload reachable (WCAG 2.1.1, 2.4.3). A lesson says how its game
    // ended in its own section.
    const { result } = state;
    const ended = result !== null && !match.coached && (!online || online.screen.kind === "over");
    if (result && ended && still && !dialog.open) {
      heading.textContent = resultHeading(result);
      ending.textContent = match.ending ?? "";
      summary.show(match.summary);
      dialog.showModal();
      // The team line's link comes before the actions, but the focus starts on the first action,
      // not on a link that leaves the page (WCAG 2.4.3).
      actions.find(({ hidden }) => !hidden)?.focus();
    } else if (!ended && dialog.open) {
      dialog.close();
    }
  }

  /** Says the game was kept, with a link to its replay; or, given null, that it couldn't be. */
  function showKept(id: string | null, app = inApp()): void {
    if (id === null) {
      kept.replaceChildren("This game couldn't be saved in this browser, so it has no replay.");
      return;
    }
    const link = aside(html(doc, "a", { href: `/games#g=${id}` }, "Watch the replay"), app);
    kept.replaceChildren("Saved in My games. ", link);
  }

  return { element, dialog, update, clock: showClock, kept: showKept };
}
