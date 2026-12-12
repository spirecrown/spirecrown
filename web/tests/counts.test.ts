// @vitest-environment jsdom
//
// countGames on a page of its own: each test opens a fresh jsdom window, so the `pagehide`
// listener one test adds never hears another's. The matches are real, played with their own
// methods on a clock the test winds, and the lessons are run through their goals.
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  endedCount,
  lessonEnded,
  lessonStarted,
  PROTOCOL_VERSION,
  startedCount,
} from "@spirecrown/protocol";
import type { GameCount } from "@spirecrown/protocol";
import { countGames, lessonPlay, localGame } from "../src/counts";
import type { Counted } from "../src/counts";
import { LessonRun, startRun } from "../src/lesson";
import { KNIGHT, newMatch } from "./helpers";
import { drill, finishByGoals, meet, practice } from "./lesson-helpers";

function openPage() {
  const { window } = new JSDOM("", { url: "http://localhost:3000/play.html" });
  const send = vi.fn<(count: GameCount) => void>();
  const counts = countGames(window as unknown as Window, send);
  const leave = () => window.dispatchEvent(new window.Event("pagehide"));
  return { send, counts, leave };
}

/** A game against the computer on Easy, which plays North. */
function againstComputer() {
  const { match, wind } = newMatch(KNIGHT, KNIGHT, "south", undefined, ["south"]);
  return { counted: localGame(match, "north", "easy"), match, wind };
}

const sent = (send: ReturnType<typeof openPage>["send"]) => send.mock.calls.map(([count]) => count);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("counts: what the page sends", () => {
  it("counts: a game against the computer is counted when it starts", () => {
    const { send, counts } = openPage();
    counts.start(againstComputer().counted);
    expect(sent(send)).toEqual([startedCount("computer", "easy")]);
  });

  it("counts: a game at one screen has no level", () => {
    const { send, counts } = openPage();
    counts.start(localGame(newMatch(KNIGHT, KNIGHT).match, null, "hard"));
    expect(sent(send)).toEqual([startedCount("screen", "")]);
  });

  it("counts: the end is sent once, when the game has a result", () => {
    const { send, counts } = openPage();
    const game = againstComputer();
    counts.start(game.counted);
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
    counts.start(game.counted);
    game.wind(300);
    game.match.tick();
    counts.update();
    expect(sent(send).at(-1)).toMatchObject({ ending: "timeout", winner: "computer" });
  });

  it("counts: a new game leaves the unfinished one, then is counted", () => {
    const { send, counts } = openPage();
    const first = againstComputer();
    first.match.endTurn();
    const second: Counted = localGame(newMatch(KNIGHT, KNIGHT).match, null, "normal");
    counts.start(first.counted);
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
    counts.start(againstComputer().counted);
    counts.start(null);
    expect(sent(send).map(({ event, ending }) => [event, ending])).toEqual([
      ["game-started", ""],
      ["game-ended", "left"],
    ]);
  });

  it("counts: pagehide leaves the game in progress, once", () => {
    const { send, counts, leave } = openPage();
    counts.start(againstComputer().counted);
    leave();
    leave();
    expect(sent(send).map(({ ending }) => ending)).toEqual(["", "left"]);

    const after = openPage();
    const game = againstComputer();
    after.counts.start(game.counted);
    game.match.surrender();
    after.counts.update();
    after.leave();
    expect(sent(after.send).map(({ ending }) => ending)).toEqual(["", "surrender"]);
  });

  it("counts: a lesson is counted when it starts, and left with the steps met when the page is hidden", () => {
    const { send, counts, leave } = openPage();
    const run = new LessonRun(drill("recovery"));
    counts.start(lessonPlay(run));
    expect(sent(send)).toEqual([lessonStarted("recovery")]);
    meet(run);
    meet(run);
    counts.update();
    expect(send).toHaveBeenCalledOnce();
    leave();
    leave();
    expect(sent(send).slice(1)).toEqual([lessonEnded("recovery", 2, false)]);
  });

  it("counts: a finished lesson is counted once, as finished", async () => {
    const { send, counts, leave } = openPage();
    const run = new LessonRun(drill("moving"));
    counts.start(lessonPlay(run));
    await finishByGoals(run, () => {
      run.update();
      counts.update();
    });
    leave();
    expect(sent(send)).toEqual([
      lessonStarted("moving"),
      lessonEnded("moving", run.lesson.steps.length, true),
    ]);
  });

  it("counts: Start over counts the run it replaces as left, and a practice game only as a lesson", () => {
    const { send, counts } = openPage();
    const lesson = practice("first-game");
    const first = startRun(lesson);
    counts.start(lessonPlay(first));
    expect(first.match).toBeNull();
    const again = startRun(lesson, {}, first);
    counts.start(lessonPlay(again));
    expect(sent(send)).toEqual([
      lessonStarted("first-game"),
      lessonEnded("first-game", 0, false),
      lessonStarted("first-game"),
    ]);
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

    counts.start(againstComputer().counted);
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
