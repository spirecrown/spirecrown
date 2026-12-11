import type { Command, GameState, Level } from "@spirecrown/engine";

/** What the page asks for: a choice for the state, at the level, with draws from the seed. */
export interface Request {
  state: GameState;
  level: Level;
  seed: number;
}

/** What the Worker posts: "ready" once, when the engine has loaded, then a command per request. */
export type Reply = "ready" | Command;

/** How long Hard may search for one command: the budget the roadmap sets for a phone-class CPU. */
export const THINK_MS = 2_000;

// The search runs here so that the page never freezes while the computer thinks. The engine
// starts loading at once, and the listener is in place before it has loaded, since the page may
// ask at once; a request that comes first waits for the engine. "ready" lets the page start its
// deadline only once the engine can search. A failure reaches the page's `onerror`, as a thrown
// error would. `THINK_MS` keeps Hard within its budget on any device; `thinker.ts`'s 10 s deadline
// stays as the backstop for a Worker that hangs.
const engine = import("@spirecrown/engine");

function post(reply: Reply): void {
  postMessage(reply);
}

engine.then(
  () => post("ready"),
  (error: unknown) => reportError(error),
);

async function choose({ state, level, seed }: Request): Promise<void> {
  const { chooseCommand } = await engine;
  post(chooseCommand(state, { level, seed, thinkMs: THINK_MS }));
}

addEventListener("message", (event: MessageEvent<Request>) => {
  choose(event.data).catch((error: unknown) => reportError(error));
});
