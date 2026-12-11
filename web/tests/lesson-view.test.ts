// @vitest-environment jsdom
//
// The play page in a lesson: the lesson section and what the announcer reads, each lesson
// finished with the mouse, by touch, and from the keyboard alone, the end, Start over, Read more,
// and axe-core.
import type { Tile } from "@spirecrown/engine";
import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { position, tileOf } from "../src/diagram";
import { find } from "../src/dom";
import { loadLearning } from "../src/learn-store";
import type { Lesson } from "../src/lesson";
import { LESSONS } from "../src/lessons";
import { tileName } from "../src/notation";
import { isShown } from "./dom-helpers";
import { memory } from "./helpers";
import { finishByGoals, lessonPage, meet } from "./lesson-helpers";
import type { LessonPage } from "./lesson-helpers";

const [MOVING, ATTACKING, BLOCKING] = LESSONS as [Lesson, Lesson, Lesson];

afterEach(() => {
  vi.restoreAllMocks();
});

const text = (selector: string) =>
  find(document, selector).textContent?.replace(/\s+/g, " ").trim();

/** How a player gives the page a tile, a button, and the attack. */
interface PageInput {
  tile(page: LessonPage, tile: Tile): void;
  /** Presses a panel button: End turn or a direction. */
  press(page: LessonPage, button: HTMLButtonElement): void;
  /** Switches to Attack. */
  attackMode(page: LessonPage): void;
  /** Strikes the tile aimed at. */
  strike(page: LessonPage, at: Tile): void;
}

function cellAt(page: LessonPage, tile: Tile): SVGGElement {
  const found = page.board.element.querySelector<SVGGElement>(`[data-tile="${tileName(tile)}"]`);
  if (!found) throw new Error(`no cell ${tileName(tile)}`);
  return found;
}

function panelButton(page: LessonPage, words: RegExp): HTMLButtonElement {
  const found = [...page.panel.element.querySelectorAll("button")].find((each) =>
    words.test(each.getAttribute("aria-label") ?? each.textContent ?? ""),
  );
  if (!found) throw new Error(`no button ${words}`);
  return found;
}

const click = (element: Element) =>
  element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));

const MOUSE: PageInput = {
  tile: (page, tile) => click(cellAt(page, tile)),
  press: (_page, button) => click(button),
  attackMode: (page) => click(panelButton(page, /^Attack/)),
  strike: (page, at) => click(cellAt(page, at)),
};

/** A tap as a phone's browser sends it: the pointer's down and up, then a click. */
function tap(element: Element): void {
  for (const type of ["pointerdown", "pointerup"]) {
    element.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "touch" }));
  }
  click(element);
}

const TOUCH: PageInput = {
  tile: (page, tile) => tap(cellAt(page, tile)),
  press: (_page, button) => tap(button),
  attackMode: (page) => tap(panelButton(page, /^Attack/)),
  strike: (page, at) => tap(cellAt(page, at)),
};

function key(target: Element | null, name: string): void {
  target?.dispatchEvent(
    new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }),
  );
}

const ARROWS = { E: "ArrowRight", W: "ArrowLeft", S: "ArrowDown", N: "ArrowUp" };

/** Walks the board's focus to the tile with the arrow keys, then presses Enter. */
function walkTo(page: LessonPage, tile: Tile): void {
  if (!page.board.element.contains(document.activeElement)) page.board.focus();
  for (let steps = 0; steps < 30; steps += 1) {
    const at = (document.activeElement?.getAttribute("data-tile") ?? "") as string;
    const here = tileOf(at);
    if (here.x === tile.x && here.y === tile.y) {
      key(document.activeElement, "Enter");
      return;
    }
    const way = tile.x > here.x ? "E" : tile.x < here.x ? "W" : tile.y > here.y ? "S" : "N";
    key(document.activeElement, ARROWS[way]);
  }
  throw new Error(`The focus never reached ${tileName(tile)}.`);
}

