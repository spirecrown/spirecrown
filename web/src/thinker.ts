import type { Command } from "@spirecrown/engine";
import type { Reply, Request } from "./opponent-worker";

/** How long the computer may think before its turn is given up as a pass. */
export const DEADLINE_MS = 10_000;

/**
 * Asks a worker for the computer's commands, one request at a time. The deadline runs from the
 * request, or, while a new worker is still loading the engine, from when it says it's ready, so a
 * slow download doesn't cost the computer its turn. A worker that fails, or that misses the
 * deadline, is ended and replaced at the next request; every failure rejects.
 */
export function createThinker(spawn: () => Worker, deadline = DEADLINE_MS) {
  let worker: Worker | null = null;
  let ready = false;
  let abandon = () => {};

  /** Ends any search in progress, so that no answer reaches a game it was not asked for. */
  function stop(): void {
    worker?.terminate();
    worker = null;
    abandon();
  }

  function think(request: Request): Promise<Command> {
    return new Promise((resolve, reject) => {
      if (!worker) {
        worker = spawn();
        ready = false;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const startClock = () => (timer = setTimeout(stop, deadline));
      if (ready) startClock();
      abandon = () => {
        clearTimeout(timer);
        reject(new Error("The search was stopped."));
      };
      worker.onmessage = (event: MessageEvent<Reply>) => {
        if (event.data === "ready") {
          ready = true;
          startClock();
        } else {
          clearTimeout(timer);
          resolve(event.data);
        }
      };
      worker.onerror = stop;
      worker.postMessage(request);
    });
  }

  return { think, stop };
}
