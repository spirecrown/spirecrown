import { unitIn } from "@spirecrown/engine";
import type { GameEvent, Tile, UnitType } from "@spirecrown/engine";
import { describe, expect, it } from "vitest";
import { scene, sceneLength } from "../src/scene";
import type { Cue, Timed } from "../src/scene";
import { arena, BLOCKS, unitOf } from "./helpers";
import type { Piece } from "./helpers";
import {
  ARMORED_WALK,
  attack,
  DESPERATION,
  DESTROYED,
  ENRAGED,
  FACE,
  FIRESTORM,
  LONGEST,
  move,
  NORTH_SPARE,
  ordinary,
  PARALYZE,
  PASSED,
  QUAKE,
  released,
  SCOUT_EAST,
  shown,
  SIDE_ON,
  SOUTH_SPARE,
  SURRENDER,
  TELEPORT,
  THROUGH,
  TYPES,
  WALK,
} from "./scene-cases";

function cues<K extends Cue["kind"]>(
  timed: Timed[],
  kind: K,
): (Timed & { cue: Extract<Cue, { kind: K }> })[] {
  return timed.filter(
    (each): each is Timed & { cue: Extract<Cue, { kind: K }> } => each.cue.kind === kind,
  );
}

function on(timed: Timed[], unit: string): Timed[] {
  return timed.filter(({ cue }) => "unit" in cue && cue.unit === unit);
}

/** The effect cues each type's ordinary attack gives. A new type fails here until it has a row. */
const EFFECTS: Record<Exclude<UnitType, "shrub">, Partial<Cue>[]> = {
  knight: [{ kind: "lunge" }],
  scout: [{ kind: "missile", missile: "arrow" }],
  assassin: [{ kind: "burst", burst: "slash" }],
  cleric: [{ kind: "burst", burst: "heal" }],
  pyromancer: [
    { kind: "missile", missile: "fire" },
    { kind: "burst", burst: "fire" },
  ],
  enchantress: [{ kind: "tether" }],
  "dragonspeaker-mage": [
    { kind: "missile", missile: "fire" },
    { kind: "burst", burst: "fire" },
  ],
  "dark-magic-witch": [{ kind: "beam", beam: "dark" }],
  "lightning-ward": [{ kind: "beam", beam: "lightning" }],
  "barrier-ward": [{ kind: "tether" }],
  "mud-golem": [{ kind: "lunge" }],
  "golem-ambusher": [{ kind: "missile", missile: "boulder" }],
  "frost-golem": [{ kind: "tether" }],
  "stone-golem": [{ kind: "tether" }],
  "dragon-tyrant": [{ kind: "missile", missile: "fireball" }],
  berserker: [{ kind: "lunge" }],
  "beast-rider": [{ kind: "lunge" }],
  "poison-wisp": [{ kind: "tether" }],
  furgon: [{ kind: "grows" }],
};

/** The cues that flash: no two may start within a third of a second (WCAG 2.3.1). */
function flashes(timed: Timed[]): number[] {
  return timed
    .filter(
      ({ cue }) =>
        (cue.kind === "burst" && (cue.burst === "fire" || cue.burst === "blast")) ||
        (cue.kind === "beam" && cue.beam === "lightning"),
    )
    .map(({ at }) => at)
    .sort((a, b) => a - b);
}