const KEYBOARD: PageInput = {
  tile: walkTo,
  press: (_page, button) => {
    // In the tab order, then pressed as a browser presses it: Enter, then the click it fires.
    expect(isShown(button) && !button.disabled && button.tabIndex >= 0).toBe(true);
    button.focus();
    expect(document.activeElement).toBe(button);
    key(button, "Enter");
    click(button);
  },
  attackMode: () => key(document.activeElement, "a"),
  strike: () => key(document.activeElement, "a"),
};

/** Meets the current step's goal as a player with this input would. */
function play(page: LessonPage, input: PageInput): void {
  meet(page.run, {
    tile: (tile) => input.tile(page, tile),
    attackMode: () => input.attackMode(page),
    strike: (at) => input.strike(page, at),
    face: (facing) => input.press(page, panelButton(page, new RegExp(`^${facing}: face`))),
    pass: () => input.press(page, panelButton(page, /^End turn$/)),
  });
}

async function finishWith(input: PageInput): Promise<void> {
  for (const lesson of LESSONS) {
    const page = lessonPage(lesson);
    for (let left = 20; page.run.phase !== "done"; left -= 1) {
      if (left === 0) throw new Error(`${lesson.id} is stuck at step ${page.run.step + 1}.`);
      play(page, input);
      await page.replies();
    }
    expect(page.run.hints, lesson.id).toBe(0);
    expect(text(".lesson-count")).toBe("Lesson complete");
  }
}

