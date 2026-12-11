import { readFileSync } from "node:fs";
import { chooseCommand } from "@spirecrown/engine";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Request } from "../src/opponent-worker";
import { DEFAULT_TEAM, newMatch } from "./helpers";

/** A stand-in for the Worker's global scope: it keeps the listeners and what the Worker posts. */
function workerScope() {
  const listeners: ((event: { data: Request }) => void)[] = [];
  const posted: unknown[] = [];
  const scope = {
    addEventListener(type: string, listener: (event: { data: Request }) => void) {
      if (type === "message") listeners.push(listener);
    },
    postMessage(message: unknown) {
      posted.push(message);
    },
  };
  vi.stubGlobal("self", scope);
  vi.stubGlobal("addEventListener", scope.addEventListener);
  vi.stubGlobal("postMessage", scope.postMessage);
  return { listeners, posted };
}

/** Makes the engine load only once `finish` is called, as its WebAssembly does over a network. */
function slowEngine() {
  const engine = { loaded: false, finish: (): void => undefined };
  const arrived = new Promise<void>((resolve) => (engine.finish = resolve));
  vi.doMock("@spirecrown/engine", async () => {
    await arrived;
    engine.loaded = true;
    return vi.importActual("@spirecrown/engine");
  });
  return engine;
}

afterEach(() => {
  vi.doUnmock("@spirecrown/engine");
  vi.resetModules();
  vi.unstubAllGlobals();
});

describe("opponent-worker: the computer's Worker", () => {
  // Plan: a request posted before the engine has loaded is answered. The Worker registers its
  // message listener before it loads the engine, by importing the engine inside the handler.
  it("opponent-worker: a request posted before the engine has loaded is answered", async () => {
    const request: Request = {
      state: newMatch(DEFAULT_TEAM, DEFAULT_TEAM).match.state,
      level: "hard",
      seed: 20261209,
    };
    const { listeners, posted } = workerScope();
    const engine = slowEngine();

    const worker = import("../src/opponent-worker");
    await vi.waitFor(() => expect(listeners).toHaveLength(1));
    expect(engine.loaded).toBe(false);

    listeners[0]?.({ data: request });
    engine.finish();
    // Review: the Worker says "ready" once the engine has loaded, so the page's deadline leaves
    // out the download; the answer comes after it.
    await vi.waitFor(() => expect(posted).toHaveLength(2));
    // Plan: the Worker calls chooseCommand(state, { level, seed, thinkMs }), passing THINK_MS.
    const { state, level, seed } = request;
    const { THINK_MS } = await worker;
    expect(posted).toEqual(["ready", chooseCommand(state, { level, seed, thinkMs: THINK_MS })]);
  });

  // Plan: the roadmap's budget, 2 seconds a command, reaches the engine as thinkMs.
  it("opponent-worker: Hard is given 2 seconds a command", async () => {
    const calls: Parameters<typeof chooseCommand>[] = [];
    vi.doMock("@spirecrown/engine", async () => {
      const actual =
        await vi.importActual<typeof import("@spirecrown/engine")>("@spirecrown/engine");
      return {
        ...actual,
        chooseCommand: (...args: Parameters<typeof chooseCommand>) => {
          calls.push(args);
          return actual.chooseCommand(...args);
        },
      };
    });
    const { listeners, posted } = workerScope();
    const { THINK_MS } = await import("../src/opponent-worker");
    expect(THINK_MS).toBe(2000);
    await vi.waitFor(() => expect(listeners).toHaveLength(1));
    const state = newMatch(DEFAULT_TEAM, DEFAULT_TEAM).match.state;
    listeners[0]?.({ data: { state, level: "hard", seed: 1 } });
    await vi.waitFor(() => expect(posted).toHaveLength(2));
    expect(calls).toEqual([[state, { level: "hard", seed: 1, thinkMs: 2000 }]]);
  });

  // Plan: Vite builds Workers as ES modules (`worker.format: "es"`): the default format can't hold
  // a dynamic import.
  it("web/vite.config.ts: Workers are built as ES modules", () => {
    const config = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8");
    expect(config).toMatch(/worker:\s*\{\s*format:\s*"es"/);
  });
});
