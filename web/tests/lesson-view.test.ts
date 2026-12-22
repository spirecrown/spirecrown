// @vitest-environment jsdom
//
// The play page in a lesson: the lesson section and what the announcer reads, each drill
// finished with the mouse, by touch, and from the keyboard alone, the end, Start over, Read more,
// the first game's team form and its end, and axe-core.
import { movableTiles, unitIn, UNITS } from "@spirecrown/engine";
import type { Tile, UnitType } from "@spirecrown/engine";
import axe from "axe-core";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { position, tileOf } from "../src/diagram";
import { find } from "../src/dom";
import { loadLearning } from "../src/learn-store";
import type { Match } from "../src/match";
import { SPECIAL_NAMES, STATS, UNIT_NAMES } from "../src/names";
import { tileName } from "../src/notation";
import { unitHref, wireUnitGuide } from "../src/unit-links";
import { isShown, stubScroll } from "./dom-helpers";
import { memory } from "./helpers";
import {
  DRILLS,
  drill,
  finishByGoals,
  lessonPage,
  meet,
  practice,
  practicePage,
} from "./lesson-helpers";
import type { LessonPage, PracticePage } from "./lesson-helpers";

const [MOVING, ATTACKING] = [drill("moving"), drill("attacking")];
const FIRST_GAME = practice("first-game");

afterEach(() => {
  vi.restoreAllMocks();
});

const text = (selector: string) =>
  find(document, selector).textContent?.replace(/\s+/g, " ").trim();

