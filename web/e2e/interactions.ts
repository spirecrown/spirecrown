// Interaction time as INP measures it: each interaction's longest event, by the Event Timing API,
// on a CPU slowed through the DevTools Protocol (Chromium only).
import type { Page } from "@playwright/test";

/** INP's good line (web.dev/articles/inp). */
const GOOD_INTERACTION_MS = 200;

interface Interaction {
  target: string;
  start: number;
  duration: number;
  /** Milliseconds before the handlers ran, in them, and from them to the next frame shown. */
  parts: { waiting: number; handlers: number; drawing: number };
}

declare global {
  interface Window {
    __interactions: Map<number, Interaction>;
  }
  // Event Timing's option, which TypeScript's DOM types lack.
  interface PerformanceObserverInit {
    durationThreshold?: number;
  }
}

/**
 * How many times slower a phone's CPU is than this machine's: Lighthouse's own default, which it
 * calibrates to bring a high-end desktop to a mid-range phone
 * (github.com/GoogleChrome/lighthouse/blob/main/docs/throttling.md).
 */
const PHONE_SLOWDOWN = 4;

/**
 * Chrome with its GPU off, for `test.use`, so that it rasterizes on the CPU, as it does on a device
 * with no GPU it can use. CI's runners have no GPU, and there Chrome otherwise draws through
 * SwiftShader, a GPU emulated on the CPU, which took 180 ms to redraw the board after a tap where
 * rasterizing on the CPU took 15. A phone draws on its own GPU, which neither measures, and the CPU
 * slowdown reaches only the page's main thread, not rasterizing: so the test bounds the page's own
 * work on a phone's CPU, and its drawing only loosely.
 */
export const DRAWN_ON_THE_CPU = { launchOptions: { args: ["--disable-gpu"] } };

/** Slows the page's CPU to a phone's, `PHONE_SLOWDOWN` times slower than this machine's. */
export async function slowCpu(page: Page): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate: PHONE_SLOWDOWN });
}

/** Records every interaction of 16 ms or more from the page's first script on; call before `goto`. */
export async function recordInteractions(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const kept = new Map<number, Interaction>();
    window.__interactions = kept;
    // A tile by its name, as "e7", a button by its words, and anything else by the event's name.
    const named = (entry: PerformanceEventTiming): string => {
      const target = entry.target instanceof Element ? entry.target : null;
      const tile = target?.closest('[role="gridcell"]')?.getAttribute("aria-label");
      return tile?.split(":")[0] ?? target?.closest("button")?.textContent?.trim() ?? entry.name;
    };
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceEventTiming[]) {
        const id = entry.interactionId;
        if (id > 0 && entry.duration > (kept.get(id)?.duration ?? -1)) {
          kept.set(id, {
            target: named(entry),
            start: entry.startTime,
            duration: entry.duration,
            parts: {
              waiting: Math.round(entry.processingStart - entry.startTime),
              handlers: Math.round(entry.processingEnd - entry.processingStart),
              drawing: Math.round(entry.startTime + entry.duration - entry.processingEnd),
            },
          });
        }
      }
    }).observe({ type: "event", durationThreshold: 16, buffered: true });
  });
}

/**
 * The interactions recorded so far, in the order they happened, from the page's `since` on (a
 * `performance.now()` time). An interaction is reported only once the frame after it is drawn, so
 * one that began earlier can still come in after `since`: filtering by when it began keeps it out.
 */
export async function interactions(page: Page, since = 0): Promise<Interaction[]> {
  return page.evaluate(
    (from) =>
      [...window.__interactions.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, each]) => each)
        .filter(({ start }) => start >= from),
    since,
  );
}

/**
 * The interactions over INP's good line, each as "click on e7: 232 ms (waiting 4, handlers 20,
 * drawing 208)".
 */
export function slowInteractions(recorded: Interaction[]): string[] {
  return recorded
    .filter(({ duration }) => duration > GOOD_INTERACTION_MS)
    .map(
      ({ target, duration, parts }) =>
        `click on ${target}: ${duration} ms (waiting ${parts.waiting}, handlers ${parts.handlers}, drawing ${parts.drawing})`,
    );
}
