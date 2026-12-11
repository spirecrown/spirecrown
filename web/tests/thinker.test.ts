import type { GameState } from "@spirecrown/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Reply } from "../src/opponent-worker";
import { createThinker } from "../src/thinker";
import { KNIGHT, newMatch } from "./helpers";

const PASS: Reply = { type: "pass" };

/** A stand-in worker that records what it is sent and answers only when told to. */
function fakeWorker() {
  const worker = {
    sent: [] as unknown[],
    terminated: false,
    onmessage: null as ((event: { data: Reply }) => void) | null,
    onerror: null as (() => void) | null,
    postMessage(request: unknown) {
      worker.sent.push(request);
    },
    terminate() {
      worker.terminated = true;
    },
    answer(reply: Reply) {
      worker.onmessage?.({ data: reply });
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
    worker.answer("ready");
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
    worker.answer("ready");
    vi.advanceTimersByTime(10_000);
    await expect(answer).rejects.toThrow();
    expect(worker.terminated).toBe(true);
  });

  // Review: the deadline ran from the first request, so a new worker's download of the engine
  // counted against the computer's turn. It runs from "ready" for a new worker, and from the
  // request once the worker is ready.
  it("thinker: the deadline starts when a new worker is ready, and at once after that", async () => {
    const worker = fakeWorker();
    const thinker = createThinker(() => worker as unknown as Worker, 10_000);
    let settled = false;
    const first = thinker.think(request()).finally(() => (settled = true));
    vi.advanceTimersByTime(60_000);
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(worker.terminated).toBe(false);
    worker.answer("ready");
    vi.advanceTimersByTime(9_999);
    worker.answer(PASS);
    await expect(first).resolves.toEqual(PASS);

    const second = thinker.think(request());
    vi.advanceTimersByTime(10_000);
    await expect(second).rejects.toThrow();
    expect(worker.terminated).toBe(true);
  });

  it("thinker: a worker that fails while loading is ended, and the question rejects", async () => {
    const worker = fakeWorker();
    const thinker = createThinker(() => worker as unknown as Worker);
    const answer = thinker.think(request());
    worker.onerror?.();
    await expect(answer).rejects.toThrow();
    expect(worker.terminated).toBe(true);
  });

  // Review: a new game's first question, asked while the last game's search ran, took that search's
  // answer, and the old question's deadline later ended the worker under a third. The new question
  // ends the old search and gets an answer of its own.
  it("thinker: a question asked while another is unanswered ends that search", async () => {
    const workers: ReturnType<typeof fakeWorker>[] = [];
    const thinker = createThinker(() => {
      workers.push(fakeWorker());
      return workers.at(-1) as unknown as Worker;
    }, 10_000);
    const old = thinker.think(request());
    workers[0]?.answer("ready");
    vi.advanceTimersByTime(5_000);
    const fresh = thinker.think(request());
    await expect(old).rejects.toThrow();
    expect(workers[0]?.terminated).toBe(true);
    workers[0]?.answer({ type: "timeout" });
    workers[1]?.answer("ready");
    workers[1]?.answer(PASS);
    await expect(fresh).resolves.toEqual(PASS);

    const third = thinker.think(request());
    vi.advanceTimersByTime(9_999);
    expect(workers[1]?.terminated).toBe(false);
    workers[1]?.answer(PASS);
    await expect(third).resolves.toEqual(PASS);
    expect(workers).toHaveLength(2);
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
