// The lessons as data: every unit and tile they name is where they say, every reply follows a
// step that ends South's turn, and every number in their words is the engine's.
import {
  apply,
  attackableTiles,
  attackArea,
  canSpecial,
  createGame,
  damage,
  distance,
  forecast,
  formationTiles,
  hitChance,
  TEAM_PLACES,
  TRAITS,
  UNITS,
  validateTeam,
} from "@spirecrown/engine";
import type { GameEvent, GameState, Tile } from "@spirecrown/engine";
import { describe, expect, it } from "vitest";
import { position, tileOf, unitAt } from "../src/diagram";
import { LESSON_DRAW, LessonRun, PracticeRun } from "../src/lesson";
import type { Drill, Lesson } from "../src/lesson";
import { LESSONS } from "../src/lessons";
import { UNIT_NAMES } from "../src/names";
import { parseTile, tileName } from "../src/notation";
import { CODE_TYPES } from "../src/team-code";
import { builtPage } from "./dom-helpers";
import { expectSpirecrownNames, unitOf } from "./helpers";
import { DRILLS, drill, idOf, isDrill, meet, practice, replies } from "./lesson-helpers";

const rules = builtPage("rules.html");

/** Every word a lesson shows, in one string. */
function wordsOf(lesson: Lesson): string {
  const { title, about, done, more } = lesson;
  const shown = isDrill(lesson)
    ? lesson.steps.flatMap(({ say, hint }) => [say, hint])
    : [lesson.game.team, lesson.game.play];
  const read = "part" in more ? [more.name] : more.units.map((type) => UNIT_NAMES[type].name);
  return [title, about, ...shown, done, ...read].join(" ");
}

/** The step's words, by its number from 1. */
function say(taught: Drill, step: number): string {
  return taught.steps[step - 1]?.say ?? "";
}

/** The drill played through North's replies up to the start of the step numbered from 1. */
async function at(taught: Drill, step: number): Promise<LessonRun> {
  const run = new LessonRun(taught);
  while (run.step < step - 1) {
    meet(run);
    run.update();
    await replies(run);
    run.update();
  }
  return run;
}

/** The unit, named by its starting tile, as it stands in the run now. */
function now(run: LessonRun, unit: string) {
  return unitOf(run.match.state, idOf(run, unit));
}

/** The damage of each hit among the events, by the tile the unit hit stood on. */
function hits(before: GameState, events: GameEvent[]): Map<string, number> {
  return new Map(
    events.flatMap((event) =>
      event.type === "hit" ? [[tileName(unitOf(before, event.unit)), event.damage]] : [],
    ),
  );
}

/** The largest distance from the unit to a tile it can aim at. */
function reach(state: GameState, unit: string): number {
  const from = unitOf(state, unit);
  return Math.max(...attackableTiles(state, unit).map((tile: Tile) => distance(from, tile)));
}

/** "the A, the B, and the C", or "A, B, and C". */
function listed(names: string[], article = ""): string {
  const each = names.map((name) => `${article}${name}`);
  return new Intl.ListFormat("en", { type: "conjunction" }).format(each);
}

