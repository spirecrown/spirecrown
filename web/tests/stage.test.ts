import type { Command, Tile } from "@spirecrown/engine";
import type { Setup } from "@spirecrown/protocol";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Match } from "../src/match";
import { tileName } from "../src/notation";
import { scene, sceneLength } from "../src/scene";
import { motionPace } from "../src/stage";
import { blank, fakeAnimate } from "./board-helpers";
import { arena, BLOCKS, KNIGHT, matchAt } from "./helpers";
import * as cases from "./scene-cases";
import type { Shown } from "./scene-cases";

const { attack, move, NORTH_SPARE, SOUTH_SPARE } = cases;

/** A board with recorded animations, a pace, and a count of the times it said it was idle. */
function staged(pace = 1, fail = false) {
  const idled = vi.fn();
  const made = blank({ pace: () => pace, onIdle: idled });
  const calls = fakeAnimate(made.dom.window, fail);
  const actors = () => [...made.board.element.querySelectorAll(".actor")];
  /** The token the board itself draws on the tile, not a stand-in. */
  const token = (tile: Tile) => made.cell(tileName(tile)).querySelector(".piece > .token");
  return { ...made, idled, calls, actors, token };
}

/** North's knight on (5, 5), which walks two tiles south to (5, 7). */
const WALKER = () => arena([["knight", 5, 5], NORTH_SPARE], [["knight", 8, 8], SOUTH_SPARE]);
const DESTINATION = { x: 5, y: 7 };

