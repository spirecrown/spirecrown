import { describe, expect, it, vi } from "vitest";
import { phone } from "../src/phone";
import type { Invoke } from "../src/phone";

describe("phone", () => {
  it("phone: phone is null off the phone apps", () => {
    const invoke = vi.fn<Invoke>();
    expect(phone(invoke, "site")).toBeNull();
    expect(phone(invoke, "desktop")).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("phone: each command calls the phone plugin", async () => {
    const invoke = vi.fn<Invoke>(async (command) => `answer to ${command}`);
    const device = phone(invoke, "android");
    if (!device) throw new Error("no phone in the Android app");
    const target = { service: "fcm", token: "abc" };
    const share = { text: "Play Spirecrown with me.", url: "https://spirecrown.com/play.html" };
    const calls: [() => Promise<unknown>, string, Record<string, unknown> | undefined][] = [
      [() => device.notificationState(), "notification_state", undefined],
      [() => device.requestNotifications(), "request_notifications", undefined],
      [() => device.notificationTarget(), "notification_target", undefined],
      [() => device.openSettings(), "open_settings", undefined],
      [() => device.keepAwake(true), "keep_awake", { on: true }],
      [() => device.share(share), "share", share],
    ];
    for (const [call, command, args] of calls) {
      invoke.mockClear();
      expect(await call()).toBe(`answer to plugin:phone|${command}`);
      expect(invoke).toHaveBeenCalledWith(`plugin:phone|${command}`, args);
    }
    invoke.mockResolvedValueOnce(target);
    expect(await device.notificationTarget()).toEqual(target);
  });

  it("phone: each phone's notifications go through its own service", () => {
    expect(phone(vi.fn<Invoke>(), "ios")?.sender).toBe("apns");
    expect(phone(vi.fn<Invoke>(), "android")?.sender).toBe("fcm");
  });

  it("phone: the commands go through Tauri's invoke, loaded only when one is called", async () => {
    const internals = { invoke: vi.fn(async () => "granted"), transformCallback: vi.fn() };
    vi.stubGlobal("window", { __TAURI_INTERNALS__: internals });
    try {
      const device = phone(undefined, "ios");
      expect(await device?.notificationState()).toBe("granted");
      expect(internals.invoke).toHaveBeenCalledWith(
        "plugin:phone|notification_state",
        {},
        undefined,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