/** How a player gives the page a tile, a button, and the attack. */
interface PageInput {
  tile(page: LessonPage, tile: Tile): void;
  /** Presses a panel button: End turn, a direction, or a special attack. */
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

function panelButton(page: Pick<LessonPage, "panel">, words: RegExp): HTMLButtonElement {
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
function walkTo(page: Pick<LessonPage, "board">, tile: Tile): void {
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

/** A control in the tab order, pressed as a browser presses it: the key, then the click it fires. */
function pressByKey(control: HTMLButtonElement | HTMLInputElement, name: "Enter" | " "): void {
  expect(isShown(control) && !control.disabled && control.tabIndex >= 0).toBe(true);
  control.focus();
  expect(document.activeElement).toBe(control);
  key(control, name);
  click(control);
}

const KEYBOARD: PageInput = {
  tile: walkTo,
  press: (_page, button) => pressByKey(button, "Enter"),
  attackMode: () => key(document.activeElement, "a"),
  strike: () => key(document.activeElement, "a"),
};

/** Meets the current step's goal as a player with this input would. */
function play(page: LessonPage, input: PageInput): void {
  const { match } = page.run;
  meet(page.run, {
    tile: (tile) => input.tile(page, tile),
    attackMode: () => input.attackMode(page),
    strike: (at) => input.strike(page, at),
    face: (facing) => input.press(page, panelButton(page, new RegExp(`^${facing}: face`))),
    special: () => {
      const { type } = unitIn(match.state, match.view().selected) ?? {};
      input.press(page, panelButton(page, new RegExp(`^${type && SPECIAL_NAMES[type]}$`)));
    },
    pass: () => input.press(page, panelButton(page, /^End turn$/)),
  });
}

async function finishWith(input: PageInput): Promise<void> {
  for (const lesson of DRILLS) {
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
    expect(text("#lesson h2")).toBe("Lesson 1 of 10: Moving and facing");
    expect(text(".lesson-count")).toBe("Step 1 of 4");
    expect(text("#lesson-say")).toBe(MOVING.steps[0]?.say);
    expect(find<HTMLElement>(document, "main").dataset["lesson"]).toBe("moving");
    expect(section.getAttribute("aria-labelledby")).toBe("lesson-heading");
  });

  it("lesson view: the announcer reads the lesson, then each new step after the log lines, and each hint", () => {
    const page = lessonPage(MOVING);
    const [first, second, third] = MOVING.steps;
    expect(page.announcer.textContent).toBe(
      `South to move. Lesson 1 of 10: Moving and facing. Step 1 of 4. ${first?.say}`,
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

  // Every drill played through takes some seconds, the keyboard's most, close to vitest's 5 on a
  // busy machine.
  const DRILLS_MS = 30_000;

  it(
    "lesson view: each drill can be finished with the mouse",
    async () => {
      await finishWith(MOUSE);
    },
    DRILLS_MS,
  );

  it(
    "lesson view: each drill can be finished by touch",
    async () => {
      await finishWith(TOUCH);
    },
    DRILLS_MS,
  );

  it(
    "lesson view: each drill can be finished from the keyboard alone",
    async () => {
      await finishWith(KEYBOARD);
    },
    DRILLS_MS,
  );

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
      "/play?lesson=attacking",
    ]);
    expect(page.heard.at(-1)?.endsWith(`Lesson complete. ${MOVING.done}`)).toBe(true);
    expect(page.heard.filter((said) => said.includes("Lesson complete."))).toHaveLength(1);
    expect(isShown(find(document, ".more"))).toBe(true);
    expect(loadLearning(storage).done).toEqual(["moving"]);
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

  // Tutorial plan, "Rows in flight", aim-explainer: "once its "Why?" disclosure exists, lesson 3's
  // step 2 gains "Open Why? under the chance to see it worked out.", with its test."
  it("lesson view: blocking's step 2 points to Why?, which is shown under the chance with the block worked out", () => {
    const page = lessonPage(drill("blocking"));
    meet(page.run);
    page.draw();
    expect(text("#lesson-say")).toContain(
      "20% chance. Open Why? under the chance to see it worked out.",
    );
    const why = find<HTMLDetailsElement>(document, "details.why");
    expect(isShown(why)).toBe(true);
    expect(find(document, "ul.previews").compareDocumentPosition(why)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect([...why.querySelectorAll("li")].map((step) => step.textContent)).toContain(
      `Chance to block: ${UNITS.knight.blocking}%. Chance to hit: 20%.`,
    );
  });

  it("lesson view: Read more opens How to play at the lesson's part, holding the focus, and a modified click is left to the browser", async () => {
    const page = lessonPage(MOVING);
    await finishByGoals(page.run, page.draw);
    expect(text(".more")).toBe("Read more in How to play: Moving");
    const more = find<HTMLAnchorElement>(document, ".more a");
    expect([more.textContent, more.getAttribute("href")]).toEqual(["Moving", "/rules#moving"]);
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

  it("lesson view: Read more for the specials links each unit to its guide", async () => {
    stubScroll();
    const page = lessonPage(drill("specials"));
    wireUnitGuide(document);
    await finishByGoals(page.run, page.draw);
    expect(text(".more")).toBe("Read more in Units: Thornkeeper, Shade, and Mire Titan");
    const links = [...document.querySelectorAll<HTMLAnchorElement>(".more a[data-unit]")];
    const types: UnitType[] = ["furgon", "assassin", "mud-golem"];
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual(
      types.map((type) => [UNIT_NAMES[type].name, unitHref(type)]),
    );
    click(links[1] as HTMLAnchorElement);
    await vi.waitFor(() => expect(text("#unit-guide-heading")).toBe("Shade"));
    expect(document.querySelector<HTMLDialogElement>("dialog#unit-guide")?.open).toBe(true);
    expect(page.openRules).not.toHaveBeenCalled();
  });

  it("lesson view: a lesson won says so before its summary, and the result dialog stays shut", async () => {
    const ending = drill("ending");
    const page = lessonPage(ending);
    await finishByGoals(page.run, page.draw);
    expect(page.run.match.log.at(-1)).toBe(
      "South wins: every North unit that could move is destroyed or paralyzed.",
    );
    expect(text("#lesson-say")).toBe(`You won. ${ending.done}`);
    expect(page.heard.at(-1)?.endsWith(`Lesson complete. You won. ${ending.done}`)).toBe(true);
    expect(page.panel.dialog.open).toBe(false);
    expect(document.activeElement?.textContent).toBe("Next lesson: Your first game");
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

/** The team form's checkbox for the unit type. */
function box(type: UnitType): HTMLInputElement {
  return find<HTMLInputElement>(document, `.team-choices input[value="${type}"]`);
}

function startTheGame(): HTMLButtonElement {
  return find<HTMLButtonElement>(document, ".lesson-team button[type=submit]");
}

/** Checks the boxes and presses Start the game with the mouse. */
function chooseTeam(types: UnitType[]): void {
  for (const type of types) if (!box(type).checked) click(box(type));
  click(startTheGame());
}

const TEAM: UnitType[] = ["knight", "assassin", "scout", "cleric"];

/** Plays passes until the game is a draw: South from the panel, North as the computer would. */
function drawByPasses(page: PracticePage): void {
  const match = page.run.match as Match;
  while (!match.state.result) {
    if (match.state.toMove === "south") click(panelButton(page, /^End turn$/));
    else page.act((current) => current.play({ type: "pass" }));
  }
}

describe("lesson view: the first game", () => {
  it("lesson view: the first game shows the team form, named by its legend, and hides the board, panel, and log", () => {
    practicePage(FIRST_GAME);
    const main = find<HTMLElement>(document, "main");
    expect(main.hasAttribute("data-choosing")).toBe(true);
    expect(text("#lesson h2")).toBe("Lesson 10 of 10: Your first game");
    expect(text(".lesson-count")).toBe("Choose your team");
    expect(text("#lesson-say")).toBe(FIRST_GAME.game.team);
    expect(document.activeElement).toBe(find(document, "#lesson h2"));
    const fieldset = find<HTMLFieldSetElement>(document, ".lesson-team fieldset");
    expect(isShown(fieldset)).toBe(true);
    expect(fieldset.firstElementChild?.tagName).toBe("LEGEND");
    expect(text(".lesson-team legend")).toBe("Choose 4 units for your team");
    const items = [...document.querySelectorAll(".team-choices li")];
    expect(items.map((item) => item.querySelector("label")?.textContent?.trim())).toEqual(
      FIRST_GAME.game.offer.map((type) => UNIT_NAMES[type].name),
    );
    for (const [index, type] of FIRST_GAME.game.offer.entries()) {
      const item = items[index] as Element;
      const checkbox = item.querySelector<HTMLInputElement>("label > input[type=checkbox]");
      expect(checkbox?.checked).toBe(false);
      const numbers = document.getElementById(checkbox?.getAttribute("aria-describedby") ?? "");
      expect(numbers?.textContent).toBe(
        STATS.map(({ name, text: written }) => `${name} ${written(UNITS[type])}`).join(" · "),
      );
      const about = item.querySelector("a[data-unit]");
      expect([about?.textContent, about?.getAttribute("href")]).toEqual([
        `About the ${UNIT_NAMES[type].name}`,
        unitHref(type),
      ]);
    }
    expect(text(".team-choices li:first-child .team-numbers")).toBe(
      "Hit points 50 · Power 22 · Armor 25 · Block 80% · Movement 3 · Recovery 1",
    );
    expect(isShown(startTheGame())).toBe(true);
    // The board, the panel, and the log leave the page, and the accessibility tree, while choosing.
    const css = readFileSync(`${import.meta.dirname}/../src/play.css`, "utf8");
    expect(css).toMatch(
      /\.play-main\[data-choosing\] :is\(#board, #panel, \.log-wrap\) \{\s*display: none;/,
    );
  });

  it("lesson view: a team of the wrong size says how many are chosen, and starts nothing", () => {
    const page = practicePage(FIRST_GAME);
    const error = find(document, "#team-error");
    expect(isShown(error)).toBe(false);
    chooseTeam(["knight", "scout"]);
    expect(page.run.match).toBeNull();
    expect(isShown(error)).toBe(true);
    expect(error.textContent).toBe("Choose 4 units to start; you have chosen 2.");
    expect(find(document, ".lesson-team fieldset").getAttribute("aria-describedby")).toBe(
      "team-error",
    );
    expect(page.announcer.textContent).toBe("Choose 4 units to start; you have chosen 2.");
    chooseTeam(["knight", "scout", "cleric", "assassin", "pyromancer"]);
    expect(error.textContent).toBe("Choose 4 units to start; you have chosen 5.");
    expect(page.run.phase).toBe("team");
    expect(find<HTMLElement>(document, "main").hasAttribute("data-choosing")).toBe(true);
  });

  it("lesson view: four chosen starts the game, reads its words, and focuses the board", () => {
    const page = practicePage(FIRST_GAME);
    chooseTeam(["knight", "scout"]);
    click(box("assassin"));
    click(box("cleric"));
    click(startTheGame());
    expect(page.run.phase).toBe("game");
    expect(find<HTMLElement>(document, "main").hasAttribute("data-choosing")).toBe(false);
    expect(isShown(find(document, ".lesson-team"))).toBe(false);
    expect(isShown(find(document, "#team-error"))).toBe(false);
    expect(text(".lesson-count")).toBe("Your game");
    expect(text("#lesson-say")).toBe(FIRST_GAME.game.play);
    expect(page.announcer.textContent).toBe(`South to move. Your game. ${FIRST_GAME.game.play}`);
    expect(page.board.element.contains(document.activeElement)).toBe(true);
    // No clock, no surrender.
    expect(isShown(page.panel.element.querySelector(".clock"))).toBe(false);
    expect(isShown(page.panel.element.querySelector(".hold"))).toBe(false);
  });

  it("lesson view: the first game's end says the result, marks the lesson done, and focuses Build a team", () => {
    const storage = memory();
    const page = practicePage(FIRST_GAME, storage);
    chooseTeam(TEAM);
    drawByPasses(page);
    expect(text(".lesson-count")).toBe("Lesson complete");
    expect(text("#lesson-say")).toBe(`The game was a draw. ${FIRST_GAME.done}`);
    expect(
      page.heard.at(-1)?.endsWith(`Lesson complete. The game was a draw. ${FIRST_GAME.done}`),
    ).toBe(true);
    expect(page.panel.dialog.open).toBe(false);
    expect(loadLearning(storage).done).toEqual(["first-game"]);
    const next = document.activeElement as HTMLAnchorElement;
    expect([next.textContent, next.getAttribute("href")]).toEqual(["Build a team", "/team"]);
    expect(text(".more")).toBe("Read more in How to play: Your team");
    expect(find(document, ".more a").getAttribute("href")).toBe("/rules#team");

    const lost = practicePage(FIRST_GAME, memory());
    chooseTeam(TEAM);
    lost.act((match) => match.play({ type: "surrender", side: "south" }));
    expect(text("#lesson-say")).toBe(
      `North won this time. Start over to try again. ${FIRST_GAME.done}`,
    );

    const won = practicePage(FIRST_GAME, memory());
    chooseTeam(TEAM);
    won.act((match) => match.play({ type: "surrender", side: "north" }));
    expect(text("#lesson-say")).toBe(`You won your first game. ${FIRST_GAME.done}`);
  });

  it("lesson view: the first game's computer plays on Beginner until the game ends", async () => {
    const page = practicePage(FIRST_GAME);
    chooseTeam(TEAM);
    for (let turns = 0; !page.run.match?.state.result; turns += 1) {
      if (turns === 200) throw new Error("The game never ended.");
      click(panelButton(page, /^End turn$/));
      await page.replies();
    }
    expect(page.run.phase).toBe("done");
    expect(page.run.match?.log).not.toContain(
      "The computer could not choose a command, so it passes.",
    );
  });

  it("lesson view: the first game can be played from the keyboard alone", () => {
    const page = practicePage(FIRST_GAME);
    for (const type of TEAM) pressByKey(box(type), " ");
    expect(TEAM.every((type) => box(type).checked)).toBe(true);
    pressByKey(startTheGame(), "Enter");
    expect(page.run.phase).toBe("game");
    const match = page.run.match as Match;
    const vanguard = match.state.units.find(
      ({ side, type }) => side === "south" && type === "knight",
    );
    if (!vanguard) throw new Error("no Vanguard");
    const [to] = movableTiles(match.state, vanguard.id);
    walkTo(page, vanguard);
    walkTo(page, to as Tile);
    const moved = match.state.units.find(({ id }) => id === vanguard.id);
    expect(tileName(moved as Tile)).toBe(tileName(to as Tile));
  });

  it("lesson view: Start over in the first game goes back to the team with the last choice checked", () => {
    const page = practicePage(FIRST_GAME);
    chooseTeam(TEAM);
    click(find(document, ".restart"));
    expect(page.run.phase).toBe("team");
    expect(page.run.match).toBeNull();
    expect(find<HTMLElement>(document, "main").hasAttribute("data-choosing")).toBe(true);
    expect(text(".lesson-count")).toBe("Choose your team");
    expect(FIRST_GAME.game.offer.filter((type) => box(type).checked)).toEqual(
      FIRST_GAME.game.offer.filter((type) => TEAM.includes(type)),
    );
    expect(document.activeElement).toBe(find(document, "#lesson h2"));
  });

  it("lesson view: the team form passes axe-core, with and without its error shown", async () => {
    practicePage(FIRST_GAME);
    const check = async () => {
      const results = await axe.run(document, { rules: { "color-contrast": { enabled: false } } });
      expect(results.violations.map(({ id, nodes }) => `${id}: ${nodes.length}`)).toEqual([]);
    };
    await check();
    chooseTeam(["knight"]);
    expect(isShown(find(document, "#team-error"))).toBe(true);
    await check();
  });
});