describe("scene: what the board shows for one command", () => {
  it("scene: a walk steps one tile at a time along the engine's path", () => {
    const { timed, after } = WALK();
    const steps = cues(timed, "step");
    expect(steps.map(({ at }) => at)).toEqual([0, 150, 300]);
    expect(steps.map(({ duration }) => duration)).toEqual([150, 150, 150]);
    expect(steps.map(({ cue }) => cue.from)).toEqual([
      { x: 5, y: 5 },
      { x: 5, y: 6 },
      { x: 5, y: 7 },
    ]);
    expect(steps.at(-1)?.cue.to).toEqual({ x: 5, y: 8 });
    expect(steps.map(({ cue }) => cue.facing)).toEqual(["S", "S", "S"]);
    expect(steps.at(-1)?.cue.facing).toBe(unitOf(after, "n1").facing);
  });

  it("scene: a walk turns each step the way it goes", () => {
    const { timed, after } = shown(
      arena(
        [
          ["knight", 5, 5],
          ["cleric", 5, 6],
        ],
        [SOUTH_SPARE],
      ),
      [move("n1", 6, 6)],
    );
    const steps = cues(timed, "step");
    expect(steps.map(({ cue }) => [cue.to, cue.facing])).toEqual([
      [{ x: 6, y: 5 }, "E"],
      [{ x: 6, y: 6 }, "S"],
    ]);
    expect(unitOf(after, "n1").facing).toBe("S");
  });

  it("scene: a friend on the path steps aside as the walker passes", () => {
    const sidesteps = cues(THROUGH().timed, "sidestep");
    expect(sidesteps).toHaveLength(1);
    const [sidestep] = sidesteps;
    expect(sidestep?.cue.unit).toBe("n2");
    expect(sidestep?.at).toBe(0);
    expect(sidestep?.duration).toBe(150);
    expect(["E", "W"]).toContain(sidestep?.cue.away);
  });

  it("scene: a friend at the board's edge steps aside the way the board goes on", () => {
    // The only way to (1, 2) steps west onto (1, 1), whose north neighbor (1, 0) is cut from the
    // corner (rule 1.1), since south's knight holds (2, 2).
    const state = arena(
      [
        ["knight", 2, 1],
        ["cleric", 1, 1],
      ],
      [["knight", 2, 2], SOUTH_SPARE],
    );
    const [sidestep] = cues(shown(state, [move("n1", 1, 2)]).timed, "sidestep");
    expect(sidestep?.cue.away).toBe("S");
  });

  it("scene: a teleport fades out and in", () => {
    const { timed } = TELEPORT();
    expect(cues(timed, "vanish").map(({ at }) => at)).toEqual([0]);
    const appear = cues(timed, "appear");
    expect(appear.map(({ at }) => at)).toEqual([150]);
    expect(appear[0]?.cue.at).toEqual({ x: 7, y: 7 });
    expect(cues(timed, "step")).toEqual([]);
  });

  it("scene: each kind of attack has its own effect", () => {
    for (const type of TYPES) {
      const { timed } = ordinary(type);
      for (const expected of EFFECTS[type]) {
        expect(
          timed.map(({ cue }) => cue),
          type,
        ).toContainEqual(expect.objectContaining(expected));
      }
    }
  });

  it("scene: the specials have their own effects", () => {
    const desperation = DESPERATION().timed;
    expect(desperation.map(({ cue }) => cue)).toContainEqual(
      expect.objectContaining({ kind: "burst", burst: "blast" }),
    );
    expect(cues(desperation, "destroyed").map(({ cue }) => cue.unit)).toContain("n1");

    const rings = cues(QUAKE().timed, "ring");
    expect(rings.map(({ at }) => at)).toEqual([0, 120, 240]);
    expect(rings.map(({ cue }) => cue.reach)).toEqual([1, 2, 3]);

    const { timed, events } = ENRAGED();
    const grows = cues(timed, "grows");
    expect(grows).toHaveLength(events.filter((event) => event.type === "summon").length);
    expect(grows.length).toBeGreaterThan(1);
    expect(Math.max(...grows.map(({ at }) => at))).toBeLessThanOrEqual(400);
  });

  it("scene: the results land when the attack arrives", () => {
    const arrow = shown(arena([["scout", 5, 5], NORTH_SPARE], [["knight", 5, 8], SOUTH_SPARE]), [
      attack("n1", 5, 8),
    ]).timed;
    expect(cues(arrow, "struck").map(({ at }) => at)).toEqual([250]);
    expect(cues(SCOUT_EAST().timed, "struck").map(({ at }) => at)).toEqual([370]);

    const fire = FIRESTORM().timed;
    expect(cues(fire, "burst").map(({ at, cue }) => [cue.burst, at])).toEqual([["fire", 250]]);
    const struck = cues(fire, "struck");
    expect(struck).toHaveLength(2);
    for (const { at } of struck) expect(at).toBe(250);

    expect(cues(SIDE_ON().timed, "struck").map(({ at }) => at)).toEqual([120]);
  });

  it("scene: a destroyed unit fades after its last hit", () => {
    const { timed } = DESTROYED();
    expect(cues(timed, "struck").map(({ at, cue }) => [cue.unit, at])).toEqual([["s1", 120]]);
    expect(cues(timed, "destroyed").map(({ at, cue }) => [cue.unit, at])).toEqual([["s1", 420]]);
  });

  it("scene: a blocked attack shows the shield", () => {
    const { timed, before, after } = SIDE_ON(BLOCKS);
    expect(unitOf(after, "s1").facing).not.toBe(unitOf(before, "s1").facing);
    expect(cues(timed, "blocked").map(({ cue }) => cue.unit)).toEqual(["s1"]);
    expect(cues(timed, "struck")).toEqual([]);
    expect(cues(timed, "turn").filter(({ cue }) => cue.unit === "s1")).toEqual([]);
  });

  it("scene: the quake reaches each ring in turn", () => {
    const struck = cues(QUAKE().timed, "struck").map(({ at, cue }) => [cue.unit, at]);
    expect(struck).toEqual([
      ["s1", 120],
      ["s2", 240],
      ["s3", 360],
    ]);
  });

  it("scene: a focus draws a tether to each unit it holds, and fades them when it ends", () => {
    const held = PARALYZE().timed;
    const tethers = cues(held, "tether");
    expect(tethers.map(({ cue }) => [cue.caster, cue.target]).sort()).toEqual([
      ["n1", "s1"],
      ["n1", "s2"],
      ["n1", "s3"],
    ]);
    // Review: the tethers started only as the spell landed, so nothing moved for its first 300 ms.
    // They draw out from its start and reach the units at 300, when the results begin.
    for (const { at, duration } of tethers) expect([at, at + duration]).toEqual([0, 300]);
    const landed = cues(held, "marked").map(({ at, cue }) => [cue.unit, at]);
    for (const target of ["s1", "s2", "s3"]) expect(landed).toContainEqual([target, 300]);

    const { timed } = released();
    const untethers = cues(timed, "untether");
    expect(untethers.map(({ cue }) => cue.target).sort()).toEqual(["s1", "s2", "s3"]);
    for (const { at } of untethers) expect(at).toBe(0);
    const marked = cues(timed, "marked");
    expect(marked.map(({ cue }) => cue.unit).sort()).toEqual(["s1", "s2", "s3"]);
    for (const { at } of marked) expect(at).toBe(0);
    expect(cues(timed, "step")[0]?.at).toBe(0);
  });

  // Review: the arrow and the fireball flew to the end of their line, past the unit they hit.
  it("scene: an arrow or a fireball flies to the first unit on its line", () => {
    const missile = (type: UnitType, aimed: Tile, south: Tile[]) => {
      const { timed } = shown(
        arena(
          [[type, 5, 5], NORTH_SPARE],
          [...south.map(({ x, y }): Piece => ["knight", x, y]), SOUTH_SPARE],
        ),
        [attack("n1", aimed.x, aimed.y)],
      );
      return {
        to: cues(timed, "missile").map(({ cue }) => cue.to),
        struck: cues(timed, "struck").map(({ cue }) => cue.unit),
      };
    };
    const near = { x: 5, y: 7 };
    const hit = { to: [near], struck: ["s1"] };
    expect(missile("scout", { x: 5, y: 9 }, [near, { x: 5, y: 9 }])).toEqual(hit);
    expect(missile("dragon-tyrant", { x: 5, y: 6 }, [near])).toEqual(hit);
    expect(missile("dragon-tyrant", { x: 5, y: 6 }, [])).toEqual({
      to: [{ x: 5, y: 8 }],
      struck: [],
    });
  });

  // Review: a tether held through a walk jumped to where the unit would end before it got there.
  it("scene: a focus held while its unit walks lets go as it sets off and holds where it stops", () => {
    const { timed, after } = ARMORED_WALK();
    expect(unitOf(after, "n1").focus?.targets).toEqual(["n2"]);
    const ends = (kind: "tether" | "untether") =>
      cues(timed, kind).map(({ at, cue }) => [cue.caster, cue.target, at]);
    expect(ends("untether")).toEqual([["n1", "n2", 0]]);
    expect(ends("tether")).toEqual([["n1", "n2", sceneLength(cues(timed, "step"))]]);
  });

  it("scene: an attacker that turns to its target turns first", () => {
    const { timed } = SCOUT_EAST();
    expect(
      on(timed, "n1")
        .filter(({ cue }) => cue.kind === "turn")
        .map(({ at }) => at),
    ).toEqual([0]);
    expect(cues(timed, "missile").map(({ at }) => at)).toEqual([120]);
  });

  it("scene: a change of facing turns the unit", () => {
    const { timed } = FACE();
    expect(cues(timed, "turn").map(({ at, cue }) => [cue.unit, at])).toEqual([["n1", 0]]);
    expect(cues(timed, "notice")).toHaveLength(1);
  });

  it("scene: the turn's end and the game's end rise as notices", () => {
    const passed = PASSED();
    const notices = cues(passed.timed, "notice");
    expect(notices.map(({ cue }) => cue.words)).toEqual(["South's turn"]);
    expect(passed.after.toMove).toBe("south");
    const others = passed.timed.filter(({ cue }) => cue.kind !== "notice");
    expect(notices[0]?.at).toBe(sceneLength(others));

    const ended = cues(SURRENDER().timed, "notice");
    expect(ended.map(({ cue }) => cue.words)).toEqual(["North wins"]);
  });

  it("scene: every event type has a cue", () => {
    const types: Record<GameEvent["type"], true> = {
      move: true,
      attack: true,
      hit: true,
      block: true,
      heal: true,
      effect: true,
      stun: true,
      summon: true,
      destroyed: true,
      "turn-end": true,
      result: true,
    };
    const all = [
      WALK(),
      THROUGH(),
      TELEPORT(),
      ...TYPES.map(ordinary),
      DESPERATION(),
      QUAKE(),
      ENRAGED(),
      DESTROYED(),
      SIDE_ON(BLOCKS),
      PARALYZE(),
      released(),
      SCOUT_EAST(),
      FACE(),
      PASSED(),
      SURRENDER(),
    ];
    const seen = new Set(all.flatMap(({ events }) => events.map((event) => event.type)));
    expect([...seen].sort()).toEqual(Object.keys(types).sort());

    for (const { before, events, timed } of all) {
      for (const event of events) {
        if (event.type === "turn-end" || event.type === "result") {
          expect(cues(timed, "notice"), event.type).toHaveLength(1);
          continue;
        }
        const id = event.unit;
        const was = unitIn(before, id);
        const at = (tile: Tile) => !!was && tile.x === was.x && tile.y === was.y;
        const names = timed.some(({ cue }) => {
          if ("unit" in cue && cue.unit === id) return true;
          if ("caster" in cue && (cue.caster === id || cue.target === id)) return true;
          if ("from" in cue && at(cue.from)) return true;
          if (cue.kind === "ring" && at(cue.at)) return true;
          return cue.kind === "burst" && cue.tiles.some(at);
        });
        expect(names, `${event.type} ${id}`).toBe(true);
      }
    }
  });

  it("scene: two labels on one unit stack", () => {
    const { before, events, after } = SIDE_ON();
    const hit = events.find((event) => event.type === "hit");
    if (!hit) throw new Error("the knight's attack hit nothing");
    const twice = [
      ...events.slice(0, events.indexOf(hit) + 1),
      hit,
      ...events.slice(events.indexOf(hit) + 1),
    ];
    const struck = cues(scene(before, twice, after), "struck").filter(
      ({ cue }) => cue.unit === "s1",
    );
    expect(struck.map(({ cue }) => cue.rank)).toEqual([0, 1]);
  });

  it("scene: Fast is the same scene, read at half speed", () => {
    expect(scene.length).toBe(3);
    expect(sceneLength(WALK().timed)).toBe(450);
  });

  it("scene: no command's animation lasts longer than two and a half seconds", () => {
    const longest = LONGEST();
    for (const [name, { timed }] of longest) {
      expect(sceneLength(timed), name).toBeLessThanOrEqual(2500);
    }
    // Each position does what its name says.
    const count = (index: number, kind: Cue["kind"]) =>
      cues(longest[index]?.[1].timed ?? [], kind).length;
    expect(cues(longest[0]?.[1].timed ?? [], "step")).toHaveLength(4);
    expect(count(2, "destroyed")).toBe(2);
    expect(count(5, "notice")).toBe(1);
    expect(count(3, "struck")).toBe(12);
    expect(count(4, "grows")).toBe(16);
    expect(count(5, "tether")).toBe(8);
    expect(longest[6]?.[1].after.result).not.toBeNull();
    // Review: an attacker letting go of a focus waited for its badge to fade before it turned.
    const released = longest[7]?.[1].timed ?? [];
    expect(cues(released, "marked").map(({ at, cue }) => [cue.unit, at])).toEqual([["n1", 0]]);
    expect(cues(released, "turn").map(({ at }) => at)).toEqual([0]);
    expect(cues(released, "notice").map(({ cue }) => cue.words)).toEqual(["North wins"]);
  });

  it("scene: no two flashes start within a third of a second", () => {
    const all = [
      ...LONGEST().map(([, each]) => each),
      ...TYPES.map(ordinary),
      DESPERATION(),
      QUAKE(),
      ENRAGED(),
    ];
    for (const { timed } of all) {
      const starts = flashes(timed);
      starts
        .slice(1)
        .forEach((at, index) =>
          expect(at - (starts[index] ?? -Infinity)).toBeGreaterThanOrEqual(333),
        );
    }
  });
});
