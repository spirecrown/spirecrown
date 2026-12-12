import type { Command } from "@spirecrown/engine";
import { describe, expect, it, vi } from "vitest";
import { pause, PACE_MS, playTurn } from "../src/computer";
import { KNIGHT, newMatch } from "./helpers";

const COULD_NOT_CHOOSE = "The computer could not choose a command, so it passes.";

/** South is the computer and moves first, so its knight s1 starts on (5, 6). */
function computerFirst() {
  return newMatch(KNIGHT, KNIGHT, "south", undefined, ["north"]);
}

/** A choose that gives the commands in order, and a wait that never waits; both note their calls. */
function scripted(...commands: Command[]) {
  const calls: string[] = [];
  const left = [...commands];
  const choose = async () => {
    calls.push("choose");
    const next = left.shift();
    if (!next) throw new Error("the test ran out of commands");
    return next;
  };
  const wait = async () => {
    calls.push("wait");
  };
  return { choose, wait, calls };
}

describe("playTurn: the computer's turn", () => {
  // Plan: playTurn plays commands until the turn passes, and waits between them.
  it("playTurn: plays commands until the turn passes, waiting between them", async () => {
    const { match } = computerFirst();
    const { choose, wait, calls } = scripted(
      { type: "move", unit: "s1", to: { x: 5, y: 7 } },
      { type: "face", unit: "s1", direction: "S" },
    );
    await playTurn(match, "south", choose, wait);
    expect(calls.filter((call) => call === "choose")).toHaveLength(2);
    const between = calls.slice(calls.indexOf("choose") + 1, calls.lastIndexOf("choose"));
    expect(between).toContain("wait");
    expect(match.state.toMove).toBe("north");
    expect(match.state.units.find((each) => each.id === "s1")).toMatchObject({ x: 5, y: 7 });
  });

  // Plan: playTurn runs until the turn passes or the game ends.
  it("playTurn: stops when the game ends", async () => {
    const { match } = computerFirst();
    const { choose, wait, calls } = scripted({ type: "surrender", side: "south" });
    await playTurn(match, "south", choose, wait);
    expect(calls.filter((call) => call === "choose")).toHaveLength(1);
    expect(match.state.result).toEqual({ kind: "win", winner: "north", by: "surrender" });
  });

  // Plan: playTurn passes if choose throws, with the line the log shows.
  it("playTurn: passes if choose throws, and says so in the log", async () => {
    const { match } = computerFirst();
    const choose = async (): Promise<Command> => {
      throw new Error("the worker failed");
    };
    const { wait } = scripted();
    await playTurn(match, "south", choose, wait);
    expect(match.state.toMove).toBe("north");
    expect(match.state.result).toBeNull();
    expect(match.log).toContain(COULD_NOT_CHOOSE);
  });

  // Review: a choose that throws before it returns a promise still ends in a pass.
  it("playTurn: passes if choose throws at once, before returning a promise", async () => {
    const { match } = computerFirst();
    const choose = (): Promise<Command> => {
      throw new Error("the worker could not be made");
    };
    const { wait } = scripted();
    await playTurn(match, "south", choose, wait);
    expect(match.state.toMove).toBe("north");
    expect(match.log).toContain(COULD_NOT_CHOOSE);
  });

  // Review: a command the rules refuse becomes a pass, and the player sees no refusal.
  it("playTurn: passes if the rules refuse the command chosen, and shows the player nothing", async () => {
    const { match } = computerFirst();
    const { choose, wait } = scripted({ type: "move", unit: "s1", to: { x: 0, y: 0 } });
    await playTurn(match, "south", choose, wait);
    expect(match.state.toMove).toBe("north");
    expect(match.log).toContain(COULD_NOT_CHOOSE);
    expect(match.view().message).toBeNull();
  });

  // Review: once a new game has begun, an answer for the old one is dropped.
  it("playTurn: plays nothing once stale says a new game has begun", async () => {
    const { match } = computerFirst();
    const before = match.state;
    let stale = false;
    const choose = async (): Promise<Command> => {
      stale = true;
      return { type: "pass" };
    };
    const { wait } = scripted();
    await playTurn(match, "south", choose, wait, () => stale);
    expect(match.state).toBe(before);
  });
});

describe("pause: the time before the computer's next command", () => {
  // Animation plan: the computer's next command waits until the animation ends and at least 700
  // ms have passed.
  it("pause: waits for the board to be still, and never less than 700 ms", async () => {
    vi.useFakeTimers();
    const resolvedAt = async (idle: () => Promise<void>) => {
      const start = Date.now();
      let done = -1;
      void pause(idle).then(() => (done = Date.now() - start));
      for (let ms = 0; ms < 2000 && done < 0; ms += 50) await vi.advanceTimersByTimeAsync(50);
      return done;
    };
    const slow = () => new Promise<void>((resolve) => setTimeout(resolve, 1200));
    expect(await resolvedAt(slow)).toBe(1200);
    expect(await resolvedAt(() => Promise.resolve())).toBe(PACE_MS);
    expect(PACE_MS).toBe(700);
    vi.useRealTimers();
  });
});