/** Plays the command at the screen and draws it, as the page does. */
function play(board: ReturnType<typeof staged>["board"], match: Match, command: Command): void {
  expect(match.play(command)).toBe(true);
  board.update(match);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("reportError", vi.fn());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("stage: the board's animation", () => {
  it("stage: with animation off, the end state shows at once", async () => {
    const { board, calls, actors, token } = staged(0);
    const { match } = matchAt(WALKER());
    board.update(match);
    play(board, match, move("n1", 5, 7));
    expect(token(DESTINATION)?.classList.contains("is-staged")).toBe(false);
    expect(actors()).toEqual([]);
    expect(board.moving).toBe(false);
    let idle = false;
    void board.idle().then(() => (idle = true));
    await Promise.resolve();
    expect(idle).toBe(true);
    expect(calls).toEqual([]);
  });

  it("stage: a move hides the token and walks a stand-in", () => {
    const { board, actors, token, cell, idled } = staged();
    const { match } = matchAt(WALKER());
    board.update(match);
    play(board, match, move("n1", 5, 7));
    expect(token(DESTINATION)?.classList.contains("is-staged")).toBe(true);
    const walker = board.element.querySelectorAll('.actor[data-unit="n1"]');
    expect(walker).toHaveLength(1);
    expect(walker[0]?.parentElement?.classList.contains("stage")).toBe(true);

    vi.advanceTimersByTime(150);
    const [first, second] = [cell("f7"), cell("f8")];
    const later =
      first.compareDocumentPosition(second) & first.DOCUMENT_POSITION_FOLLOWING ? second : first;
    expect(walker[0]?.parentElement).toBe(later.querySelector(".stage"));

    vi.advanceTimersByTime(150);
    expect(actors()).toEqual([]);
    expect(token(DESTINATION)?.classList.contains("is-staged")).toBe(false);
    expect(idled).toHaveBeenCalledTimes(1);
  });

  it("stage: a walk shows the unit facing each step, and as it ends", () => {
    const { board, calls } = staged();
    const { match } = matchAt(
      arena(
        [
          ["knight", 5, 5],
          ["cleric", 5, 6],
        ],
        [SOUTH_SPARE],
      ),
    );
    board.update(match);
    play(board, match, move("n1", 6, 6));
    vi.advanceTimersByTime(0);
    const walker = () => board.element.querySelector('.actor[data-unit="n1"] .facing');
    const east = walker()?.getAttribute("points");
    vi.advanceTimersByTime(150);
    expect(walker()?.getAttribute("points")).not.toBe(east);
    expect(calls.some(({ element }) => element.matches('.actor[data-unit="n1"]'))).toBe(true);
  });

  it("stage: Fast halves every duration and start", () => {
    const normal = staged(1);
    const fast = staged(0.5);
    for (const { board } of [normal, fast]) {
      const { match } = matchAt(WALKER());
      board.update(match);
      play(board, match, move("n1", 5, 7));
    }
    vi.advanceTimersByTime(150);
    expect(fast.actors()).toEqual([]);
    expect(normal.actors()).toHaveLength(1);
    vi.advanceTimersByTime(150);
    const durations = ({ calls }: ReturnType<typeof staged>) =>
      calls.map(({ options }) => Number(options.duration));
    expect(durations(fast)).toEqual(durations(normal).map((each) => each / 2));
    expect(durations(fast).length).toBeGreaterThan(0);
  });

  it("stage: a new command finishes the one playing", () => {
    const { board, actors, idled } = staged();
    const { match } = matchAt(
      arena([["knight", 5, 4], NORTH_SPARE], [["knight", 5, 6], SOUTH_SPARE]),
    );
    board.update(match);
    play(board, match, move("n1", 5, 5));
    const walker = actors();
    vi.advanceTimersByTime(60);
    play(board, match, attack("n1", 5, 6));
    for (const each of walker) expect(each.isConnected).toBe(false);
    const ids = actors().map((each) => each.getAttribute("data-unit"));
    expect(ids).toContain("n1");
    expect(ids).toContain("s1");
    expect(idled).not.toHaveBeenCalled();

    const last = match.last;
    if (!last) throw new Error("no command was played");
    vi.advanceTimersByTime(sceneLength(scene(last.before, last.events, last.after)));
    expect(actors()).toEqual([]);
    expect(idled).toHaveBeenCalledTimes(1);
  });

  it("stage: the board can be used while a unit moves", () => {
    const { board, actors, token, cell } = staged();
    const { match } = matchAt(WALKER());
    board.update(match);
    play(board, match, move("n1", 5, 7));
    vi.advanceTimersByTime(100);
    match.activate({ x: 8, y: 8 });
    board.update(match);
    expect(match.view().selected).toBe("s1");
    expect(token(DESTINATION)?.classList.contains("is-staged")).toBe(true);
    expect(actors().map((each) => each.getAttribute("data-unit"))).toEqual(["n1"]);
    expect(cell("f8").getAttribute("aria-label")).toMatch(/^f8: North Vanguard.*facing south/);
  });

  it("stage: what it draws is hidden from assistive technology and takes no focus", () => {
    const { board, doc } = staged();
    const { match } = matchAt(
      arena([["knight", 5, 5], NORTH_SPARE], [["knight", 5, 6], SOUTH_SPARE]),
    );
    board.update(match);
    play(board, match, attack("n1", 5, 6));
    vi.advanceTimersByTime(130);
    const drawn = [...doc.querySelectorAll(".actor, .float, .overlay > *, .stage > *")];
    expect(drawn.length).toBeGreaterThan(2);
    for (const each of drawn) {
      expect(each.closest('[aria-hidden="true"]')).not.toBeNull();
      expect(
        [each, ...each.querySelectorAll("*")].some((part) => part.hasAttribute("tabindex")),
      ).toBe(false);
    }
  });

  it("stage: damage, healing, and blocks float with their sign or word", () => {
    const floats = (doc: Document) =>
      [...doc.querySelectorAll(".float")].map((each) => each.textContent);

    const hit = staged();
    const fight = matchAt(arena([["knight", 5, 5], NORTH_SPARE], [["knight", 5, 6], SOUTH_SPARE]));
    hit.board.update(fight.match);
    play(hit.board, fight.match, attack("n1", 5, 6));
    const damage = fight.match.last?.events.find((event) => event.type === "hit");
    vi.advanceTimersByTime(120);
    expect(floats(hit.doc)).toEqual([`−${damage?.type === "hit" ? damage.damage : NaN}`]);

    const heal = staged();
    const mend = matchAt(
      arena(
        [
          ["cleric", 5, 5],
          ["knight", 5, 4, { hp: 10 }],
        ],
        [SOUTH_SPARE],
      ),
    );
    heal.board.update(mend.match);
    play(heal.board, mend.match, attack("n1", 5, 5));
    vi.advanceTimersByTime(150);
    expect(floats(heal.doc)).toEqual(["+12"]);

    const block = staged();
    const guard = matchAt(
      arena([["knight", 5, 5], NORTH_SPARE], [["knight", 5, 6, { facing: "W" }], SOUTH_SPARE]),
      BLOCKS,
    );
    block.board.update(guard.match);
    play(block.board, guard.match, attack("n1", 5, 6));
    vi.advanceTimersByTime(120);
    expect(floats(block.doc)).toEqual(["Blocked"]);
    expect(block.doc.querySelector(".shield")).not.toBeNull();
  });

  it("stage: a destroyed unit fades where it stood", () => {
    const { board, calls, cell } = staged();
    const { match } = matchAt(
      arena([["knight", 5, 5], NORTH_SPARE], [["knight", 5, 6, { hp: 5 }], SOUTH_SPARE]),
    );
    board.update(match);
    play(board, match, attack("n1", 5, 6));
    vi.advanceTimersByTime(420);
    const fades = calls.filter(({ element }) => element.closest('.actor[data-unit="s1"]'));
    expect(fades.some(({ keyframes }) => keyframes.at(-1)?.opacity === 0)).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(cell("f7").querySelector(".token")).toBeNull();
  });

  it("stage: a tether lasts as long as the focus", () => {
    const { board, doc } = staged();
    const lines = () => [...doc.querySelectorAll(".overlay line.tether")];
    const { match } = matchAt(
      arena(
        [["enchantress", 5, 5], NORTH_SPARE],
        [["knight", 5, 6], ["knight", 4, 5], ["knight", 6, 5], SOUTH_SPARE],
      ),
    );
    board.update(match);
    play(board, match, attack("n1", 5, 5));
    vi.advanceTimersByTime(5000);
    expect(lines()).toHaveLength(3);
    for (const line of lines()) expect(line.classList.contains("is-staged")).toBe(false);

    const held = arena(
      [
        ["enchantress", 5, 5, { focus: { kind: "paralyze", targets: ["s1", "s2", "s3"] } }],
        NORTH_SPARE,
      ],
      [["knight", 5, 6], ["knight", 4, 5], ["knight", 6, 5], SOUTH_SPARE],
    );
    const again = matchAt(held).match;
    board.update(again);
    expect(lines()).toHaveLength(3);
    play(board, again, move("n1", 5, 3));
    vi.advanceTimersByTime(5000);
    expect(lines()).toEqual([]);
  });

  // Review: the board drew the tether of a focus held through a walk to where the unit would end,
  // while its stand-in was still walking there.
  it("stage: a tether to a walking unit is hidden until the unit stops", () => {
    const { board, doc } = staged();
    const { before, command, timed } = cases.ARMORED_WALK();
    const { match } = matchAt(before);
    board.update(match);
    play(board, match, command);
    const drawn = () => doc.querySelector('.tethers line[data-tether="n1>n2"]');
    vi.advanceTimersByTime(10);
    expect(drawn()?.classList.contains("is-staged")).toBe(true);
    expect(doc.querySelectorAll(".overlay > :not(.tethers) line.tether")).toHaveLength(1);
    vi.advanceTimersByTime(sceneLength(timed));
    expect(drawn()?.classList.contains("is-staged")).toBe(false);
  });

  it("stage: an adopted state, a rebuilt game, or a change of look ends the animation", () => {
    const setup: Setup = { north: KNIGHT, south: KNIGHT, first: "north" };
    const remote = () => {
      const match = new Match({ ...setup, humans: ["south"], send: () => {} });
      match.receive({ by: "north", command: { type: "pass" }, rolls: [] }, 60_000);
      return match;
    };
    const ends = [
      (board: ReturnType<typeof staged>["board"], match: Match) => {
        match.adopt(structuredClone(match.state));
        board.update(match);
      },
      (board: ReturnType<typeof staged>["board"]) => {
        board.update(
          Match.replay(setup, [], { humans: ["south"], send: () => {}, timeLeftMs: 60_000 }),
        );
      },
      (board: ReturnType<typeof staged>["board"], match: Match) => {
        board.update(match, match.seat, "letters");
      },
    ];
    for (const end of ends) {
      const { board, actors, doc } = staged();
      const match = remote();
      const first = new Match({ ...setup, humans: ["south"], send: () => {} });
      board.update(first);
      board.update(match);
      // A board shows a match's history at once; only the next command plays.
      expect(actors()).toEqual([]);
      match.receive({ by: "south", command: move("s1", 4, 5), rolls: [] }, 60_000);
      board.update(match);
      expect(actors().length).toBeGreaterThan(0);
      end(board, match);
      expect(actors()).toEqual([]);
      expect(doc.querySelectorAll(".is-staged")).toHaveLength(0);
    }
  });

  it("stage: the page hidden or Off shows the end state", () => {
    const page = (motion: string | null, hidden = false) => {
      const dom = new JSDOM("<!doctype html><html><body></body></html>", {
        pretendToBeVisual: true,
      });
      fakeAnimate(dom.window);
      const doc = dom.window.document;
      if (motion) doc.documentElement.dataset["motion"] = motion;
      if (hidden) Object.defineProperty(doc, "hidden", { value: true });
      return doc;
    };
    expect(motionPace(page("normal", true))).toBe(0);
    expect(motionPace(page("off"))).toBe(0);
    expect(motionPace(page(null))).toBe(0);
    expect(motionPace(page("normal"))).toBe(1);
    const fast = page("fast");
    fast.documentElement.style.setProperty("--pace", "0.5");
    expect(motionPace(fast)).toBe(0.5);

    const bare = new JSDOM("<!doctype html><html><body></body></html>", {
      pretendToBeVisual: true,
    });
    bare.window.document.documentElement.dataset["motion"] = "normal";
    expect(motionPace(bare.window.document)).toBe(0);
  });

  // Every kind of cue, from the scene tests' commands: each plays to its full length. A cue that
  // threw would end the scene early, since the stage then shows the end state at once.
  it("stage: every command's scene plays to its end", () => {
    const all: [string, Shown][] = [
      ["a walk", cases.WALK()],
      ["a walk past a friend", cases.THROUGH()],
      ["a teleport", cases.TELEPORT()],
      ["a hit", cases.SIDE_ON()],
      ["a block", cases.SIDE_ON(BLOCKS)],
      ...cases.TYPES.map((type): [string, Shown] => [type, cases.ordinary(type)]),
      ["the Desperation Attack", cases.DESPERATION()],
      ["the quake", cases.QUAKE()],
      ["the Enraged Attack", cases.ENRAGED()],
      ["a paralysis", cases.PARALYZE()],
      ["a release", cases.released()],
      ["a turn to attack", cases.SCOUT_EAST()],
      ["a turn", cases.FACE()],
      ["a pass", cases.PASSED()],
      ["a surrender", cases.SURRENDER()],
      ["a destroyed unit", cases.DESTROYED()],
      ["fire over two units", cases.FIRESTORM()],
      ["the last blow", cases.FINAL()],
      ...cases.LONGEST(),
    ];
    for (const [name, { command, roll, before, events, timed }] of all) {
      const { board, actors, doc, idled, calls } = staged();
      const { match } = matchAt(before, roll);
      board.update(match);
      expect(match.play(command), name).toBe(true);
      expect(match.last?.events, name).toEqual(events);
      board.update(match);
      vi.advanceTimersByTime(sceneLength(timed) - 1);
      expect(idled, name).not.toHaveBeenCalled();
      expect(calls.length, name).toBeGreaterThan(0);
      // Review: a missile stayed on its target, and the quake's rings faintly on the board, until
      // the scene ended. Every effect but a tether drawn in ends unseen.
      for (const drawn of doc.querySelectorAll(".overlay > :not(.tethers)")) {
        const ends = calls.some(
          ({ element, keyframes }) =>
            drawn.contains(element) &&
            (element.matches(".tether") || keyframes.at(-1)?.opacity === 0),
        );
        expect(ends, `${name}: ${drawn.outerHTML}`).toBe(true);
      }
      // Nothing a cue animated was taken off the board by another before the scene ended.
      const lost = calls.filter(({ element }) => !element.isConnected);
      expect(
        lost.map(({ element }) => element.outerHTML),
        name,
      ).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(idled, name).toHaveBeenCalledTimes(1);
      expect(actors(), name).toEqual([]);
      expect(doc.querySelectorAll(".is-staged, .overlay > :not(.tethers)"), name).toHaveLength(0);
    }
  });

  // Review: each cue on a unit redrew it whole, so a cue at the same moment lost what another had
  // started: poison's badge its pop, and a stunning hit its bar's shrink.
  it("stage: a badge's pop and a bar's shrink at the same moment both play on what is shown", () => {
    for (const type of ["poison-wisp", "berserker"] as const) {
      const { before, command, roll, timed } = cases.ordinary(type);
      const struck = timed.find(({ cue }) => cue.kind === "struck");
      expect(timed.find(({ cue }) => cue.kind === "marked")?.at, type).toBe(struck?.at);
      const { board, calls } = staged();
      const { match } = matchAt(before, roll);
      board.update(match);
      play(board, match, command);
      vi.advanceTimersByTime(struck?.at ?? 0);
      const shown = (selector: string) =>
        calls.filter(
          ({ element }) => element.matches(selector) && element.closest('.actor[data-unit="s1"]'),
        );
      expect(shown(".hp-fill"), type).not.toEqual([]);
      expect(shown("[data-mark] circle"), type).not.toEqual([]);
    }
  });

  // Review: each step redrew the walker as it stood before the command, so the badge it lost as it
  // set off came back for the walk and then vanished at the last step.
  it("stage: a unit that walks out of its barrier fades the badge as it sets off", () => {
    const { board, calls } = staged();
    const barrier = { focus: { kind: "barrier" as const, targets: ["n1"] } };
    const { match } = matchAt(
      arena([["knight", 5, 5], ["barrier-ward", 7, 7, barrier], NORTH_SPARE], [SOUTH_SPARE]),
    );
    board.update(match);
    play(board, match, move("n1", 5, 7));
    const walker = () => board.element.querySelector('.actor[data-unit="n1"]');
    vi.advanceTimersByTime(0);
    const fade = calls.find(
      ({ element, keyframes }) => element.matches(".badge") && keyframes.at(-1)?.opacity === 0,
    );
    expect(fade).toBeDefined();
    for (const step of [0, 150]) {
      vi.advanceTimersByTime(step);
      expect(walker()?.contains(fade?.element ?? null), `${step}`).toBe(true);
      expect(walker()?.querySelector('[data-mark="B"]'), `${step}`).toBeNull();
    }
  });

  // Review: setting a scene up ran outside the guard, so an error there stopped the board.
  it("stage: an error setting a scene up shows the end state", () => {
    const failures = [
      // A scene that can't be built: a move whose path is missing.
      (match: Match) => {
        const last = match.last;
        if (!last) throw new Error("no command was played");
        const events = last.events.map((event) => ({ ...event, path: undefined }));
        Object.defineProperty(match, "last", { value: { ...last, events } });
      },
      // A stand-in that can't be drawn.
      (_match: Match, window: ReturnType<typeof staged>["dom"]["window"]) => {
        const append = window.Element.prototype.append;
        window.Element.prototype.append = function (this: Element, ...nodes) {
          if (this.classList.contains("stage")) throw new Error("the stand-in failed");
          append.apply(this, nodes);
        };
      },
    ];
    for (const fail of failures) {
      const { board, actors, doc, dom } = staged();
      const { match } = matchAt(WALKER());
      board.update(match);
      expect(match.play(move("n1", 5, 7))).toBe(true);
      fail(match, dom.window);
      board.update(match);
      expect(board.moving).toBe(false);
      expect(actors()).toEqual([]);
      expect(doc.querySelectorAll(".is-staged")).toHaveLength(0);
    }
    expect(reportError).toHaveBeenCalledTimes(failures.length);
  });

  it("stage: an error in a cue shows the end state", () => {
    const { board, actors, doc, idled } = staged(1, true);
    const { match } = matchAt(WALKER());
    board.update(match);
    play(board, match, move("n1", 5, 7));
    vi.advanceTimersByTime(0);
    expect(actors()).toEqual([]);
    expect(doc.querySelectorAll(".is-staged")).toHaveLength(0);
    expect(idled).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledOnce();
  });
});
