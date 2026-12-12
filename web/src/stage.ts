import { distance, unitIn, UNITS } from "@spirecrown/engine";
import type { GameEvent, GameState, Side, Tile, UnitState } from "@spirecrown/engine";
import { svg } from "./dom";
import { DIAMOND, hpWidth, place, STEP, tetherLine, tokenMiddle, tokenTop } from "./grid";
import type { GridCell } from "./grid";
import { sameTile, tileName } from "./notation";
import { DURATIONS, scene, sceneLength, tetherKey } from "./scene";
import type { Cue, Timed } from "./scene";
import type { Look } from "./settings";

/** How far a floating label rises, and how far apart two over one unit stack. */
const RISE = 24;
const STACK = 16;
/** How high the Boulder Titan's stone arcs, and how far a destroyed unit sinks. */
const ARC = 60;
const SINK = 6;
/** The tile in the board's middle, where notices rise. */
const MIDDLE: Tile = { x: 5, y: 5 };

/**
 * How fast the board animates: 1 at Normal, 0.5 at Fast, and 0 when it doesn't (Off, a hidden page,
 * or a browser without Web Animations).
 */
export function motionPace(doc: Document): number {
  const root = doc.documentElement;
  const motion = root.dataset["motion"];
  const moves = motion === "normal" || motion === "fast";
  if (doc.hidden || !moves || typeof root.animate !== "function") return 0;
  const pace = parseFloat(doc.defaultView?.getComputedStyle(root).getPropertyValue("--pace") ?? "");
  return Number.isFinite(pace) ? pace : 1;
}

export interface StageOptions {
  cells: Map<string, GridCell>;
  overlay: SVGGElement;
  seat: () => Side;
  look: () => Look;
  /** A unit's token as the board draws it in this state. */
  draw: (state: GameState, unit: UnitState) => SVGGElement;
  onIdle: () => void;
}

export interface Stage {
  /** Plays the scene of a command, its events with the states before and after it. */
  play(before: GameState, events: GameEvent[], after: GameState, pace: number): void;
  finish(): void;
  /** Whether the stage stands in for this unit, or for this "caster>target" tether, just now. */
  holds(key: string): boolean;
  readonly playing: boolean;
  /** Resolves once the stage is still: at once when it is, or when the scene playing ends. */
  idle(): Promise<void>;
}

/** A stand-in for a unit: its drawing in `body`, moved as `element`, in the stage of `cell`. */
interface Actor {
  element: SVGGElement;
  body: SVGGElement;
  cell: GridCell;
  tile: Tile;
  unit: UnitState;
}

type Point = { left: number; top: number };

function translate({ left, top }: Point): string {
  return `translate(${left}px, ${top}px)`;
}

/** A line in its color over the same line in --token-line, so it shows on any tile. */
function outlined(line: SVGElement): SVGElement[] {
  const outline = line.cloneNode() as SVGElement;
  outline.setAttribute("class", "outline");
  return [outline, line];
}

/** Moves the tile part of the way toward another, `share` of the way. */
function toward(from: Tile, to: Tile, share: number): Tile {
  return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
}

/**
 * Plays a scene over the board: stand-ins for the units it names, drawn in the cells' stage
 * layers, and its effects in the overlay, all hidden from assistive technology. The board under
 * them already shows the state after the command; the stage only says which of its tokens and
 * tethers to hide until the scene ends.
 */