describe("lesson view", () => {
  it("lesson view: the section shows the lesson's place, the step count, and the step", () => {
    lessonPage(MOVING);
    const section = find(document, "#lesson");
    expect(isShown(section)).toBe(true);
    expect(text("#lesson h2")).toBe("Lesson 1 of 3: Moving and facing");
    expect(text(".lesson-count")).toBe("Step 1 of 4");
    expect(text("#lesson-say")).toBe(MOVING.steps[0]?.say);
    expect(find<HTMLElement>(document, "main").dataset["lesson"]).toBe("moving");
    expect(section.getAttribute("aria-labelledby")).toBe("lesson-heading");
  });

  it("lesson view: the announcer reads the lesson, then each new step after the log lines, and each hint", () => {
    const page = lessonPage(MOVING);
    const [first, second, third] = MOVING.steps;
    expect(page.announcer.textContent).toBe(
      `South to move. Lesson 1 of 3: Moving and facing. Step 1 of 4. ${first?.say}`,
    );
    meet(page.run);
    page.draw();
    expect(page.announcer.textContent).toBe(`Step 2 of 4. ${second?.say}`);
    meet(page.run);
    page.draw();
    expect(page.announcer.textContent).toBe(
      `South Vanguard moves from f9 to f6. Step 3 of 4. ${third?.say}`,
    );
    page.act((match) => match.face("E"));
    expect(page.announcer.textContent).toBe(`Hint: ${third?.hint}`);
  });

  it("lesson view: the board is described by the step", () => {
    const page = lessonPage(ATTACKING);
    expect(page.board.element.getAttribute("role")).toBe("grid");
    expect(page.board.element.getAttribute("aria-describedby")).toBe("lesson-say");
    expect(text("#lesson-say")).toBe(ATTACKING.steps[0]?.say);
    meet(page.run);
    page.draw();
    expect(text("#lesson-say")).toBe(ATTACKING.steps[1]?.say);
  });

  it("lesson view: each lesson can be finished with the mouse", async () => {
    await finishWith(MOUSE);
  });

  it("lesson view: each lesson can be finished by touch", async () => {
    await finishWith(TOUCH);
  });

  it("lesson view: each lesson can be finished from the keyboard alone", async () => {
    await finishWith(KEYBOARD);
  });

  it("lesson view: a hint is marked by the word Hint, not by color alone", () => {
    const page = lessonPage(MOVING);
    const hint = find(document, ".lesson-hint");
    expect(isShown(hint)).toBe(false);
    page.act((match) => match.endTurn());
    expect(isShown(hint)).toBe(true);
    expect(hint.textContent).toBe(`Hint: ${MOVING.steps[0]?.hint}`);
    expect(hint.querySelector("strong")?.textContent).toBe("Hint:");
    meet(page.run);
    page.draw();
    expect(isShown(hint)).toBe(false);
  });

  it("lesson view: at the end it says Lesson complete, focuses Next lesson, and the list will show Done", async () => {
    const storage = memory();
    const page = lessonPage(MOVING, storage);
    await finishByGoals(page.run, page.draw);
    expect(text(".lesson-count")).toBe("Lesson complete");
    expect(text("#lesson-say")).toBe(MOVING.done);
    const next = document.activeElement as HTMLAnchorElement;
    expect([next.textContent, next.getAttribute("href")]).toEqual([
      "Next lesson: Attacking",
      "/play.html?lesson=attacking",
    ]);
    expect(page.heard.at(-1)?.endsWith(`Lesson complete. ${MOVING.done}`)).toBe(true);
    expect(page.heard.filter((said) => said.includes("Lesson complete."))).toHaveLength(1);
    expect(isShown(find(document, ".more"))).toBe(true);
    expect(loadLearning(storage).done).toEqual(["moving"]);
  });

  it("lesson view: the last lesson ends with Play the computer", async () => {
    const page = lessonPage(BLOCKING);
    await finishByGoals(page.run, page.draw);
    const next = find<HTMLAnchorElement>(document, ".next");
    expect(document.activeElement).toBe(next);
    expect([next.textContent, next.getAttribute("href")]).toEqual([
      "Play the computer",
      "/play.html",
    ]);
  });

  it("lesson view: Start over sets the lesson up again at step 1 and says so", () => {
    const page = lessonPage(MOVING);
    meet(page.run);
    page.draw();
    meet(page.run);
    page.draw();
    expect(page.run.step).toBe(2);
    click(find(document, ".restart"));
    expect(page.run.step).toBe(0);
    expect(page.run.match.state).toEqual(position(MOVING.pieces, "south"));
    expect(text(".lesson-count")).toBe("Step 1 of 4");
    expect(page.announcer.textContent).toBe(
      `South to move. Starting over. Step 1 of 4. ${MOVING.steps[0]?.say}`,
    );
  });

  it("lesson view: Read more opens How to play at the lesson's part, holding the focus, and a modified click is left to the browser", async () => {
    const page = lessonPage(MOVING);
    await finishByGoals(page.run, page.draw);
    const more = find<HTMLAnchorElement>(document, ".more");
    expect([more.textContent, more.getAttribute("href")]).toEqual([
      "Read more in How to play: Moving",
      "/rules.html#moving",
    ]);
    const modified = new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
    more.dispatchEvent(modified);
    expect(modified.defaultPrevented).toBe(false);
    expect(page.openRules).not.toHaveBeenCalled();
    // Review: the dialog returns the focus to what had it when it opened, so Read more takes it
    // first, as Safari doesn't on a click.
    const opener: (Element | null)[] = [];
    page.openRules.mockImplementation(() => opener.push(document.activeElement));
    expect(document.activeElement).not.toBe(more);
    const plain = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    more.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(true);
    expect(page.openRules).toHaveBeenCalledWith("moving");
    expect(opener).toEqual([more]);
  });

  it("lesson view: the play page in a lesson passes axe-core", async () => {
    const page = lessonPage(ATTACKING);
    page.act((match) => match.endTurn());
    expect(isShown(find(document, ".lesson-hint"))).toBe(true);
    // jsdom lays nothing out, so contrast is checked from the colour tokens in contrast.test.ts.
    const results = await axe.run(document, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map(({ id, nodes }) => `${id}: ${nodes.length}`)).toEqual([]);
  });
});
