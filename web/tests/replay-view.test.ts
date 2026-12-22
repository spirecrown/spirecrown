// @vitest-environment jsdom
//
// The replay viewer, from the replays plan's interface (web/src/replay-view.ts):
//   createReplay(doc, game: GameRecord, view: { seat?: Side; look?: () => Look } = {}):
//     { element: HTMLElement; show(position: number): void; stop(): void; redraw(): void }
// It is the play page's board and log, fed the record one position at a time, with a slider, five
// buttons, a position line, a live region, and the game summary under the log. The tests follow
// the game archive plan's tests 41 to 49, so that one set survives when the two lanes meet.
//
// The plan names the viewer's parts and not their classes, so the tests find them as a player
// does: the slider by its label, the buttons by their words inside the group named "Replay", the
// live region by its politeness, the log under its heading, and the position line as the one line
// of the viewer, outside the live region and the log, that reads as a position. jsdom animates
// nothing, so the board is always still: motion is off.
import { RULES_VERSION } from "@spirecrown/engine";
import type { GameRecord, Played } from "@spirecrown/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBoard } from "../src/board-view";
import { PACE_MS } from "../src/computer";
import { Match } from "../src/match";
import { createReplay } from "../src/replay-view";
import type { Look } from "../src/settings";
import { summaryRows } from "../src/summary-view";
import { isShown, loadSheets, showPage, shownText } from "./dom-helpers";
import { easyGame, exampleGame, recordOf } from "./record-helpers";

const CELL = '[role="gridcell"]';
const EARLIER =
  "This game was played under an earlier version of the rules, so it can't be replayed move by move. The board shows how it ended.";
const BROKEN = "This game's record couldn't be replayed. The board shows how it ended.";

/** The first whole game of the record file's tests: some 430 commands, played by the computer. */
const PLAYED = easyGame(1);
const GAME: GameRecord = recordOf(PLAYED);
const COMMANDS = GAME.record.length;

/** The example game of docs/record-format.md: five commands, short enough to play through. */
const SHORT: GameRecord = recordOf(exampleGame());

/** Each game's matches so far, by position: a position is replayed once however often it is read. */
const replayed = new Map<GameRecord, Map<number, Match>>();

/** The game after its first `position` commands, as a spectator's match: what the viewer shows. */
function matchAt(position: number, game: GameRecord = GAME): Match {
  const made = replayed.get(game) ?? new Map<number, Match>();
  replayed.set(game, made);
  const match =
    made.get(position) ??
    Match.replay(game.setup, game.record.slice(0, position), {
      humans: [],
      send: () => undefined,
      timeLeftMs: 0,
    });
  made.set(position, match);
  return match;
}

/** What each cell of the board under `root` reads out, by its tile. */
function labels(root: Element): Record<string, string> {
  return Object.fromEntries(
    [...root.querySelectorAll(CELL)].map((cell) => [
      cell.getAttribute("data-tile"),
      cell.getAttribute("aria-label") ?? "",
    ]),
  );
}

/** What the play page's board reads out for this match, tile by tile, in this look. */
function read(match: Match, look: Look = "figures"): Record<string, string> {
  const board = createBoard(document, () => undefined);
  board.update(match, "north", look);
  return labels(board.element);
}

