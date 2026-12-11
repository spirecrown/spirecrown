// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAwake } from "../src/awake";
import type { Phone } from "../src/phone";

function shown(visible: boolean): void {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (visible ? "visible" : "hidden"),
  });
  document.dispatchEvent(new Event("visibilitychange"));
}

/** A Screen Wake Lock API that grants every request, and the sentinels it gave. */
function fakeLocks() {
  const sentinels: { release: ReturnType<typeof vi.fn> }[] = [];
  const request = vi.fn(async () => {
    const sentinel = { release: vi.fn(async () => undefined) };
    sentinels.push(sentinel);
    return sentinel;
  });
  return { locks: { request }, request, sentinels };
}

afterEach(() => {
  delete (document as { visibilityState?: string }).visibilityState;
});

describe("awake", () => {
  it("awake: the phone apps keep the screen on through the plugin", async () => {
    const keepAwake = vi.fn(async () => undefined);
    const { locks, request } = fakeLocks();
    const stayAwake = createAwake({ keepAwake } as unknown as Phone, locks);
    stayAwake(true);
    stayAwake(true);
    stayAwake(false);
    expect(keepAwake.mock.calls).toEqual([[true], [false]]);
    shown(true);
    expect(request).not.toHaveBeenCalled();
  });

  // Review: the phones' switch outlives the page, and a page left mid-game for another left the
  // screen lit until some later game ended.
  it("awake: a phone's screen is let go when the page is left mid-game", () => {
    const keepAwake = vi.fn(async () => undefined);
    const stayAwake = createAwake({ keepAwake } as unknown as Phone);
    stayAwake(true);
    window.dispatchEvent(new Event("pagehide"));
    expect(keepAwake.mock.calls).toEqual([[true], [false]]);
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    expect(keepAwake.mock.calls).toEqual([[true], [false], [true]]);

    stayAwake(false);
    window.dispatchEvent(new Event("pagehide"));
    expect(keepAwake.mock.calls).toEqual([[true], [false], [true], [false]]);
  });

  it("awake: the site takes a wake lock and takes it again when shown", async () => {
    const { locks, request, sentinels } = fakeLocks();
    const stayAwake = createAwake(null, locks);
    stayAwake(true);
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith("screen");

    shown(false);
    expect(request).toHaveBeenCalledOnce();
    shown(true);
    expect(request).toHaveBeenCalledTimes(2);

    await vi.waitFor(() => expect(sentinels).toHaveLength(2));
    stayAwake(false);
    expect(sentinels[1]?.release).toHaveBeenCalledOnce();
    shown(true);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("awake: a lock granted after the game ended is let go at once", async () => {
    const { locks, sentinels } = fakeLocks();
    const stayAwake = createAwake(null, locks);
    stayAwake(true);
    stayAwake(false);
    await vi.waitFor(() => expect(sentinels[0]?.release).toHaveBeenCalledOnce());
  });

  it("awake: nothing happens without the API", () => {
    // jsdom, like Android's WebView, has no navigator.wakeLock.
    expect("wakeLock" in navigator).toBe(false);
    const stayAwake = createAwake(null);
    expect(() => {
      stayAwake(true);
      shown(true);
      stayAwake(false);
    }).not.toThrow();
  });

  it("awake: a refused lock leaves the screen to lock as it would", async () => {
    const request = vi.fn(() => Promise.reject(new Error("NotAllowedError")));
    const stayAwake = createAwake(null, { request });
    stayAwake(true);
    await Promise.resolve();
    expect(request).toHaveBeenCalledOnce();
  });
});
