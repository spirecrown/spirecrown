// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { createSettings, SETTINGS } from "../src/settings";
import type { Setting } from "../src/settings";
import { wireSettings } from "../src/settings-dialog";
import { siteStorage } from "../src/storage";
import { button, polyfillDialogs, showPage } from "./dom-helpers";
import { memory, refusing } from "./helpers";

function words(element: Element | null | undefined): string {
  return (element?.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** The play page with Settings wired on `settings`, and the parts the tests press. */
function wired(settings = createSettings(memory(), window)) {
  wireSettings(document, settings);
  const dialog = document.querySelector<HTMLDialogElement>("dialog.settings");
  const open = document.querySelector<HTMLButtonElement>("button.settings-open");
  if (!dialog || !open) throw new Error("no Settings dialog or button");
  const radio = (name: string, value: string) => {
    const found = dialog.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`);
    if (!found) throw new Error(`no ${name} ${value}`);
    return found;
  };
  return { settings, dialog, open, radio };
}

beforeEach(() => {
  showPage("play");
  polyfillDialogs();
});

describe("settings dialog", () => {
  it("settings dialog: the header ends with a Settings button that opens a dialog", () => {
    const { dialog } = wired();
    const last = document.querySelector("header.play-header")?.lastElementChild;
    expect(last?.tagName).toBe("BUTTON");
    expect(words(last)).toBe("Settings");
    expect(last?.getAttribute("aria-haspopup")).toBe("dialog");
    button("Settings")?.click();
    expect(dialog.open).toBe(true);
    const heading = document.getElementById(dialog.getAttribute("aria-labelledby") ?? "");
    expect(words(heading)).toBe("Settings");
  });

  it("settings dialog: each setting is a labeled radio group with its options in order", () => {
    const { dialog } = wired();
    const fieldsets = [...dialog.querySelectorAll("fieldset")];
    expect(fieldsets.map((fieldset) => words(fieldset.querySelector("legend")))).toEqual([
      "Colors",
      "Animation",
      "Units on the board",
      "The board at one screen",
      "The board on a small screen",
      "Moving a unit",
    ]);
    const entries: [string, Setting][] = Object.entries(SETTINGS);
    expect(fieldsets).toHaveLength(entries.length);
    fieldsets.forEach((fieldset, index) => {
      const [name, { options }] = entries[index] ?? ["", { legend: "", options: [] }];
      const radios = [...fieldset.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
      expect(radios.map((radio) => words(radio.closest("label")))).toEqual(
        options.map(([, option]) => option),
      );
      expect(radios.map((radio) => radio.value)).toEqual(options.map(([value]) => value));
      for (const radio of radios) expect(radio.name).toBe(name);
    });
    // Unit-figures plan, test 27: the new group's words.
    const look = [...(fieldsets[2]?.querySelectorAll("label") ?? [])].map((label) => words(label));
    expect(look).toEqual(["Drawn figures", "Two-letter marks, such as Va for the Vanguard"]);
  });

  it("settings dialog: it opens on the stored choices, with the focus on the chosen color", () => {
    const { settings, open, radio } = wired();
    settings.set("scheme", "dark");
    settings.set("moves", "confirm");
    open.click();
    expect(radio("scheme", "dark").checked).toBe(true);
    expect(radio("moves", "confirm").checked).toBe(true);
    expect(radio("motion", "device").checked).toBe(true);
    expect(radio("orientation", "turns").checked).toBe(true);
    expect(radio("size", "fit").checked).toBe(true);
    expect(document.activeElement).toBe(radio("scheme", "dark"));
  });

  it("settings dialog: a change is stored at once", () => {
    const { settings, dialog, open, radio } = wired();
    open.click();
    const fast = radio("motion", "fast");
    fast.checked = true;
    fast.dispatchEvent(new Event("change", { bubbles: true }));
    expect(dialog.open).toBe(true);
    expect(settings.get().motion).toBe("fast");
  });

  it("settings dialog: closing puts the focus back on the Settings button", () => {
    const { dialog, open } = wired();
    open.click();
    expect(document.activeElement).not.toBe(open);
    dialog.querySelector("form")?.addEventListener("submit", (event) => {
      event.preventDefault();
      dialog.close();
    });
    button("Done")?.click();
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(open);
  });

  it("settings dialog: notes describe their groups", () => {
    const { dialog } = wired();
    const note = (legend: string) => {
      const fieldset = [...dialog.querySelectorAll("fieldset")].find(
        (each) => words(each.querySelector("legend")) === legend,
      );
      return words(document.getElementById(fieldset?.getAttribute("aria-describedby") ?? ""));
    };
    expect(note("Animation")).toBe(
      "Matching this device turns animation off when the device is set to reduce motion.",
    );
    expect(note("The board at one screen")).toBe(
      "Online and against the computer, your own side is always nearest.",
    );
    expect(note("Colors")).toBe("");
  });

  it("settings dialog: the storage line says when settings won't last", () => {
    const { dialog } = wired();
    expect(words(dialog.querySelector(".settings-storage"))).toBe(
      "Changes apply at once and are kept on this device, and in your account when you're signed in.",
    );
    showPage("play");
    const blocked = siteStorage(() => {
      throw new Error("SecurityError: site data is blocked");
    });
    const again = wired(createSettings(blocked, window));
    expect(words(again.dialog.querySelector(".settings-storage"))).toBe(
      "This browser isn't keeping site data, so these settings last only until you leave the page.",
    );
  });

  it("settings dialog: a change the browser refuses keeps its radio and says it won't last", () => {
    const { dialog, open, radio } = wired(createSettings(refusing(), window));
    open.click();
    const dark = radio("scheme", "dark");
    dark.checked = true;
    dark.dispatchEvent(new Event("change", { bubbles: true }));
    const line = dialog.querySelector(".settings-storage");
    expect(line?.getAttribute("role")).toBe("status");
    expect(words(line)).toBe(
      "This browser isn't keeping site data, so these settings last only until you leave the page.",
    );
    dialog.close();
    open.click();
    expect(radio("scheme", "dark").checked).toBe(true);
  });

  it("settings dialog: a page without the header gets no button", () => {
    document.body.replaceChildren();
    expect(() => wireSettings(document, createSettings(memory(), window))).not.toThrow();
    expect(document.querySelector("button")).toBeNull();
    expect(document.querySelector("dialog")).toBeNull();
  });
});
