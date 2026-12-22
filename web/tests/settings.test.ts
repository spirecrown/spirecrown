// @vitest-environment jsdom
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { createSettings, onSettings } from "../src/settings";
import type { Settings } from "../src/settings";
import { siteStorage } from "../src/storage";
import { memory, refusing } from "./helpers";

const DEFAULTS: Settings = {
  scheme: "device",
  motion: "device",
  look: "figures",
  orientation: "turns",
  size: "fit",
  moves: "direct",
};

describe("settings: the choices kept on the device", () => {
  it("settings: nothing stored gives the first option of every setting", () => {
    expect(createSettings(memory(), window).get()).toEqual(DEFAULTS);
  });

  it("settings: a choice is stored and read back", () => {
    const storage = memory();
    createSettings(storage, window).set("scheme", "light");
    expect(createSettings(storage, window).get()).toEqual({ ...DEFAULTS, scheme: "light" });
  });

  it("settings: an unknown value falls back to its default and the rest are kept", () => {
    const storage = memory();
    storage.setItem("spirecrown.settings", '{"scheme":"sepia","moves":"confirm"}');
    expect(createSettings(storage, window).get()).toEqual({ ...DEFAULTS, moves: "confirm" });
    storage.setItem("spirecrown.settings", "not json");
    expect(createSettings(storage, window).get()).toEqual(DEFAULTS);
  });

  // Review: a change rewrote the store from this version's settings, so the sync sent a later
  // version's setting as deleted, and its new option as the default, to every device.
  it("settings: a change keeps the settings and options of a later version as stored", () => {
    const storage = memory();
    storage.setItem("spirecrown.settings", '{"sound":"off","motion":"slow","moves":"confirm"}');
    createSettings(storage, window).set("scheme", "dark");
    expect(JSON.parse(storage.getItem("spirecrown.settings") ?? "")).toEqual({
      sound: "off",
      motion: "slow",
      moves: "confirm",
      scheme: "dark",
    });
  });

  it("settings: a change is announced with the whole settings", () => {
    const settings = createSettings(memory(), window);
    const heard: Settings[] = [];
    onSettings(window, (each) => heard.push(each));
    settings.set("motion", "fast");
    expect(heard).toEqual([settings.get()]);
    expect(heard[0]?.motion).toBe("fast");
  });

  // Review: a page kept by the back/forward cache, or open in another tab, kept drawing with the
  // settings it had while another page changed them.
  it("settings: a change made on another page is announced when this page shows again", () => {
    // A window of its own, which the other tests' settings don't listen to.
    const { window: win } = new JSDOM("");
    const storage = memory();
    createSettings(storage, win as unknown as typeof window);
    const heard: Settings[] = [];
    onSettings(win as unknown as Window, (each) => heard.push(each));
    storage.setItem("spirecrown.settings", '{"orientation":"fixed"}');

    win.dispatchEvent(new win.PageTransitionEvent("pageshow", { persisted: false }));
    win.dispatchEvent(new win.StorageEvent("storage", { key: "spirecrown.teams" }));
    expect(heard).toEqual([]);
    win.dispatchEvent(new win.PageTransitionEvent("pageshow", { persisted: true }));
    win.dispatchEvent(new win.StorageEvent("storage", { key: "spirecrown.settings" }));
    expect(heard).toEqual([
      { ...DEFAULTS, orientation: "fixed" },
      { ...DEFAULTS, orientation: "fixed" },
    ]);
  });

  it("settings: with blocked storage the choice lasts for the visit", () => {
    const settings = createSettings(
      siteStorage(() => {
        throw new Error("SecurityError: site data is blocked");
      }),
      window,
    );
    expect(settings.lasts).toBe(false);
    settings.set("size", "larger");
    expect(settings.get().size).toBe("larger");
    expect(createSettings(memory(), window).lasts).toBe(true);
  });

  it("settings: a change the store refuses lasts for the visit, and the settings say so", () => {
    const settings = createSettings(refusing({ getItem: () => '{"moves":"confirm"}' }), window);
    const heard: Settings[] = [];
    onSettings(window, (each) => heard.push(each));
    expect(settings.lasts).toBe(true);
    expect(() => settings.set("scheme", "dark")).not.toThrow();
    const chosen = { ...DEFAULTS, moves: "confirm", scheme: "dark" };
    expect(settings.get()).toEqual(chosen);
    expect(heard.at(-1)).toEqual(chosen);
    expect(settings.lasts).toBe(false);
  });
});
