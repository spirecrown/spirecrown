// The replay of a finished game: the play page's board and log, shown at any position in the
// record, from the start to the end, with the game summary under the log. A slider and five
// buttons move through it, and a polite live region reads each step's lines or the position
// reached. A game whose record can't be replayed shows how it ended, with no controls.
import { RULES_VERSION } from "@spirecrown/engine";
import type { Side } from "@spirecrown/engine";
import { sameState } from "@spirecrown/protocol";
import type { GameRecord } from "@spirecrown/protocol";
import { createBoard } from "./board-view";
import { pause } from "./computer";
import { announce, html, setText } from "./dom";
import { Match, WATCHING } from "./match";
import type { Look } from "./settings";
import { createSummary } from "./summary-view";

const EARLIER =
  "This game was played under an earlier version of the rules, so it can't be replayed move by move. The board shows how it ended.";
const BROKEN = "This game's record couldn't be replayed. The board shows how it ended.";

/** A spectator's match of the game after its first `count` commands. */
function replayed(game: GameRecord, count: number): Match {
  return Match.watched(game.setup, game.record.slice(0, count));
}

/** The match at the end of the record, if it replays to the state the game ended in. */
function replayedToEnd(game: GameRecord): Match | null {
  if (game.rules !== RULES_VERSION) return null;
  try {
    const match = replayed(game, game.record.length);
    return sameState(match.state, game.final) ? match : null;
  } catch {
    return null;
  }
}

/**
 * The replay of `game`, open at the end, its board drawn from `seat` (North unless given) in the
 * look `look` gives. `show` moves to a position, the number of commands played; `stop` ends
 * autoplay; `redraw` draws the board again in the look chosen now.
 */
export function createReplay(
  doc: Document,
  game: GameRecord,
  view: { seat?: Side; look?: () => Look } = {},
): { element: HTMLElement; show(position: number): void; stop(): void; redraw(): void } {
  const { seat = "north", look = () => "figures" } = view;
  const end = replayedToEnd(game);
  // Shown from the final state alone, which needs neither the record nor the teams to be valid now.
  let match = end ?? new Match({ ...WATCHING, state: game.final });
  const board = createBoard(doc, () => undefined);
  const redraw = () => void board.update(match, seat, look());
  const element = html(doc, "div", { class: "replay-view" }, board.element);

  if (!end) {
    redraw();
    const notice = game.rules === RULES_VERSION ? BROKEN : EARLIER;
    element.append(html(doc, "p", { class: "replay-notice" }, notice));
    return { element, show: () => undefined, stop: () => undefined, redraw };
  }

  const total = game.record.length;
  const slider = html(doc, "input", { type: "range", min: 0, max: total, step: 1 });
  const button = (words: string) => html(doc, "button", { type: "button" }, words);
  const first = button("First");
  const back = button("Back");
  const play = button("Play");
  const forward = button("Forward");
  const last = button("Last");
  const line = html(doc, "p", { class: "replay-position" });
  const live = html(doc, "p", { class: "visually-hidden", "aria-live": "polite" });
  const log = html(doc, "ol", { class: "log", tabindex: 0, "aria-labelledby": "replay-log" });
  const summary = createSummary(doc);
  summary.show(end.summary);
  element.append(
    html(
      doc,
      "div",
      { class: "replay-controls" },
      html(
        doc,
        "label",
        { class: "replay-slider" },
        html(doc, "span", {}, "Position in the game"),
        slider,
      ),
      html(doc, "div", { role: "group", "aria-label": "Replay" }, first, back, play, forward, last),
      line,
    ),
    live,
    // The log and the summary under it are two regions, each under the game's heading.
    html(
      doc,
      "div",
      { class: "replay-side" },
      html(
        doc,
        "section",
        { class: "log-wrap", "aria-labelledby": "replay-log" },
        html(doc, "h3", { id: "replay-log" }, "Log"),
        log,
      ),
      summary.element,
    ),
  );

  let position = total;
  /** The turn in which the last command played was given. */
  let turn = 0;
  /** Counts each start and stop of autoplay, so that a loop left behind by a stop ends. */
  let runs = 0;
  let playing = false;

  function words(): string {
    if (position === 0) return "Start, before the first command";
    if (position === total) return `End, after command ${total} of ${total}`;
    return `Command ${position} of ${total}, turn ${turn}`;
  }

  /** Plays the next command on the match, and gives the lines it adds to the log. */
  function step(): string[] {
    const entry = game.record[position];
    if (!entry) return [];
    const lines = match.log.length;
    turn = match.state.turn;
    match.receive(entry, 0);
    position += 1;
    return match.log.slice(lines);
  }

  /** Shows position `to`; with `said`, the live region reads the step's lines or the position. */
  function show(to: number, said = false): void {
    const target = Math.min(Math.max(to, 0), total);
    let lines: string[] = [];
    if (target === position + 1) {
      lines = step();
    } else if (target !== position) {
      match = replayed(game, Math.max(target - 1, 0));
      position = Math.max(target - 1, 0);
      if (target > 0) step();
    }
    redraw();
    log.replaceChildren(...match.log.map((each) => html(doc, "li", {}, each)));
    log.scrollTop = log.scrollHeight;
    const now = words();
    setText(line, now);
    slider.value = String(position);
    slider.setAttribute("aria-valuetext", now);
    // Marked unavailable, not disabled, so that the focus stays on a button that can't act.
    for (const [control, idle] of [
      [first, position === 0],
      [back, position === 0],
      [forward, position === total],
      [last, position === total],
    ] as const) {
      control.setAttribute("aria-disabled", String(idle));
    }
    if (said) announce(live, lines.length > 0 ? lines.join(" ") : now);
  }

  function stop(): void {
    runs += 1;
    playing = false;
    play.textContent = "Play";
  }

  /** Steps at the computer's pace, each command once the board is still, until the end. */
  async function start(): Promise<void> {
    if (position === total) show(0, true);
    const run = ++runs;
    playing = true;
    play.textContent = "Pause";
    while (run === runs && position < total) {
      await pause(board.idle);
      if (run === runs) show(position + 1, true);
    }
    if (run === runs) stop();
  }

  /** Each control stops autoplay, then moves, unless it can't act. */
  const controls: [HTMLButtonElement, () => number][] = [
    [first, () => 0],
    [back, () => position - 1],
    [forward, () => position + 1],
    [last, () => total],
  ];
  for (const [control, to] of controls) {
    control.addEventListener("click", () => {
      stop();
      if (control.getAttribute("aria-disabled") !== "true") show(to(), true);
    });
  }
  play.addEventListener("click", () => (playing ? stop() : void start()));
  slider.addEventListener("input", () => {
    stop();
    show(Number(slider.value), true);
  });

  show(total);
  return { element, show, stop, redraw };
}
