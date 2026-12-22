// Interaction time as INP measures it: each interaction's longest event, by the Event Timing API,
// on a CPU slowed through the DevTools Protocol (Chromium only).
import { test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { SLOWDOWN_VARIABLE } from "./global-setup.ts";

/** INP's good line (web.dev/articles/inp). */
const GOOD_INTERACTION_MS = 200;

export interface Interaction {
  target: string;
  start: number;
  duration: number;
  /**
   * Of the events shown in the frame its longest was shown in: milliseconds from the first one
   * to the first handler, from there to the last handler's end, and from there to that frame. A
   * click is a pointerdown, a pointerup, and a click, often shown in one frame, and the handlers
   * of all three come before the drawing.
   */
  parts: { waiting: number; handlers: number; drawing: number };
}

/** One of an interaction's events, as the page keeps it. */
interface Kept {
  start: number;
  duration: number;
  processingStart: number;
  processingEnd: number;
}

declare global {
  interface Window {
    __interactions: Map<number, { target: string; events: Kept[] }>;
  }
  // Event Timing's option, which TypeScript's DOM types lack.
  interface PerformanceObserverInit {
    durationThreshold?: number;
  }
}

/**
 * Chrome with its GPU off, for `test.use`, so that it rasterizes on the CPU, as it does on a device
 * with no GPU it can use. CI's runners have no GPU, and there Chrome otherwise draws through
 * SwiftShader, a GPU emulated on the CPU, which took 180 ms to redraw the board after a tap where
 * rasterizing on the CPU took 15. A phone draws on its own GPU, which neither measures, and the CPU
 * slowdown reaches only the page's main thread, not rasterizing: so the test bounds the page's own
 * work on a phone's CPU, and its drawing only loosely.
 */
export const DRAWN_ON_THE_CPU = { launchOptions: { args: ["--disable-gpu"] } };

/**
 * Slows the page's CPU to the budgets' phone's, by this machine's speed as the global setup
 * measured it, as Lighthouse CI does (scripts/phone-cpu.ts). It slows the page's main thread, not
 * its drawing or its workers. The slowdown is noted on the test, once.
 */
export async function slowCpu(page: Page): Promise<void> {
  const rate = Number(process.env[SLOWDOWN_VARIABLE]);
  if (!(rate >= 1)) {
    throw new Error(`No CPU slowdown in ${SLOWDOWN_VARIABLE}: run the global setup`);
  }
  const { annotations } = test.info();
  if (!annotations.some(({ type }) => type === "CPU slowdown")) {
    annotations.push({ type: "CPU slowdown", description: `${rate} times` });
  }
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate });
}

/** Records every interaction of 16 ms or more from the page's first script on; call before `goto`. */
export async function recordInteractions(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const kept: Window["__interactions"] = new Map();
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
        if (id > 0) {
          const seen = kept.get(id);
          const longest = Math.max(0, ...(seen?.events ?? []).map(({ duration }) => duration));
          kept.set(id, {
            target: seen && longest >= entry.duration ? seen.target : named(entry),
            events: [
              ...(seen?.events ?? []),
              {
                start: entry.startTime,
                duration: entry.duration,
                processingStart: entry.processingStart,
                processingEnd: entry.processingEnd,
              },
            ],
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
  const kept = await page.evaluate(() =>
    [...window.__interactions.entries()].sort(([a], [b]) => a - b).map(([, each]) => each),
  );
  return kept
    .map(({ target, events }) => ({
      target,
      events,
      start: Math.min(...events.map((e) => e.start)),
    }))
    .filter(({ start }) => start >= since)
    .map(({ target, events, start }) => {
      // The split is of the frame INP counts: the longest event's, and the events shown in it,
      // whose ends lie within the 8 ms an event's duration is rounded to, as web-vitals groups them.
      const longest = events.reduce((a, b) => (b.duration > a.duration ? b : a));
      const end = longest.start + longest.duration;
      const shown = events.filter((e) => Math.abs(e.start + e.duration - end) <= 8);
      const handlersStart = Math.min(...shown.map((e) => e.processingStart));
      const handlersEnd = Math.max(...shown.map((e) => e.processingEnd));
      return {
        target,
        start,
        duration: longest.duration,
        parts: {
          waiting: Math.round(handlersStart - Math.min(...shown.map((e) => e.start))),
          handlers: Math.round(handlersEnd - handlersStart),
          drawing: Math.max(0, Math.round(end - handlersEnd)),
        },
      };
    });
}

/**
 * How many times a timing test loads its page, as Lighthouse runs each page three times
 * (`numberOfRuns` in web/lighthouserc.json).
 */
export const LOADS = 3;

/** The duration of a load's slowest interaction, in milliseconds. */
export function slowest(load: Interaction[]): number {
  return Math.max(0, ...load.map(({ duration }) => duration));
}

/**
 * The interactions of the load whose slowest is the median of the loads' slowest, as Lighthouse
 * asserts the median of its runs: one load slowed by a busy CI runner passes, and a page that is
 * slow on most loads fails.
 */
export function medianLoad(loads: Interaction[][]): Interaction[] {
  return [...loads].sort((a, b) => slowest(a) - slowest(b))[Math.floor(loads.length / 2)] ?? [];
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
