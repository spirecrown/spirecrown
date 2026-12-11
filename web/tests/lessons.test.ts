// The lessons as data: every unit and tile they name is where they say, every reply follows a
// step that ends South's turn, and every number in their words is the engine's.
import { apply, forecast, hitChance, damage, UNITS } from "@spirecrown/engine";
import { describe, expect, it } from "vitest";
import { position, tileOf, unitAt } from "../src/diagram";
import { LESSON_DRAW } from "../src/lesson";
import type { Lesson } from "../src/lesson";
import { LESSONS } from "../src/lessons";
import { parseTile } from "../src/notation";
import { builtPage } from "./dom-helpers";
import { expectSpirecrownNames } from "./helpers";
import { lesson } from "./lesson-helpers";

const rules = builtPage("rules.html");

/** Every word a lesson shows, in one string. */
function wordsOf({ title, about, steps, done, more }: Lesson): string {
  return [title, about, ...steps.flatMap(({ say, hint }) => [say, hint]), done, more.name].join(
    " ",
  );
}

/** The step's words, by its number from 1. */
function say(taught: Lesson, step: number): string {
  return taught.steps[step - 1]?.say ?? "";
}

describe("lessons", () => {
  it("lessons: ids are unique slugs, and each lesson has a title, an about line, steps, words, hints, and a done line", () => {
    const ids = LESSONS.map(({ id }) => id);
    expect(ids).toEqual(["moving", "attacking", "blocking"]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const each of LESSONS) {
      expect(each.id).toMatch(/^[a-z-]+$/);
      for (const field of [each.title, each.about, each.done, each.more.part, each.more.name]) {
        expect(field.trim(), each.id).not.toBe("");
      }
      expect(each.steps.length).toBeGreaterThan(0);
      for (const step of each.steps) {
        expect(step.say.trim()).not.toBe("");
        expect(step.hint.trim()).not.toBe("");
      }
    }
  });

  it("lessons: every unit a goal names is South's and starts on that tile, and every reply's unit is North's", () => {
    for (const each of LESSONS) {
      const start = position(each.pieces, "south");
      for (const { goal, reply = [] } of each.steps) {
        if (goal.kind !== "pass") expect(unitAt(start, goal.unit).side, each.id).toBe("south");
        for (const { unit } of reply) expect(unitAt(start, unit).side, each.id).toBe("north");
      }
    }
  });

  it("lessons: every tile named is on the board", () => {
    for (const each of LESSONS) {
      const tiles = each.pieces.map(({ tile }) => tile);
      for (const { goal, reply = [] } of each.steps) {
        if (goal.kind !== "pass") tiles.push(goal.unit);
        if (goal.kind === "move") tiles.push(...goal.to);
        if (goal.kind === "aim" || goal.kind === "attack") tiles.push(goal.at);
        for (const answer of reply) {
          tiles.push(answer.unit);
          if (answer.kind === "move") tiles.push(answer.to);
          if (answer.kind === "attack") tiles.push(answer.at);
        }
      }
      for (const tile of tiles) expect(parseTile(tile), `${each.id} ${tile}`).not.toBeNull();
    }
  });

  it("lessons: every reply follows a step whose command ends South's turn", () => {
    for (const each of LESSONS) {
      for (const { goal, reply } of each.steps) {
        if (reply) expect(["pass", "face"], each.id).toContain(goal.kind);
      }
    }
  });

  it("lessons: the numbers in the words are the engine's", () => {
    const moving = lesson("moving");
    expect(say(moving, 2)).toContain(`Its Movement is ${UNITS.knight.movement}:`);

    const attacking = lesson("attacking");
    const start = position(attacking.pieces, "south");
    const vanguard = unitAt(start, "e9").id;
    const mender = unitAt(start, "f7");
    for (const to of ["f8", "e7"]) {
      const moved = apply(start, { type: "move", unit: vanguard, to: tileOf(to) }).state;
      const [preview] = forecast(moved, vanguard, tileOf("f7"));
      expect(say(attacking, 3)).toContain(
        `a ${preview?.chance}% chance and ${preview?.damage} damage`,
      );
    }
    expect(say(attacking, 3)).toContain(`Block is ${UNITS.cleric.blocking}%`);
    // The strike leaves the Mender standing and South still to move.
    const moved = apply(start, { type: "move", unit: vanguard, to: tileOf("f8") }).state;
    const struck = apply(
      moved,
      { type: "attack", unit: vanguard, target: tileOf("f7") },
      () => LESSON_DRAW,
    ).state;
    expect(unitAt(struck, "f7").hp).toBeGreaterThan(0);
    expect(unitAt(struck, "f7").id).toBe(mender.id);
    expect(struck.toMove).toBe("south");

    const blocking = lesson("blocking");
    const front = position(blocking.pieces, "south");
    const target = unitAt(front, "f6").id;
    const from = (tile: string) => {
      const attacker = unitAt(front, tile).id;
      return { chance: hitChance(front, attacker, target), dealt: damage(front, attacker, target) };
    };
    const block = UNITS.knight.blocking;
    expect(say(blocking, 2)).toContain(`blocks ${block} times in 100`);
    expect(say(blocking, 2)).toContain(`a ${from("f7").chance}% chance`);
    expect(say(blocking, 3)).toContain(`to ${block / 2} in 100: a ${from("e6").chance}% chance`);
    expect(say(blocking, 4)).toContain(`a ${from("f5").chance}% chance`);
    const dealt = new Set(["f7", "e6", "f5"].map((tile) => from(tile).dealt));
    expect([...dealt]).toHaveLength(1);
    expect(say(blocking, 4)).toContain(`The damage, ${[...dealt][0]}, is the same`);
  });

  it("lessons: units go by Spirecrown's names, never the original's", () => {
    expectSpirecrownNames(LESSONS.map(wordsOf).join(" "));
  });

  it("lessons: hints cite no rule and are not refusals", () => {
    for (const { hint } of LESSONS.flatMap(({ steps }) => steps)) {
      expect(hint).not.toMatch(/rule \d/i);
      expect(hint).not.toMatch(/^Can't/);
    }
  });

  it("lessons: every How to play part a lesson points to exists", () => {
    for (const { more } of LESSONS) {
      const heading = rules.getElementById(more.part);
      expect(heading?.tagName, more.part).toMatch(/^H[23]$/);
      expect(heading?.textContent?.trim()).toBe(more.name);
    }
  });
});
