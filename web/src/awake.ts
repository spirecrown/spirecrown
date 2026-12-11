// Keeps the screen on during a game: a turn lasts up to two minutes (rule 3.14), and a phone locks
// after 30 seconds by default. The phone apps use the system's own switch; the site uses the
// Screen Wake Lock API where the browser has it, and does nothing where it doesn't.
import type { Phone } from "./phone";

/** The part of the Screen Wake Lock API used here. */
interface WakeLocks {
  request(type: "screen"): Promise<Pick<WakeLockSentinel, "release">>;
}

/**
 * A switch for keeping the screen on, which does something only when it changes. The browser lets
 * a wake lock go when the page is hidden, so it is taken again each time the page is shown.
 */
export function createAwake(
  device: Phone | null,
  locks: WakeLocks | undefined = (navigator as { wakeLock?: WakeLocks }).wakeLock,
  doc: Document = document,
): (on: boolean) => void {
  let wanted = false;
  let held: Pick<WakeLockSentinel, "release"> | null = null;

  const release = () => {
    void held?.release().catch(() => undefined);
    held = null;
  };
  const take = () => {
    if (!locks || doc.visibilityState !== "visible") return;
    locks.request("screen").then(
      (sentinel) => {
        if (!wanted) return void sentinel.release().catch(() => undefined);
        held = sentinel;
      },
      // Refused, as on low battery: the screen locks as it would.
      () => undefined,
    );
  };
  const switchPhone = (on: boolean) => void device?.keepAwake(on).catch(() => undefined);
  doc.addEventListener("visibilitychange", () => {
    if (wanted && !device) take();
  });
  // The phones' switch outlives the page, so a page left mid-game turns it off, and turns it on
  // again if the page comes back from the back-forward cache.
  doc.defaultView?.addEventListener("pagehide", () => {
    if (wanted) switchPhone(false);
  });
  doc.defaultView?.addEventListener("pageshow", (event) => {
    if (wanted && event.persisted) switchPhone(true);
  });

  return (on) => {
    if (on === wanted) return;
    wanted = on;
    if (device) switchPhone(on);
    else if (on) take();
    else release();
  };
}
