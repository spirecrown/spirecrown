import type { Command, GameState } from "@spirecrown/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createThinker } from "../src/thinker";
import { KNIGHT, newMatch } from "./helpers";

const PASS: Command = { type: "pass" };

/** A stand-in worker that records what it is sent and answers only when told to. */
function fakeWorker() {
  const worker = {
    sent: [] as unknown[],
    terminated: false,
    onmessage: null as ((event: { data: Command }) => void) | null,
    onerror: null as (() => void) | null,
    postMessage(request: unknown) {
      worker.sent.push(request);
    },
    terminate() {
      worker.terminated = true;
    },
    answer(command: Command) {
      worker.onmessage?.({ data: command });
    },
  };
  return worker;
}

function request(): { state: GameState; level: "hard"; seed: number } {
  return { state: newMatch(KNIGHT, KNIGHT).match.state, level: "hard", seed: 1 };
}

describe("thinker: asking the worker", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("thinker: resolves with the worker's answer", async () => {
    const worker = fakeWorker();
    const thinker = createThinker(() => worker as unknown as Worker);
    const answer = thinker.think(request());
    worker.answer(PASS);
    await expect(answer).resolves.toEqual(PASS);
    expect(worker.sent).toHaveLength(1);
  });

  // Review: a worker that cannot be made rejects, rather than throwing past the caller.
  it("thinker: rejects when the worker cannot be made", async () => {
    const thinker = createThinker(() => {
      throw new Error("no workers here");
    });
    await expect(thinker.think(request())).rejects.toThrow();
  });

  // Review: an answer that never comes ends in a rejection at the deadline, and a fresh worker.
  it("thinker: rejects at the deadline and ends the worker", async () => {
    const worker = fakeWorker();
    const thinker = createThinker(() => worker as unknown as Worker, 10_000);
    const answer = thinker.think(request());
    vi.advanceTimersByTime(10_000);
    await expect(answer).rejects.toThrow();
    expect(worker.terminated).toBe(true);
  });

  it("thinker: stop rejects the question in flight", async () => {
    const worker = fakeWorker();
    const thinker = createThinker(() => worker as unknown as Worker);
    const answer = thinker.think(request());
    thinker.stop();
    await expect(answer).rejects.toThrow();
    expect(worker.terminated).toBe(true);
  });
});
