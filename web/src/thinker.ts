import type { Command } from "@spirecrown/engine";
import type { Reply, Request } from "./opponent-worker";

/**
 * How long the computer may think before its turn is given up as a pass: well past `THINK_MS`, so
 * it catches only a Worker that has stopped answering.
 */
export const DEADLINE_MS = 10_000;

/**
 * Asks a worker for the computer's commands, one request at a time: a request made while another
 * is unanswered ends that one's search, whose position the game has left, so its answer can't
 * reach the new request. The deadline runs from the request, or, while a new worker is still
 * loading the engine, from when it says it's ready, so a slow download doesn't cost the computer
 * its turn. A worker that fails, or that misses the deadline, is ended and replaced at the next
 * request; every failure rejects.
 */
export function createThinker(spawn: () => Worker, deadline = DEADLINE_MS) {
  let worker: Worker | null = null;
  let ready = false;
  /** Rejects the unanswered request, if there is one. */
  let abandon: (() => void) | null = null;

  /** Ends any search in progress, so that no answer reaches a game it was not asked for. */
  function stop(): void {
    worker?.terminate();
    worker = null;
    abandon?.();
    abandon = null;
  }

  /** The worker, made if there is none; its "ready" is kept even if it comes before a request. */
  function current(): Worker {
    if (!worker) {
      worker = spawn();
      ready = false;
      worker.onmessage = (event: MessageEvent<Reply>) => {
        if (event.data === "ready") ready = true;
      };
      worker.onerror = stop;
    }
    return worker;
  }

  /**
   * Starts a worker loading the engine as a game begins, so that the computer's first turn doesn't
   * wait for it, whichever side moves first. One that can't be made is left for the first request
   * to report.
   */
  function warm(): void {
    try {
      current();
    } catch {
      // The first request makes it again, and rejects.
    }
  }

  function think(request: Request): Promise<Command> {
    if (abandon) stop();
    return new Promise((resolve, reject) => {
      const searcher = current();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const startClock = () => (timer = setTimeout(stop, deadline));
      if (ready) startClock();
      abandon = () => {
        clearTimeout(timer);
        reject(new Error("The search was stopped."));
      };
      searcher.onmessage = (event: MessageEvent<Reply>) => {
        if (event.data === "ready") {
          ready = true;
          startClock();
        } else {
          clearTimeout(timer);
          abandon = null;
          resolve(event.data);
        }
      };
      searcher.postMessage(request);
    });
  }

  return { think, warm, stop };
}
