// Interaction time as INP measures it: each interaction's longest event, by the Event Timing API,
// on a CPU slowed through the DevTools Protocol (Chromium only).
import type { Page } from "@playwright/test";

/** INP's good line (web.dev/articles/inp). */
const GOOD_INTERACTION_MS = 200;

interface Interaction {
  target: string;
  start: number;
  duration: number;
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

/** Slows the page's CPU `rate` times, relative to this machine's. */
export async function slowCpu(page: Page, rate: number): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate });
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
          kept.set(id, { target: named(entry), start: entry.startTime, duration: entry.duration });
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

/** The interactions over INP's good line, each as "click on e7: 232 ms". */
export function slowInteractions(recorded: Interaction[]): string[] {
  return recorded
    .filter(({ duration }) => duration > GOOD_INTERACTION_MS)
    .map(({ target, duration }) => `click on ${target}: ${duration} ms`);
}
