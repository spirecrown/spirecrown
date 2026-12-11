// @vitest-environment jsdom
//
// countGames on a page of its own: each test opens a fresh jsdom window, so the `pagehide`
// listener one test adds never hears another's. The matches are real, played with their own
// methods on a clock the test winds.
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { endedCount, PROTOCOL_VERSION, startedCount } from "@spirecrown/protocol";
import type { GameCount } from "@spirecrown/protocol";
import { countGames } from "../src/counts";
import type { LocalGame } from "../src/counts";
import { KNIGHT, newMatch } from "./helpers";

function openPage() {
  const { window } = new JSDOM("", { url: "http://localhost:3000/play.html" });
  const send = vi.fn<(count: GameCount) => void>();
  const counts = countGames(window as unknown as Window, send);
  const leave = () => window.dispatchEvent(new window.Event("pagehide"));
  return { send, counts, leave };
}

/** A game against the computer on Easy, which plays North. */
function againstComputer(): LocalGame & { wind: (seconds: number) => void } {
  const { match, wind } = newMatch(KNIGHT, KNIGHT, "south", undefined, ["south"]);
  return { match, computer: "north", level: "easy", wind };
}

const sent = (send: ReturnType<typeof openPage>["send"]) => send.mock.calls.map(([count]) => count);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("counts: what the page sends", () => {
  it("counts: a game against the computer is counted when it starts", () => {
    const { send, counts } = openPage();
    counts.start(againstComputer());
    expect(sent(send)).toEqual([startedCount("computer", "easy")]);
  });

  it("counts: a game at one screen has no level", () => {
    const { send, counts } = openPage();
    counts.start({ match: newMatch(KNIGHT, KNIGHT).match, computer: null, level: "hard" });
    expect(sent(send)).toEqual([startedCount("screen", "")]);
  });

  it("counts: the end is sent once, when the game has a result", () => {
    const { send, counts } = openPage();
    const game = againstComputer();
    counts.start(game);
    counts.update();
    expect(send).toHaveBeenCalledOnce();

    game.match.surrender();
    counts.update();
    expect(sent(send).slice(1)).toEqual([
      {
        event: "game-ended",
        mode: "computer",
        level: "easy",
        ending: "surrender",
        winner: "computer",
        turns: game.match.state.turn,
      },
    ]);
    counts.update();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("counts: a game the clock ends is counted as a timeout", () => {
    const { send, counts } = openPage();
    const game = againstComputer();
    counts.start(game);
    game.wind(300);
    game.match.tick();
    counts.update();
    expect(sent(send).at(-1)).toMatchObject({ ending: "timeout", winner: "computer" });
  });

  it("counts: a new game leaves the unfinished one, then is counted", () => {
    const { send, counts } = openPage();
    const first = againstComputer();
    first.match.endTurn();
    const second: LocalGame = {
      match: newMatch(KNIGHT, KNIGHT).match,
      computer: null,
      level: "normal",
    };
    counts.start(first);
    counts.start(second);
    expect(sent(send)).toEqual([
      startedCount("computer", "easy"),
      endedCount("computer", "easy", first.match.state, false, "north"),
      startedCount("screen", ""),
    ]);
    expect(sent(send)[1]).toMatchObject({ ending: "left", turns: first.match.state.turn });
  });

  it("counts: leaving local play for an online game leaves the game", () => {
    const { send, counts } = openPage();
    counts.start(againstComputer());
    counts.start(null);
    expect(sent(send).map(({ event, ending }) => [event, ending])).toEqual([
      ["game-started", ""],
      ["game-ended", "left"],
    ]);
  });

  it("counts: pagehide leaves the game in progress, once", () => {
    const { send, counts, leave } = openPage();
    counts.start(againstComputer());
    leave();
    leave();
    expect(sent(send).map(({ ending }) => ending)).toEqual(["", "left"]);

    const after = openPage();
    const game = againstComputer();
    after.counts.start(game);
    game.match.surrender();
    after.counts.update();
    after.leave();
    expect(sent(after.send).map(({ ending }) => ending)).toEqual(["", "surrender"]);
  });

  it("counts: counts are posted quietly to the versioned /api/counts", async () => {
    // Not a vi.fn, which would handle the rejection itself to record it.
    const calls: Parameters<typeof fetch>[] = [];
    vi.stubGlobal("fetch", (...args: Parameters<typeof fetch>) => {
      calls.push(args);
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    const { window } = new JSDOM("", { url: "http://localhost:3000/play.html" });
    vi.stubGlobal("location", window.location);
    const counts = countGames(window as unknown as Window);
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);

    counts.start(againstComputer());
    await new Promise((resolve) => setTimeout(resolve, 50));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(calls.map(([address, init]) => [String(address), init])).toEqual([
      [
        `http://localhost:3000/api/counts?v=${PROTOCOL_VERSION}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(startedCount("computer", "easy")),
          keepalive: true,
        },
      ],
    ]);
  });
});
