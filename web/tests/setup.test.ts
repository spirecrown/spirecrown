// The setup module is not specified beyond "the new-game dialog and its stored choice", so the
// tests fix a small API:
//   loadSetup(storage: Pick<Storage, "getItem">): Setup
//   saveSetup(storage: Pick<Storage, "setItem">, setup: Setup): void
//   Setup = { opponent: "human" | "computer"; level: Level; side: "north" | "south" | "random" }
// A missing or malformed stored choice loads as the default, { computer, normal, random }.
import { describe, expect, it } from "vitest";
import { loadSetup, resolveSetup, saveSetup, siteStorage } from "../src/setup";
import type { Setup } from "../src/setup";

const DEFAULT: Setup = { opponent: "computer", level: "normal", side: "random" };

/** A storage that keeps what it is given, under whatever key the module chooses. */
function memory() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

describe("setup: the new-game dialog's stored choice", () => {
  // Plan: the setup dialog stores and restores its choice.
  it("setup: a saved choice loads back as it was saved", () => {
    const storage = memory();
    for (const setup of [
      { opponent: "human", level: "hard", side: "north" },
      { opponent: "computer", level: "easy", side: "south" },
    ] satisfies Setup[]) {
      saveSetup(storage, setup);
      expect(loadSetup(storage)).toEqual(setup);
    }
  });

  // Plan: the dialog remembers the answers, and with none the choice is the default.
  it("setup: nothing stored loads as the default", () => {
    expect(loadSetup({ getItem: () => null })).toEqual(DEFAULT);
  });

  it("setup: a malformed stored choice loads as the default", () => {
    for (const stored of ["not json {", "42", JSON.stringify({ opponent: "robot", level: 5 })]) {
      expect(loadSetup({ getItem: () => stored })).toEqual(DEFAULT);
    }
  });
});

describe("setup: the game a choice starts", () => {
  /** A random that must not be drawn from. */
  const never = () => {
    throw new Error("the side was drawn at random");
  };

  // Plan: the setup dialog starts the game it describes.
  it("setup: another player here makes both sides human, with no computer", () => {
    const game = resolveSetup({ opponent: "human", level: "hard", side: "random" }, never);
    expect(game).toEqual({ humans: ["north", "south"], computer: null, level: "hard" });
  });

  it("setup: against the computer, the player takes the side chosen and the computer the other", () => {
    expect(resolveSetup({ opponent: "computer", level: "easy", side: "north" }, never)).toEqual({
      humans: ["north"],
      computer: "south",
      level: "easy",
    });
    expect(resolveSetup({ opponent: "computer", level: "hard", side: "south" }, never)).toEqual({
      humans: ["south"],
      computer: "north",
      level: "hard",
    });
  });

  it("setup: a random side is drawn from the random given, North below one half", () => {
    const setup: Setup = { opponent: "computer", level: "normal", side: "random" };
    expect(resolveSetup(setup, () => 0.2)).toMatchObject({ humans: ["north"], computer: "south" });
    expect(resolveSetup(setup, () => 0.7)).toMatchObject({ humans: ["south"], computer: "north" });
  });
});

describe("setup: storage", () => {
  // Review: a browser that blocks site data throws on reading localStorage; the page still runs.
  it("setup: when the page's storage cannot be read, a stand-in keeps the choice for the visit", () => {
    const storage = siteStorage(() => {
      throw new Error("SecurityError: site data is blocked");
    });
    const setup: Setup = { opponent: "computer", level: "hard", side: "north" };
    saveSetup(storage, setup);
    expect(loadSetup(storage)).toEqual(setup);
  });
});