export function createStage(doc: Document, options: StageOptions): Stage {
  const { cells, overlay, seat, look, draw, onIdle } = options;
  const actors = new Map<string, Actor>();
  const effects: Element[] = [];
  const fading = new Map<string, Element>();
  const held = new Set<string>();
  let timers: ReturnType<typeof setTimeout>[] = [];
  let playing = false;
  let still: { promise: Promise<void>; resolve: () => void } | null = null;
  /** The states around the command playing, and the pace it plays at. */
  let shown: { before: GameState; after: GameState; pace: number } | null = null;

  const cellAt = (tile: Tile) => cells.get(tileName(tile));
  const at = (tile: Tile) => place(tile, seat());
  const middle = (tile: Tile) => tokenMiddle(tile, seat(), look());
  /** Where a tile is drawn from the cell's own place. */
  const offset = (tile: Tile, cell: GridCell): string => {
    const [to, from] = [at(tile), at(cell.tile)];
    return translate({ left: to.left - from.left, top: to.top - from.top });
  };

  function animate(element: Element, keyframes: Keyframe[], duration: number, delay = 0): void {
    const pace = shown?.pace ?? 1;
    element.animate(keyframes, {
      duration: duration * pace,
      delay: delay * pace,
      fill: delay > 0 ? "both" : "forwards",
      easing: "ease-out",
    });
  }

  /** An effect in the overlay, placed at `point`, removed with the scene. */
  function effect(point: Point, ...shapes: SVGElement[]): SVGGElement {
    const group = svg(doc, "g", { transform: `translate(${point.left} ${point.top})` }, ...shapes);
    overlay.append(group);
    effects.push(group);
    return group;
  }

  function actor(state: GameState, unit: UnitState): void {
    const cell = cellAt(unit);
    if (!cell) return;
    const body = svg(doc, "g", { class: "actor-body" }, draw(state, unit));
    const element = svg(doc, "g", { class: "actor", "data-unit": unit.id }, body);
    cell.stage.append(element);
    actors.set(unit.id, { element, body, cell, tile: { x: unit.x, y: unit.y }, unit });
  }

  /**
   * Changes the actor's drawing but keeps its hit-point fill and badges, which only `fill` and
   * `mark` change: another cue at the same moment then never takes away an animation they started.
   */
  function redraw(actor: Actor, state: GameState, unit: UnitState): void {
    const fresh = draw(state, unit);
    const old = actor.body.firstElementChild;
    if (old) {
      const bar = old.querySelector(".hp-fill");
      if (bar) fresh.querySelector(".hp-fill")?.replaceWith(bar);
      for (const badge of fresh.querySelectorAll(".badge")) badge.remove();
      fresh.append(...old.querySelectorAll(".badge"));
    }
    actor.body.replaceChildren(fresh);
  }

  /** Changes the actor to its drawing after the command, if it is still on the board. */
  function settle(actor: Actor): void {
    const unit = shown && unitIn(shown.after, actor.unit.id);
    if (shown && unit) redraw(actor, shown.after, unit);
  }

  function hop(actor: Actor, duration: number): void {
    animate(
      actor.body,
      [
        { transform: "translateY(0)" },
        { transform: "translateY(-4px)" },
        { transform: "translateY(0)" },
      ],
      duration,
    );
  }

  /** Scales the hit-point fill, from its own width, from one count of hit points to another. */
  function fill(actor: Actor, [from, to]: [number, number]): void {
    const bar = actor.body.querySelector(".hp-fill");
    const max = UNITS[actor.unit.type].hp;
    const own = Number(bar?.getAttribute("width") ?? 0);
    if (!bar || own === 0) return;
    const scale = (hp: number) => ({ transform: `scaleX(${hpWidth(hp, max) / own})` });
    animate(bar, [scale(from), scale(to)], DURATIONS.fill);
  }

  /** A label floating up over the actor, above any it already floated. */
  function float(actor: Actor, words: string, rank: number): void {
    const { left, top } = middle(actor.tile);
    const text = svg(doc, "text", { class: "float" }, words);
    effect({ left, top: top - STACK * rank }, text);
    animate(
      text,
      [
        { transform: "translateY(0)", opacity: 1 },
        { opacity: 1, offset: 0.6 },
        { transform: `translateY(${-RISE}px)`, opacity: 0 },
      ],
      DURATIONS.float,
    );
  }

  /**
   * Gives the actor the badges of its drawing after the command: each it gains pops in, after each
   * it loses fades out. A badge that fades keeps no mark, so that it is not lost twice.
   */
  function mark(actor: Actor): void {
    const unit = shown && unitIn(shown.after, actor.unit.id);
    const token = actor.body.firstElementChild;
    if (!shown || !unit || !token) return;
    const marks = (root: Element) =>
      new Map(
        [...root.querySelectorAll("[data-mark]")].map((badge) => [
          badge.getAttribute("data-mark"),
          badge,
        ]),
      );
    const old = marks(token);
    const now = marks(draw(shown.after, unit));
    const lost = [...old].filter(([name]) => !now.has(name));
    for (const [, badge] of lost) {
      badge.removeAttribute("data-mark");
      animate(badge, [{ opacity: 1 }, { opacity: 0 }], DURATIONS.unpop);
    }
    const wait = lost.length > 0 ? DURATIONS.unpop : 0;
    for (const [name, badge] of now) {
      const kept = old.get(name);
      if (kept) {
        // A badge it keeps moves to its place among the new ones.
        kept.setAttribute("transform", badge.getAttribute("transform") ?? "");
        continue;
      }
      token.append(badge);
      const circle = badge.querySelector("circle");
      const text = badge.querySelector("text");
      if (circle) {
        animate(
          circle,
          [{ transform: "scale(0)" }, { transform: "scale(1.25)" }, { transform: "scale(1)" }],
          DURATIONS.pop,
          wait,
        );
      }
      if (text) animate(text, [{ opacity: 0 }, { opacity: 1 }], DURATIONS.pop, wait);
    }
  }

  /** A tether as the board draws it, placed at the caster's middle so that it draws out from it. */
  function tether(state: GameState, caster: string, target: string): SVGLineElement | null {
    const from = unitIn(state, caster);
    const to = unitIn(state, target);
    if (!from || !to) return null;
    const origin = middle(from);
    const line = tetherLine(doc, from, to, seat(), look(), origin);
    effect(origin, line);
    return line;
  }

  /** A single flash of fill on each tile, never more than 0.55 opaque (WCAG 2.3.1). */
  function flash(className: string, tiles: Tile[], duration: number): void {
    for (const tile of tiles) {
      const shape = svg(doc, "polygon", { class: className, points: DIAMOND });
      effect(at(tile), shape);
      animate(shape, [{ opacity: 0 }, { opacity: 0.55 }, { opacity: 0 }], duration);
    }
  }

  function run(cue: Cue, duration: number): void {
    if (!shown) return;
    const { before, after } = shown;
    const one = "unit" in cue ? actors.get(cue.unit) : undefined;
    switch (cue.kind) {
      case "step": {
        const [from, to] = [cellAt(cue.from), cellAt(cue.to)];
        if (!one || !from || !to) return;
        const later =
          from.element.compareDocumentPosition(to.element) &
          from.element.DOCUMENT_POSITION_FOLLOWING
            ? to
            : from;
        one.cell = later;
        one.tile = cue.to;
        later.stage.append(one.element);
        // The last step shows the unit as it ends the command.
        const last = unitIn(after, cue.unit);
        if (last && sameTile(last, cue.to)) redraw(one, after, last);
        else redraw(one, before, { ...one.unit, facing: cue.facing });
        animate(
          one.element,
          [{ transform: offset(cue.from, later) }, { transform: offset(cue.to, later) }],
          duration,
        );
        return;
      }
      case "sidestep": {
        if (!one) return;
        const { x, y } = STEP[cue.away];
        const aside = { x: one.tile.x + x / 4, y: one.tile.y + y / 4 };
        const home = offset(one.tile, one.cell);
        animate(
          one.element,
          [{ transform: home }, { transform: offset(aside, one.cell) }, { transform: home }],
          duration,
        );
        return;
      }
      case "vanish":
        if (one) animate(one.body, [{ opacity: 1 }, { opacity: 0 }], duration);
        return;
      case "appear": {
        const cell = cellAt(cue.at);
        if (!one || !cell) return;
        one.cell = cell;
        one.tile = cue.at;
        cell.stage.append(one.element);
        settle(one);
        animate(one.body, [{ opacity: 0 }, { opacity: 1 }], duration);
        return;
      }
      case "turn":
        if (!one) return;
        settle(one);
        hop(one, duration);
        return;
      case "lunge": {
        if (!one) return;
        const reach = toward(
          one.tile,
          cue.toward,
          1 / (3 * Math.max(1, distance(one.tile, cue.toward))),
        );
        const home = offset(one.tile, one.cell);
        animate(
          one.element,
          [{ transform: home }, { transform: offset(reach, one.cell) }, { transform: home }],
          duration,
        );
        return;
      }
      case "missile": {
        const [from, to] = [middle(cue.from), middle(cue.to)];
        const shapes =
          cue.missile === "arrow"
            ? outlined(
                svg(doc, "path", { class: "missile arrow", d: "M -7 0 H 5 M 1 -3 L 6 0 L 1 3" }),
              )
            : [
                svg(doc, "circle", {
                  class: `missile ${cue.missile}`,
                  r: cue.missile === "boulder" ? 6 : 5,
                }),
              ];
        const flight = effect({ left: 0, top: 0 }, ...shapes);
        const aim = Math.atan2(to.top - from.top, to.left - from.left);
        const turnTo = cue.missile === "arrow" ? ` rotate(${aim}rad)` : "";
        const halfway = { left: (from.left + to.left) / 2, top: (from.top + to.top) / 2 - ARC };
        const frames = [
          { transform: translate(from) + turnTo },
          ...(cue.missile === "boulder" ? [{ transform: translate(halfway) }] : []),
          { transform: translate(to) + turnTo },
        ];
        for (const shape of shapes) animate(shape, frames, duration);
        animate(flight, [{ opacity: 1 }, { opacity: 0 }], DURATIONS.impact, duration);
        return;
      }
      case "beam": {
        const to = middle(cue.to);
        if (cue.beam === "dark") {
          const from = middle(cue.from);
          const length = Math.hypot(to.left - from.left, to.top - from.top);
          const lines = outlined(
            svg(doc, "line", {
              class: "beam dark",
              x1: 0,
              y1: 0,
              x2: to.left - from.left,
              y2: to.top - from.top,
              "stroke-dasharray": length,
            }),
          );
          effect(from, ...lines);
          const frames = [
            { strokeDashoffset: length, opacity: 1 },
            { strokeDashoffset: 0, opacity: 1, offset: 0.8 },
            { strokeDashoffset: 0, opacity: 0 },
          ];
          for (const line of lines) animate(line, frames, duration);
          return;
        }
        const tip = at(cue.from);
        const from = { left: tip.left, top: tip.top + tokenTop(look()) };
        const [dx, dy] = [to.left - from.left, to.top - from.top];
        const zag = [0, 0.3, 0.5, 0.7, 1].map((share, index) => {
          const swing = index % 2 === 0 || share === 1 ? 0 : index === 1 ? 6 : -6;
          return `${dx * share + swing},${dy * share}`;
        });
        const bolt = svg(doc, "polyline", { class: "beam lightning", points: zag.join(" ") });
        const group = effect(from, ...outlined(bolt));
        const peak = DURATIONS.strike / duration;
        animate(group, [{ opacity: 0 }, { opacity: 0.55, offset: peak }, { opacity: 0 }], duration);
        return;
      }
      case "burst":
        if (cue.burst === "fire" || cue.burst === "blast") {
          flash(`burst ${cue.burst}`, cue.tiles, duration);
        } else if (cue.burst === "slash") {
          for (const tile of cue.tiles) {
            const strokes = [-8, 0, 8].flatMap((across) =>
              outlined(
                svg(doc, "line", {
                  class: "burst slash",
                  x1: across - 5,
                  y1: -6,
                  x2: across + 5,
                  y2: 4,
                }),
              ),
            );
            const group = effect(middle(tile), ...strokes);
            animate(group, [{ opacity: 1 }, { opacity: 0 }], duration);
          }
        } else {
          for (const tile of cue.tiles) {
            const ring = svg(doc, "ellipse", { class: "burst heal", rx: 16, ry: 8 });
            const rise = svg(doc, "g", {}, ...outlined(ring));
            effect(at(tile), rise);
            animate(
              rise,
              [
                { transform: "translateY(0)", opacity: 0.9 },
                { transform: `translateY(${tokenTop(look())}px)`, opacity: 0 },
              ],
              duration,
            );
          }
        }
        return;
      case "ring": {
        const ring = svg(doc, "ellipse", { class: "ring", rx: 46 * cue.reach, ry: 23 * cue.reach });
        effect(at(cue.at), ring);
        const scale = (cue.reach - 1) / cue.reach;
        animate(
          ring,
          [
            { transform: `scale(${scale})`, opacity: 1 },
            { transform: "scale(1)", opacity: 0 },
          ],
          duration,
        );
        return;
      }
      case "tether": {
        const line = tether(after, cue.caster, cue.target);
        if (line) animate(line, [{ transform: "scale(0)" }, { transform: "scale(1)" }], duration);
        return;
      }
      case "untether": {
        const line = fading.get(tetherKey(cue.caster, cue.target));
        if (line) animate(line, [{ opacity: 1 }, { opacity: 0 }], duration);
        return;
      }
      case "struck":
        if (!one) return;
        settle(one);
        animate(
          one.body,
          ["0", "-3px", "3px", "-2px", "0"].map((across) => ({
            transform: `translateX(${across})`,
          })),
          DURATIONS.shake,
        );
        fill(one, cue.hp);
        float(one, `−${cue.damage}`, cue.rank);
        return;
      case "blocked": {
        if (!one) return;
        settle(one);
        const shield = svg(doc, "path", {
          class: "shield",
          d: "M -9 -11 H 9 V -1 C 9 5 4 9 0 11 C -4 9 -9 5 -9 -1 Z",
        });
        effect(middle(one.tile), shield);
        animate(
          shield,
          [
            { transform: "scale(0.6)", opacity: 1 },
            { transform: "scale(1.1)", offset: 0.3 },
            { transform: "scale(1)", opacity: 1, offset: 0.6 },
            { transform: "scale(1)", opacity: 0 },
          ],
          DURATIONS.shield,
        );
        float(one, "Blocked", cue.rank);
        return;
      }
      case "healed":
        if (!one) return;
        settle(one);
        fill(one, cue.hp);
        float(one, `+${cue.amount}`, cue.rank);
        return;
      case "marked":
        if (one) mark(one);
        return;
      case "destroyed":
        if (!one) return;
        animate(
          one.body,
          [
            { transform: "translateY(0)", opacity: 1 },
            { transform: `translateY(${SINK}px)`, opacity: 0 },
          ],
          duration,
        );
        return;
      case "grows": {
        const unit = unitIn(after, cue.unit);
        if (!unit) return;
        actor(after, unit);
        const grown = actors.get(unit.id);
        if (grown)
          animate(grown.body, [{ transform: "scale(0)" }, { transform: "scale(1)" }], duration);
        return;
      }
      case "notice": {
        const text = svg(doc, "text", { class: "notice" }, cue.words);
        const { left, top } = at(MIDDLE);
        effect({ left, top: top - RISE }, text);
        animate(
          text,
          [
            { transform: "translateY(0)", opacity: 0 },
            { opacity: 1, offset: 0.25 },
            { opacity: 1, offset: 0.75 },
            { transform: `translateY(${-RISE}px)`, opacity: 0 },
          ],
          duration,
        );
        return;
      }
    }
  }

  /** Ends the scene: everything it drew goes, and the board's own drawing shows. */
  function end(quiet: boolean): void {
    for (const timer of timers) clearTimeout(timer);
    timers = [];
    for (const { element } of actors.values()) element.remove();
    actors.clear();
    for (const element of effects) element.remove();
    effects.length = 0;
    fading.clear();
    held.clear();
    const was = playing;
    playing = false;
    if (quiet || !was) return;
    still?.resolve();
    still = null;
    onIdle();
  }

  /**
   * Sets the scene up or runs a step of it; anything that goes wrong ends it, so the end state
   * shows, and is reported as uncaught, so the fault is seen.
   */
  function guarded(step: () => void): void {
    try {
      step();
    } catch (error) {
      end(false);
      reportError(error);
    }
  }

  /** Stands in for what the scene names and sets a timer for each moment a cue starts. */
  function start(timed: Timed[], before: GameState, pace: number): void {
    for (const { cue } of timed) {
      if ("unit" in cue) held.add(cue.unit);
      if (cue.kind === "tether") held.add(tetherKey(cue.caster, cue.target));
    }
    const growing = new Set(timed.flatMap(({ cue }) => (cue.kind === "grows" ? [cue.unit] : [])));
    for (const id of held) {
      const unit = unitIn(before, id);
      if (unit && !growing.has(id)) actor(before, unit);
    }
    for (const { cue } of timed) {
      if (cue.kind !== "untether") continue;
      const line = tether(before, cue.caster, cue.target);
      if (line) fading.set(tetherKey(cue.caster, cue.target), line);
    }

    const starts = [...new Set(timed.map(({ at }) => at))].sort((a, b) => a - b);
    for (const moment of starts) {
      const due = timed.filter(({ at }) => at === moment);
      const timer = setTimeout(
        () => guarded(() => due.forEach(({ cue, duration }) => run(cue, duration))),
        moment * pace,
      );
      timers.push(timer);
    }
    timers.push(setTimeout(() => end(false), sceneLength(timed) * pace));
  }

  function play(before: GameState, events: GameEvent[], after: GameState, pace: number): void {
    end(true);
    playing = true;
    shown = { before, after, pace };
    guarded(() => start(scene(before, events, after), before, pace));
  }

  return {
    play,
    finish: () => end(false),
    holds: (key) => held.has(key),
    get playing() {
      return playing;
    },
    idle() {
      if (!playing) return Promise.resolve();
      if (!still) {
        let resolve = () => {};
        const promise = new Promise<void>((done) => (resolve = done));
        still = { promise, resolve };
      }
      return still.promise;
    },
  };
}