describe("lessons", () => {
  it("lessons: ids are unique slugs, and each lesson has a title, an about line, its words, and a done line", () => {
    const ids = LESSONS.map(({ id }) => id);
    expect(ids).toEqual([
      "moving",
      "attacking",
      "blocking",
      "recovery",
      "opening",
      "focus",
      "poison",
      "specials",
      "ending",
      "first-game",
    ]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const each of LESSONS) {
      expect(each.id).toMatch(/^[a-z-]+$/);
      for (const field of [each.title, each.about, each.done]) {
        expect(field.trim(), each.id).not.toBe("");
      }
      if (isDrill(each)) {
        expect(each.steps.length).toBeGreaterThanOrEqual(3);
        expect(each.steps.length).toBeLessThanOrEqual(5);
        for (const step of each.steps) {
          expect(step.say.trim()).not.toBe("");
          expect(step.hint.trim()).not.toBe("");
        }
      } else {
        expect(each.game.team.trim()).not.toBe("");
        expect(each.game.play.trim()).not.toBe("");
      }
    }
    // Only the last lesson is a practice game.
    expect(LESSONS.filter((each) => !isDrill(each)).map(({ id }) => id)).toEqual(["first-game"]);
  });

  it("lessons: every unit a goal names is South's and starts on that tile, and every reply's unit is North's", () => {
    for (const each of DRILLS) {
      const start = position(each.pieces, "south");
      for (const { goal, reply = [] } of each.steps) {
        if (goal.kind !== "pass") expect(unitAt(start, goal.unit).side, each.id).toBe("south");
        for (const { unit } of reply) expect(unitAt(start, unit).side, each.id).toBe("north");
      }
    }
  });

  it("lessons: every tile named is on the board", () => {
    for (const each of DRILLS) {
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

  it("lessons: every reply follows a step whose command ends South's turn", async () => {
    for (const each of DRILLS) {
      const run = new LessonRun(each);
      while (run.phase !== "done") {
        const { reply } = each.steps[run.step] ?? {};
        meet(run);
        if (reply) {
          expect(run.phase, `${each.id} step ${run.step}`).toBe("reply");
          expect(run.match.state.toMove).toBe("north");
        }
        run.update();
        await replies(run);
        run.update();
      }
    }
  });

  it("lessons: a practice offers only real unit types, chooses fewer than it offers, and has a tile for each choice", () => {
    for (const each of LESSONS) {
      if (isDrill(each)) continue;
      const { offer, choose, tiles, north } = each.game;
      for (const type of offer) expect(UNITS[type], type).toBeDefined();
      expect(new Set(offer).size).toBe(offer.length);
      expect(choose).toBeLessThan(offer.length);
      expect(tiles).toHaveLength(choose);
      for (const tile of [...tiles, ...north.map(({ tile }) => tile)]) {
        expect(parseTile(tile), tile).not.toBeNull();
      }
      expect(validateTeam(north.map(({ type, tile }) => ({ type, ...tileOf(tile) })))).toEqual([]);
    }
  });

  it("lessons: the numbers in the words are the engine's", () => {
    const moving = drill("moving");
    expect(say(moving, 2)).toContain(`Its Movement is ${UNITS.knight.movement}:`);

    const attacking = drill("attacking");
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

    const blocking = drill("blocking");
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

  it("lessons: the recovery lesson's numbers are the engine's", async () => {
    const recovery = drill("recovery");
    const first = await at(recovery, 1);
    const { state } = first.match;
    const [fire] = forecast(state, idOf(first, "d8"), tileOf("e6"));
    expect(fire?.chance).toBe(100);
    const struck = apply(
      state,
      { type: "attack", unit: idOf(first, "d8"), target: tileOf("e6") },
      () => LESSON_DRAW,
    );
    expect(say(recovery, 2)).toContain(`hit for ${hits(state, struck.events).get("e6")}.`);
    expect(UNITS.pyromancer.attack).toBe("unblockable");
    expect(say(recovery, 1)).toContain("Fire can't be blocked.");
    expect(say(recovery, 1)).toContain(`Your Vanguard on f8 shows ${now(first, "f8").wait},`);

    const { recovery: fireRecovery } = UNITS.pyromancer;
    expect(say(recovery, 2)).toContain(`Recovery is ${fireRecovery}, so it will wait`);
    const third = await at(recovery, 3);
    expect(now(third, "d8").wait).toBe(Math.ceil(fireRecovery / 2));
    expect(say(recovery, 2)).toContain(`wait ${Math.ceil(fireRecovery / 2)} turns`);
    expect(say(recovery, 2)).toContain(`its full ${fireRecovery}.`);
    expect(say(recovery, 3)).toContain(
      `from ${now(first, "f8").wait} to ${now(third, "f8").wait}, and the Flamecaster took its wait of ${now(third, "d8").wait}.`,
    );

    const last = await at(recovery, 5);
    meet(last);
    expect(say(recovery, 5)).toContain(`its full Recovery of ${UNITS.knight.recovery}.`);
    expect(now(last, "f8").wait).toBe(UNITS.knight.recovery);
  });

  it("lessons: the opening lesson's numbers are the engine's", () => {
    const opening = drill("opening");
    const waiting = CODE_TYPES.filter((type) => TRAITS[type].opensWaiting);
    const names = waiting.map((type) => UNIT_NAMES[type].name);
    expect(waiting).toHaveLength(8);
    expect(say(opening, 1)).toContain("eight units start every game with a wait of 1");
    expect(opening.done).toContain(`The ${listed(names)} start each game waiting 1 turn.`);
    expect(TRAITS.scout.opensWaiting && TRAITS.pyromancer.opensWaiting).toBe(true);
    expect(TRAITS.knight.opensWaiting).toBe(false);
  });

  it("lessons: the opening lesson's waits are the ones a game starts with", () => {
    const { pieces } = drill("opening");
    const spots = formationTiles();
    const team = (side: "north" | "south") =>
      pieces
        .filter((piece) => piece.side === side)
        .map(({ type }, index) => ({ type, ...(spots[index] as Tile) }));
    const game = createGame({ north: team("north"), south: team("south"), first: "south" });
    for (const piece of pieces) {
      const started = game.units.find(
        ({ side, type }) => side === piece.side && type === piece.type,
      );
      expect(started?.wait, `${piece.side} ${piece.type}`).toBe(piece.wait ?? 0);
    }
  });

  it("lessons: the opening lesson's arrow is blocked, and the Longbow's shot hits", async () => {
    const opening = drill("opening");
    const third = await at(opening, 3);
    expect(third.match.log).toContain("South Vanguard at f7 blocks.");
    expect([now(third, "h9").wait, now(third, "d9").wait]).toEqual([0, 0]);
    expect(say(opening, 3)).toContain("your own waits counted down to 0");
  });

  it("lessons: the focus lesson's numbers are the engine's", () => {
    const focus = drill("focus");
    const start = position(focus.pieces, "south");
    expect(say(focus, 1)).toContain(`up to ${reach(start, unitAt(start, "f5").id)} tiles away`);
    const casters = CODE_TYPES.filter((type) => UNITS[type].attack === "focus");
    const names = casters.map((type) => UNIT_NAMES[type].name);
    expect(casters).toHaveLength(5);
    expect(focus.done).toContain(`Five units cast focus spells: ${listed(names, "the ")}.`);
  });

  it("lessons: the poison lesson's numbers are the engine's", async () => {
    const poison = drill("poison");
    const start = position(poison.pieces, "south");
    const moth = unitAt(start, "f4");
    expect(UNITS["poison-wisp"].teleports).toBe(true);
    expect(say(poison, 1)).toContain(`teleport up to ${UNITS["poison-wisp"].movement} tiles`);
    const area = attackArea(start, moth.id, moth);
    expect(area).toHaveLength(8);
    expect(Math.max(...area.map((tile) => distance(moth, tile)))).toBe(2);
    expect(area.every((tile) => tile.x === moth.x || tile.y === moth.y)).toBe(true);
    expect(say(poison, 1)).toContain("up to 2 tiles from it along its four straight lines");

    const second = await at(poison, 2);
    expect(now(second, "f8").hp).toBe(UNITS.scout.hp - 4 - 4);
    expect(say(poison, 2)).toContain("took 4 hit points when it landed and 4 more");
    const fourth = await at(poison, 4);
    expect(now(fourth, "f8").wait).toBe(Math.floor(UNITS.scout.recovery / 2));
    expect(say(poison, 3)).toContain(`it will wait ${now(fourth, "f8").wait} turn.`);
    const spire = unitAt(start, "d9").id;
    expect(say(poison, 4)).toContain(`up to ${reach(start, spire)} tiles away`);
  });

  it("lessons: the poison lesson's Barrier stops the blow from behind", async () => {
    const poison = drill("poison");
    const fourth = await at(poison, 4);
    const behind = forecast(fourth.match.state, idOf(fourth, "i7"), tileOf("g9"));
    expect(behind[0]?.chance).toBe(100);
    meet(fourth);
    const [barred] = forecast(fourth.match.state, idOf(fourth, "i7"), tileOf("g9"));
    expect(barred?.chance).toBe(0);
    const hp = now(fourth, "f8").hp;
    await replies(fourth);
    expect(now(fourth, "f8").hp).toBe(hp);
  });

  it("lessons: the poison lesson's Barrier is cast by the clicks its words give", async () => {
    // A South unit that could still act is selected, not aimed at, so the shielded unit must wait.
    // A Vanguard that has only moved waits 0 turns, which is why the lesson shields a Longbow.
    expect(Math.floor(UNITS.knight.recovery / 2)).toBe(0);
    const fourth = await at(drill("poison"), 4);
    expect(now(fourth, "f8").wait).toBeGreaterThan(0);
    for (const tile of ["d9", "g9", "g9"]) fourth.match.activate(tileOf(tile));
    fourth.update();
    expect(fourth.step).toBe(4);
  });

  it("lessons: the specials lesson's numbers are the engine's", async () => {
    const specials = drill("specials");
    const shade = (hp: number) => {
      const state = position(
        [
          ...specials.pieces.filter(({ tile }) => tile !== "f5"),
          { side: "south", type: "assassin", tile: "f5", facing: "N", hp },
        ],
        "south",
      );
      return canSpecial(state, unitAt(state, "f5").id);
    };
    expect([shade(4), shade(5)]).toEqual([true, false]);
    expect(say(specials, 4)).toContain("Your Shade on f5 has 4 hit points. Below 5");

    const fourth = await at(specials, 4);
    expect(now(fourth, "e8").wait).toBe(6);
    expect(say(specials, 4)).toContain("it waits 6 turns");
    const rite = apply(fourth.match.state, { type: "special", unit: idOf(fourth, "f5") });
    expect([...hits(fourth.match.state, rite.events).values()]).toEqual([99, 99]);
    expect(say(specials, 4)).toContain("takes 99 damage");

    // Quake on units with no Armor, at 1, 2, and 3 tiles.
    const quaking = position(
      [
        { side: "south", type: "mud-golem", tile: "f8" },
        { side: "north", type: "cleric", tile: "f7" },
        { side: "north", type: "cleric", tile: "f6" },
        { side: "north", type: "cleric", tile: "f5" },
      ],
      "south",
    );
    expect(UNITS.cleric.armor).toBe(0);
    const quake = apply(quaking, { type: "special", unit: unitAt(quaking, "f8").id });
    const dealt = hits(quaking, quake.events);
    expect(say(specials, 5)).toContain(
      `${dealt.get("f7")} damage at 1 tile, ${dealt.get("f6")} at 2, and ${dealt.get("f5")} at 3`,
    );

    const fifth = await at(specials, 5);
    const titan = apply(fifth.match.state, { type: "special", unit: idOf(fifth, "h8") });
    const shaken = hits(fifth.match.state, titan.events);
    expect(specials.done).toContain(
      `took ${shaken.get("e8")} from your own Thornkeeper and ${shaken.get("g10")} from North's Vanguard`,
    );
  });

  it("lessons: the ending lesson's numbers are the engine's", async () => {
    const ending = drill("ending");
    const third = await at(ending, 3);
    const { state } = third.match;
    expect([state.passes, state.quietTurns, state.toMove]).toEqual([4, 4, "south"]);
    expect(say(ending, 3)).toContain(`for ${state.quietTurns} turns`);

    const quiet = { ...position(ending.pieces, "south"), quietTurns: 29 };
    expect(apply(quiet, { type: "pass" }).state.result).toEqual({ kind: "draw", by: "no-contact" });
    expect(say(ending, 3)).toContain("after 30 such turns in a row, 15 each");

    let passed = position(ending.pieces, "south");
    for (let turn = 0; turn < 6; turn += 1) passed = apply(passed, { type: "pass" }).state;
    expect(passed.result).toEqual({ kind: "draw", by: "passes" });
    expect(say(ending, 1)).toContain("pass 3 turns in a row each");

    const vanguard = ending.pieces.find(({ tile }) => tile === "f5");
    const fourth = await at(ending, 4);
    const [strike] = forecast(fourth.match.state, idOf(fourth, "e8"), tileOf("f5"));
    expect(strike?.chance).toBe(60);
    expect(say(ending, 4)).toContain(
      `It has ${vanguard?.hp} hit points, and your attack from its side does ${damage(fourth.match.state, idOf(fourth, "e8"), idOf(fourth, "f5"))}.`,
    );
  });

  it("lessons: the first game's numbers are the engine's", () => {
    const first = practice("first-game");
    const { game } = first;
    expect(game.team).toContain(`up to ${TEAM_PLACES} units`);
    expect(game.team).toContain(`choose ${game.choose} of these ${game.offer.length} units`);
    const north = game.north.map(({ type }) => UNIT_NAMES[type].name);
    expect(north).toEqual(["Vanguard", "Vanguard", "Longbow", "Mender"]);
    expect(game.team).toContain("has two Vanguards, a Longbow, and a Mender.");
    expect(game.level).toBe("beginner");
    expect(game.team).toContain("the computer on Beginner");
    // The tiles are written as North writes them; South's stand where the game puts them.
    const run = new PracticeRun(first);
    expect(run.choose(game.offer.slice(0, game.choose))).toBeNull();
    const south = run.match?.state.units.filter(({ side }) => side === "south") ?? [];
    expect(game.team).toContain(
      `they stand on ${listed(south.map(tileName))}, in the order listed.`,
    );
  });

  it("lessons: units go by Spirecrown's names, never the original's", () => {
    expectSpirecrownNames(LESSONS.map(wordsOf).join(" "));
  });

  it("lessons: hints cite no rule and are not refusals", () => {
    for (const { hint } of DRILLS.flatMap(({ steps }) => steps)) {
      expect(hint).not.toMatch(/rule \d/i);
      expect(hint).not.toMatch(/^Can't/);
    }
  });

  it("lessons: every unit in a More is a real type, and every part is a heading on the rules page", () => {
    const units = LESSONS.flatMap(({ more }) => ("units" in more ? more.units : []));
    expect(units).toEqual(["furgon", "assassin", "mud-golem"]);
    for (const type of units) expect(UNIT_NAMES[type], type).toBeDefined();
    for (const { more } of LESSONS) {
      if (!("part" in more)) continue;
      const heading = rules.getElementById(more.part);
      expect(heading?.tagName, more.part).toMatch(/^H[23]$/);
      expect(heading?.textContent?.trim()).toBe(more.name);
    }
  });
});