function words(element: Element | null | undefined): string {
  return (element?.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** The viewer of `game` in the page, with its parts as a player finds them. */
function opened(game: GameRecord = GAME, how?: Parameters<typeof createReplay>[2]) {
  const view = createReplay(document, game, how);
  document.body.replaceChildren(view.element);
  const { element } = view;
  const total = game.record.length;
  const slider = () => element.querySelector<HTMLInputElement>('input[type="range"]');
  const group = () => element.querySelector('[role="group"][aria-label="Replay"]');
  const grid = () => element.querySelector('[role="grid"]');
  const live = () => element.querySelector('[aria-live="polite"], [role="status"]');
  const summary = () => element.querySelector("section.game-summary");
  /** What the live region says, its lines a space apart. */
  const said = () => shownText(live() ?? undefined);
  /** The Replay group's buttons with these words on them. */
  const named = (name: string) =>
    [...(group()?.querySelectorAll("button") ?? [])].filter((each) => words(each) === name);
  const control = (name: string): HTMLButtonElement => {
    const [found] = named(name);
    if (!found) throw new Error(`no ${name} button in the Replay group`);
    return found;
  };
  const line = (): string => {
    const found = [...element.querySelectorAll("*")].filter(
      (each) =>
        each.children.length === 0 &&
        !each.closest('[aria-live], [role="status"], ol') &&
        /^(Start,|Command \d|End,)/.test(words(each)),
    );
    if (found.length !== 1) throw new Error(`expected one position line: ${found.length}`);
    return words(found[0]);
  };
  const slide = (position: number) => {
    const input = slider();
    if (!input) throw new Error("no slider");
    input.value = String(position);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  /** The lines the log gains with command `position`. */
  const linesOf = (position: number) =>
    matchAt(position, game).log.slice(matchAt(position - 1, game).log.length);
  /**
   * The position line's words. In between, the plan gives "Command 5 of 120, turn 3" and doesn't
   * say whether a command that ends a turn reads that turn or the next, so either is taken.
   */
  const lineAt = (position: number): RegExp => {
    if (position === 0) return /^Start, before the first command$/;
    if (position === total) return new RegExp(`^End, after command ${total} of ${total}$`);
    const turns = [matchAt(position - 1, game).state.turn, matchAt(position, game).state.turn];
    return new RegExp(`^Command ${position} of ${total}, turn (${turns.join("|")})$`);
  };
  /** Checks that the line, the slider, and the board all show this position, in this look. */
  const shows = (position: number, look: Look = "figures") => {
    expect(line()).toMatch(lineAt(position));
    expect(slider()?.value).toBe(String(position));
    expect(slider()?.getAttribute("aria-valuetext")).toBe(line());
    expect(labels(element)).toEqual(read(matchAt(position, game), look));
  };
  /** The log's list, under its heading. */
  const logList = (): Element => {
    const heading = [...element.querySelectorAll("h3")].find((each) => words(each) === "Log");
    const list = heading?.parentElement?.querySelector("ol");
    if (!list) throw new Error('no list under a "Log" heading');
    return list;
  };
  const log = () => [...logList().querySelectorAll("li")].map((item) => words(item));
  return {
    view,
    element,
    slider,
    group,
    grid,
    live,
    summary,
    said,
    named,
    control,
    line,
    slide,
    linesOf,
    shows,
    logList,
    log,
  };
}

/** The game summary's table under `section`, row by row: the measure, North, and South. */
function summaryTable(section: Element | null): string[][] {
  return [...(section?.querySelectorAll("tbody tr") ?? [])].map((row) =>
    [...row.querySelectorAll("th, td")].map((cell) => words(cell)),
  );
}

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("replay view: moving through a game", () => {
  // Replays plan, test 24: "for test 16's first game, the position line reads "End, after command N
  // of N", the board's cells read the final state's units, and the log has every line
  // `Match.replay` gives."
  it("replay view: opens at the end, with the final board and the whole log", () => {
    expect(COMMANDS).toBeGreaterThan(10);
    const { element, line, shows, log, slider } = opened();
    expect(line()).toBe(`End, after command ${COMMANDS} of ${COMMANDS}`);
    shows(COMMANDS);
    expect(matchAt(COMMANDS).state).toEqual(GAME.final);
    expect(Object.keys(labels(element))).toHaveLength(109);
    expect(log()).toEqual(matchAt(COMMANDS).log);
    expect(log()).toEqual(PLAYED.log);
    expect([slider()?.min, slider()?.max]).toEqual(["0", String(COMMANDS)]);
  });

  // Replays plan, test 25: "as row 36's test 42."
  it("replay view: First, Back, Forward, and Last move through the record, and the slider follows", () => {
    const { control, line, shows, view } = opened();
    control("First").click();
    expect(line()).toBe("Start, before the first command");
    shows(0);
    control("Forward").click();
    shows(1);
    control("Forward").click();
    shows(2);
    control("Back").click();
    shows(1);
    control("Last").click();
    shows(COMMANDS);
    control("Back").click();
    shows(COMMANDS - 1);
    view.show(3);
    shows(3);
  });

  // Replays plan, test 26: "value 5 and an `input` event show position 5; `aria-valuetext` is the
  // position line." The slider is "labeled "Position in the game"".
  it("replay view: moving the slider shows that position", () => {
    const { slide, shows, slider, line } = opened();
    slide(5);
    shows(5);
    expect(line()).toMatch(new RegExp(`^Command 5 of ${COMMANDS}, turn \\d+$`));
    expect(slider()?.getAttribute("aria-valuetext")).toBe(line());
    const input = slider();
    expect(words(input?.labels?.[0]) || input?.getAttribute("aria-label")).toBe(
      "Position in the game",
    );
  });

  // Replays plan, test 27: "as row 36's test 44." The five buttons are "marked `aria-disabled`
  // rather than disabled", in the group "Replay", in the order First, Back, Play, Forward, Last.
  it("replay view: buttons that can't act are aria-disabled and keep focus", () => {
    const { control, shows, group } = opened();
    expect([...(group()?.querySelectorAll("button") ?? [])].map((each) => words(each))).toEqual([
      "First",
      "Back",
      "Play",
      "Forward",
      "Last",
    ]);
    for (const name of ["Forward", "Last"]) {
      expect(control(name).getAttribute("aria-disabled"), name).toBe("true");
    }
    for (const name of ["First", "Back"]) {
      expect(control(name).getAttribute("aria-disabled"), name).not.toBe("true");
    }
    control("Forward").click();
    shows(COMMANDS);

    control("First").click();
    for (const name of ["First", "Back"]) {
      expect(control(name).getAttribute("aria-disabled"), name).toBe("true");
      expect(control(name).disabled, name).toBe(false);
      control(name).click();
      shows(0);
    }
    expect(control("Forward").getAttribute("aria-disabled")).not.toBe("true");

    control("Forward").click();
    const back = control("Back");
    back.focus();
    back.click();
    shows(0);
    expect(document.activeElement).toBe(back);
    expect(back.getAttribute("aria-disabled")).toBe("true");
  });

  // Replays plan, test 28. "A single step forward reads that command's log lines in the polite live
  // region; any other move reads the position line."
  it("replay view: a single step forward announces that command's lines; other moves announce the position", () => {
    const { control, live, said, line, slide, linesOf } = opened();
    expect(live()).not.toBeNull();
    expect(live()?.getAttribute("aria-live") ?? "polite").toBe("polite");
    control("First").click();
    expect(said()).toBe("Start, before the first command");

    for (const position of [1, 2, 3]) {
      control("Forward").click();
      expect(linesOf(position).length).toBeGreaterThan(0);
      expect(said()).toBe(linesOf(position).join(" "));
    }
    control("Back").click();
    expect(said()).toBe(line());
    slide(7);
    expect(said()).toBe(line());
    control("Last").click();
    expect(said()).toBe(`End, after command ${COMMANDS} of ${COMMANDS}`);
    control("Back").click();
    control("Forward").click();
    expect(said()).toBe(linesOf(COMMANDS).join(" "));
  });
});

describe("replay view: autoplay", () => {
  // Replays plan, test 29: "with fake timers, from position 0: after `3 × PACE_MS`, position 3 and
  // the button reads "Pause"; at the end it reads "Play"; Play at the end starts from 0." The
  // decision: "its autoplay waits as the computer's turns do (`pause(board.idle)`: the board
  // still, and at least 700 ms)". The game is the five commands of the example.
  it("replay view: Play steps at the computer's pace, stops at the end, and turns back into Play", async () => {
    vi.useFakeTimers();
    const { control, shows, named } = opened(SHORT);
    control("First").click();
    control("Play").click();
    expect(named("Play")).toEqual([]);
    expect(named("Pause")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(PACE_MS - 1);
    shows(0);
    await vi.advanceTimersByTimeAsync(1);
    shows(1);
    await vi.advanceTimersByTimeAsync(2 * PACE_MS);
    shows(3);
    expect(named("Pause")).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(2 * PACE_MS);
    shows(5);
    expect(named("Pause")).toEqual([]);
    expect(named("Play")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5 * PACE_MS);
    shows(5);

    control("Play").click();
    shows(0);
    expect(named("Pause")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2 * PACE_MS);
    shows(2);
    control("Pause").click();
    expect(named("Play")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5 * PACE_MS);
    shows(2);

    // Paused and started again at once, it still takes one step each 700 ms, not two.
    control("Play").click();
    control("Pause").click();
    control("Play").click();
    await vi.advanceTimersByTimeAsync(2 * PACE_MS);
    shows(4);
    expect(named("Pause")).toHaveLength(1);
  });

  // Replays plan, test 30: "Forward during autoplay stops it and steps once." As row 36's test 47,
  // every other control stops it too, and so does `stop`.
  it("replay view: any other control pauses autoplay", async () => {
    vi.useFakeTimers();
    const { control, shows, slide, named, view } = opened(SHORT);
    control("First").click();
    control("Play").click();
    await vi.advanceTimersByTimeAsync(2 * PACE_MS);
    shows(2);
    control("Forward").click();
    shows(3);
    expect(named("Play")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5 * PACE_MS);
    shows(3);

    for (const [act, position] of [
      [() => control("Back").click(), 1],
      [() => slide(4), 4],
      [() => control("First").click(), 0],
      [() => control("Last").click(), 5],
    ] as const) {
      control("First").click();
      control("Forward").click();
      control("Forward").click();
      control("Play").click();
      act();
      shows(position);
      expect(named("Play")).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(5 * PACE_MS);
      shows(position);
    }

    control("First").click();
    control("Play").click();
    view.stop();
    expect(named("Play")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5 * PACE_MS);
    shows(0);
  });
});

describe("replay view: a game that can't be replayed", () => {
  // Replays plan, test 31: "`rules: RULES_VERSION + 1`: the notice's exact text, the final board,
  // no slider, buttons, or summary."
  it("replay view: a game under another rules version shows how it ended, with no controls", () => {
    const { element, slider, group, summary } = opened({ ...GAME, rules: RULES_VERSION + 1 });
    expect(shownText(element)).toContain(EARLIER);
    expect(shownText(element)).not.toContain(BROKEN);
    expect(labels(element)).toEqual(read(matchAt(COMMANDS)));
    expect(slider()).toBeNull();
    expect(group()).toBeNull();
    expect(element.querySelectorAll("button")).toHaveLength(0);
    expect(isShown(summary())).toBe(false);
  });

  // Replays plan, test 32: "a record whose fifth command names a unit that isn't there: the second
  // notice's exact text."
  it("replay view: a record that won't replay shows how it ended, with no controls", () => {
    const fifth = GAME.record[4];
    if (!fifth) throw new Error("the game has no fifth command");
    const absent: Played = {
      by: fifth.by,
      command: { type: "move", unit: "n99", to: { x: 5, y: 5 } },
      rolls: [],
    };
    const record = GAME.record.map((entry, index) => (index === 4 ? absent : entry));
    const { element, slider, group, summary } = opened({ ...GAME, record });
    expect(shownText(element)).toContain(BROKEN);
    expect(shownText(element)).not.toContain(EARLIER);
    expect(labels(element)).toEqual(read(matchAt(COMMANDS)));
    expect(slider()).toBeNull();
    expect(group()).toBeNull();
    expect(element.querySelectorAll("button")).toHaveLength(0);
    expect(isShown(summary())).toBe(false);
  });
});

describe("replay view: the summary, the seat, and the look", () => {
  // Replays plan, test 33: "`toEqual` the playing match's `summary`; its table reads the same
  // numbers." The decision: the summary is "of the whole game, from the match replayed to the
  // end", so it stays as it is wherever the replay stands.
  it("replay view: the summary under the log is the summary of the match that played the game", () => {
    const whole = PLAYED.summary;
    if (!whole) throw new Error("the game has no summary");
    expect(matchAt(COMMANDS).summary).toEqual(whole);

    const { control, summary, logList } = opened();
    const section = summary();
    expect(isShown(section)).toBe(true);
    expect(words(section?.querySelector("h2, h3, h4"))).toBe("Game summary");
    expect(summaryTable(section)).toEqual(summaryRows(whole));
    expect(
      section && logList().compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Review: the summary sat inside the region named "Log", and its heading under the log's. It is
    // a region of its own now, its heading at the log's level, both under the game's heading.
    const log = logList().closest("section");
    expect(log?.getAttribute("aria-labelledby")).toBe("replay-log");
    expect(log?.contains(section)).toBe(false);
    expect(section?.closest("section:not(.game-summary)")).toBeNull();
    expect(section?.querySelector("h3")?.id).toBe(section?.getAttribute("aria-labelledby"));

    control("First").click();
    control("Forward").click();
    expect(summaryTable(summary())).toEqual(summaryRows(whole));
  });

  // Replays plan, test 34: "seat South turns the grid; `look` from "figures" to "marks" then
  // `redraw()` changes the tokens." The second look's name in the settings is "letters". With no
  // seat given the board is drawn from North, and with no look, as figures.
  it("replay view: the board is drawn from the seat given, in the look given, and redraws when the look changes", () => {
    expect(opened().grid()?.getAttribute("aria-label")).toBe("Board, seen from North's side");

    let look: Look = "figures";
    const { view, element, grid, control, shows } = opened(GAME, {
      seat: "south",
      look: () => look,
    });
    expect(grid()?.getAttribute("aria-label")).toBe("Board, seen from South's side");
    shows(COMMANDS, "figures");
    const figures = labels(element);

    look = "letters";
    expect(labels(element)).toEqual(figures);
    view.redraw();
    shows(COMMANDS, "letters");
    expect(labels(element)).not.toEqual(figures);
    expect(grid()?.getAttribute("aria-label")).toBe("Board, seen from South's side");

    // Each position after it is drawn in the look chosen then, from the same seat.
    control("First").click();
    control("Forward").click();
    shows(1, "letters");
    look = "figures";
    view.redraw();
    shows(1, "figures");
    expect(grid()?.getAttribute("aria-label")).toBe("Board, seen from South's side");
  });

  // Review: the spectator's match plays neither side, so it is locked short of the end, and the
  // board took the play page's waiting frame and busy pointer, which mean "wait for the computer".
  // jsdom applies the frame's outline and the pointer from the page's sheets. The board no longer
  // marks a spectator's match as waiting at all, so the frame is gone at its source.
  it("replay view: the board shows no waiting frame and no busy pointer", () => {
    showPage("games");
    loadSheets();
    const view = createReplay(document, SHORT);
    document.querySelector("#replay-view")?.replaceChildren(view.element);
    view.show(2);
    const board = view.element.querySelector(".board");
    if (!board) throw new Error("no board");
    expect(board.classList.contains("is-waiting")).toBe(false);
    expect(getComputedStyle(board).outline).not.toContain("dashed");
    const cell = view.element.querySelector(CELL);
    if (!cell) throw new Error("no cell");
    expect(getComputedStyle(cell).cursor).not.toBe("progress");
  });
});
