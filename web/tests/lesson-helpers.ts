// The play page's parts for a lesson, wired as play.ts wires them, and ways to finish a drill:
// through Match's own methods, or as a player does with the mouse, by touch, or from the keyboard.
import { chooseCommand } from "@spirecrown/engine";
import type { Command, Direction, GameState, Level, Tile } from "@spirecrown/engine";
import { vi } from "vitest";
import { createBoard } from "../src/board-view";
import { playTurn } from "../src/computer";
import { position, tileOf, unitAt } from "../src/diagram";
import { announce, find, html } from "../src/dom";
import { LessonRun, PracticeRun, startRun } from "../src/lesson";
import type { Drill, Goal, Lesson, Practice, Run } from "../src/lesson";
import { createLessonView } from "../src/lesson-view";
import { LESSONS } from "../src/lessons";
import type { Match } from "../src/match";
import { tileName } from "../src/notation";
import { createPanel, turnText, wireKeys } from "../src/panel";
import type { Store } from "../src/storage";
import { polyfillDialogs, showPage } from "./dom-helpers";
import { memory, unitOf } from "./helpers";

export function isDrill(lesson: Lesson): lesson is Drill {
  return "steps" in lesson;
}

/** Every lesson but the practice game, in order. */
export const DRILLS = LESSONS.filter(isDrill);

function lessonById(id: string): Lesson {
  const found = LESSONS.find((each) => each.id === id);
  if (!found) throw new Error(`no lesson ${id}`);
  return found;
}

export function drill(id: string): Drill {
  const found = lessonById(id);
  if (!isDrill(found)) throw new Error(`${id} is not a drill`);
  return found;
}

export function practice(id: string): Practice {
  const found = lessonById(id);
  if (isDrill(found)) throw new Error(`${id} is not a practice game`);
  return found;
}

/** The computer at this level, choosing as the page's worker does for a practice game. */
export function computer(level: Level): (state: GameState) => Promise<Command> {
  return (state) => Promise.resolve(chooseCommand(state, { level, seed: 1 }));
}

/** North's side of the run: a drill's script, or the computer at the practice game's level. */
function northOf(run: Run): (state: GameState) => Promise<Command> {
  return run instanceof LessonRun
    ? () => Promise.resolve(run.reply())
    : computer(run.lesson.game.level);
}

/** Plays North's turn as play.ts does, without the pause. */
export function replies(run: Run): Promise<void> {
  if (!run.match) return Promise.resolve();
  return playTurn(run.match, "north", northOf(run), () => Promise.resolve());
}

/** The id of the unit named by its starting tile. */
export function idOf(run: LessonRun, unit: string): string {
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

/**
 * The play page in a lesson: its board, panel, keys, and lesson section, drawn after each command.
 * A practice game's board is drawn once the team is chosen, and its Start over keeps the team.
 */
function page<R extends Run>(lesson: Lesson, storage: Store, now?: () => number) {
  showPage("play");
  polyfillDialogs();
  const log = find(document, "#log");
  const announcer = find(document, "#announcer");
  const timing = now ? { now } : {};
  let run = startRun(lesson, timing) as R;
  let shown = 0;
  let seen: GameState | null = null;
  /** Everything the announcer has read, in order. */
  const heard: string[] = [];

  const act = (command: (match: Match) => void) => {
    if (!run.match) return;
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
    restart: () => start(startRun(lesson, timing, run) as R),
    begin: () => {
      begin();
      board.focus();
    },
    openRules,
    announce: (words) => say([words]),
    storage,
  });

  function say(said: string[]): void {
    if (said.length === 0) return;
    heard.push(said.join(" "));
    announce(announcer, said.join(" "));
  }

  function draw(): void {
    const { match } = run;
    if (!match) return;
    run.update();
    board.update(match, match.seat, "figures", run.goals());
    panel.update(match);
    const fresh = match.log.slice(shown);
    shown += fresh.length;
    log.append(...fresh.map((line) => html(document, "li", {}, line)));
    const turned = !seen || seen.turn !== match.state.turn;
    const said = turned && !match.state.result ? [...fresh, `${turnText(match)}.`] : fresh;
    said.push(...view.update(run));
    say(said);
    seen = match.state;
  }

  /** Puts the run's game on the board, as play.ts's `show` does. */
  function begin(): void {
    shown = 0;
    seen = null;
    log.replaceChildren();
    draw();
  }

  function start(next: R): void {
    run = next;
    view.show(run);
    begin();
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

export function lessonPage(lesson: Drill, storage: Store = memory(), now?: () => number) {
  return page<LessonRun>(lesson, storage, now);
}

export type LessonPage = ReturnType<typeof lessonPage>;

export function practicePage(lesson: Practice, storage: Store = memory(), now?: () => number) {
  return page<PracticeRun>(lesson, storage, now);
}

export type PracticePage = ReturnType<typeof practicePage>;

/** How a player gives the match a tile, Attack, the strike, a facing, a special attack, and End turn. */
export interface Input {
  tile(tile: Tile): void;
  attackMode(): void;
  /** Strikes the tile aimed at. */
  strike(at: Tile): void;
  face(facing: Direction): void;
  /** The selected unit's special attack. */
  special(): void;
  pass(): void;
}

/** Input through Match's own methods. */
export function methods(match: Match): Input {
  return {
    tile: (tile) => match.activate(tile),
    attackMode: () => match.setMode("attack"),
    strike: () => match.commit(),
    face: (facing) => match.face(facing),
    special: () => match.special(),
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
    case "special":
      select(goal.unit);
      input.special();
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
