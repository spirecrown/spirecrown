// The play page's parts for a lesson, wired as play.ts wires them, and ways to finish a lesson:
// through Match's own methods, or as a player does with the mouse, by touch, or from the keyboard.
import type { Direction, GameState, Tile } from "@spirecrown/engine";
import { vi } from "vitest";
import { createBoard } from "../src/board-view";
import { playTurn } from "../src/computer";
import { position, tileOf, unitAt } from "../src/diagram";
import { announce, find, html } from "../src/dom";
import { LessonRun } from "../src/lesson";
import type { Goal, Lesson } from "../src/lesson";
import { LESSONS } from "../src/lessons";
import { createLessonView } from "../src/lesson-view";
import type { Match } from "../src/match";
import { tileName } from "../src/notation";
import { createPanel, turnText, wireKeys } from "../src/panel";
import type { Store } from "../src/storage";
import { polyfillDialogs, showPage } from "./dom-helpers";
import { memory, unitOf } from "./helpers";

/** The lesson with this id. */
export function lesson(id: string): Lesson {
  const found = LESSONS.find((each) => each.id === id);
  if (!found) throw new Error(`no lesson ${id}`);
  return found;
}

/** Plays North's turn as play.ts does, without the pause. */
export function replies(run: LessonRun): Promise<void> {
  return playTurn(
    run.match,
    "north",
    () => Promise.resolve(run.reply()),
    () => Promise.resolve(),
  );
}

/** The id of the unit named by its starting tile. */
function idOf(run: LessonRun, unit: string): string {
  return unitAt(position(run.lesson.pieces, "south"), unit).id;
}

/** The tile a unit named by its starting tile stands on now. */
export function tileNow(run: LessonRun, unit: string): Tile {
  const { x, y } = unitOf(run.match.state, idOf(run, unit));
  return { x, y };
}

/** The current step's goal. */
export function goalOf(run: LessonRun): Goal {
  const step = run.lesson.steps[run.step];
  if (!step) throw new Error("The lesson has no step left.");
  return step.goal;
}

/** The play page in a lesson: its board, panel, keys, and lesson section, drawn after each command. */
export function lessonPage(lesson: Lesson, storage: Store = memory(), now?: () => number) {
  showPage("play");
  polyfillDialogs();
  const log = find(document, "#log");
  const announcer = find(document, "#announcer");
  let run = new LessonRun(lesson, now ? { now } : {});
  let shown = 0;
  let seen: GameState | null = null;
  /** Everything the announcer has read, in order. */
  const heard: string[] = [];

  const act = (command: (match: Match) => void) => {
    command(run.match);
    draw();
  };
  const board = createBoard(document, (tile) => act((match) => match.activate(tile)));
  const panel = createPanel(document, act, () => undefined);
  find(document, "#board .board-scroll").append(board.element);
  find(document, "#panel").append(panel.element);
  wireKeys(document, act);
  const openRules = vi.fn<(part: string) => void>();
  const view = createLessonView(document, find(document, "#lesson"), {
    restart: () => start(new LessonRun(lesson, now ? { now } : {})),
    openRules,
    storage,
  });

  function draw(): void {
    const { match } = run;
    run.update();
    board.update(match, match.seat, "figures", run.goals());
    panel.update(match);
    const fresh = match.log.slice(shown);
    shown += fresh.length;
    log.append(...fresh.map((line) => html(document, "li", {}, line)));
    const turned = !seen || seen.turn !== match.state.turn;
    const said = turned && !match.state.result ? [...fresh, `${turnText(match)}.`] : fresh;
    said.push(...view.update(run));
    if (said.length > 0) {
      heard.push(said.join(" "));
      announce(announcer, said.join(" "));
    }
    seen = match.state;
  }

  function start(next: LessonRun): void {
    run = next;
    shown = 0;
    seen = null;
    log.replaceChildren();
    view.show(run);
    draw();
  }

  start(run);
  return {
    get run() {
      return run;
    },
    board,
    panel,
    announcer,
    heard,
    openRules,
    storage,
    act,
    draw,
    /** North's turn, then the page drawn. */
    async replies(): Promise<void> {
      await replies(run);
      draw();
    },
  };
}

export type LessonPage = ReturnType<typeof lessonPage>;

/** How a player gives the match a tile, Attack, the strike, a facing, and End turn. */
export interface Input {
  tile(tile: Tile): void;
  attackMode(): void;
  /** Strikes the tile aimed at. */
  strike(at: Tile): void;
  face(facing: Direction): void;
  pass(): void;
}

/** Input through Match's own methods. */
export function methods(match: Match): Input {
  return {
    tile: (tile) => match.activate(tile),
    attackMode: () => match.setMode("attack"),
    strike: () => match.commit(),
    face: (facing) => match.face(facing),
    pass: () => match.endTurn(),
  };
}

/** Meets the current step's goal with this input, by default Match's own methods. */
export function meet(run: LessonRun, input: Input = methods(run.match)): void {
  const goal = goalOf(run);
  const view = () => run.match.view();
  const select = (unit: string) => {
    if (view().selected !== idOf(run, unit)) input.tile(tileNow(run, unit));
  };
  const aim = (unit: string, at: string) => {
    select(unit);
    if (view().mode !== "attack") input.attackMode();
    input.tile(tileOf(at));
  };
  switch (goal.kind) {
    case "select":
      select(goal.unit);
      break;
    case "aim":
      aim(goal.unit, goal.at);
      break;
    case "move":
      select(goal.unit);
      input.tile(tileOf(goal.to[0] ?? ""));
      break;
    case "attack": {
      // A second choice of the aimed tile would strike it, so it is aimed only if it isn't yet.
      const { selected, aimed } = view();
      if (selected !== idOf(run, goal.unit) || !aimed || tileName(aimed) !== goal.at) {
        aim(goal.unit, goal.at);
      }
      input.strike(tileOf(goal.at));
      break;
    }
    case "face":
      select(goal.unit);
      input.face(goal.facing);
      break;
    case "pass":
      input.pass();
      break;
  }
}

/**
 * Meets every step through Match's own methods, calling `after` (by default the run's update)
 * after each command and after North's reply.
 */
export async function finishByGoals(
  run: LessonRun,
  after: () => void = () => run.update(),
): Promise<void> {
  for (let left = 20; run.phase !== "done"; left -= 1) {
    if (left === 0) throw new Error(`The lesson is stuck at step ${run.step + 1}.`);
    meet(run);
    after();
    await replies(run);
    after();
  }
}
