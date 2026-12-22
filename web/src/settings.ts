import { lasts, siteStorage } from "./storage";
import type { Store } from "./storage";

/** One row of the Settings dialog. */
export interface Setting {
  legend: string;
  /** Each option's value and words, the default first. */
  options: readonly (readonly [string, string])[];
  note?: string;
}

/**
 * Every choice in the Settings dialog, in the order it shows them. The dialog, the defaults, and
 * the check on what is stored are all made from this table, so a new setting is one more entry.
 */
export const SETTINGS = {
  scheme: {
    legend: "Colors",
    options: [
      ["device", "Match this device"],
      ["light", "Light"],
      ["dark", "Dark"],
    ],
  },
  motion: {
    legend: "Animation",
    options: [
      ["device", "Match this device"],
      ["normal", "Normal"],
      ["fast", "Fast"],
      ["off", "Off"],
    ],
    note: "Matching this device turns animation off when the device is set to reduce motion.",
  },
  look: {
    legend: "Units on the board",
    options: [
      ["figures", "Drawn figures"],
      ["letters", "Two-letter marks, such as Va for the Vanguard"],
    ],
  },
  orientation: {
    legend: "The board at one screen",
    options: [
      ["turns", "Turns to the side to move"],
      ["fixed", "Stays with South's side nearest"],
    ],
    note: "Online and against the computer, your own side is always nearest.",
  },
  size: {
    legend: "The board on a small screen",
    options: [
      ["fit", "Fits the screen"],
      ["larger", "Larger, and scrolls sideways"],
    ],
  },
  moves: {
    legend: "Moving a unit",
    options: [
      ["direct", "Moves at the first tap"],
      ["confirm", "Asks to confirm: choose the tile again, or press Move"],
    ],
  },
} as const satisfies Record<string, Setting>;

/** The value chosen for each setting. */
export type Settings = {
  -readonly [Name in keyof typeof SETTINGS]: (typeof SETTINGS)[Name]["options"][number][0];
};

/** How the units are drawn: as figures, or as two-letter marks. */
export type Look = Settings["look"];

/** The event on `window` that carries the whole settings after each change. */
export const SETTINGS_EVENT = "spirecrown:settings";

/** Where the settings are kept: a flat JSON object of each setting's value by its name. */
export const SETTINGS_KEY = "spirecrown.settings";

/** The settings by name, in the table's order. */
export const SETTING_NAMES = Object.keys(SETTINGS) as (keyof Settings)[];

/**
 * The settings as stored, with every field a version wrote, or null when what is stored is in a
 * form this version doesn't know.
 */
export function storedSettings(storage: Store): Record<string, unknown> | null {
  try {
    const stored: unknown = JSON.parse(storage.getItem(SETTINGS_KEY) ?? "{}");
    return typeof stored === "object" && stored !== null && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Stores the settings as they are, and gives whether the store took them. */
export function storeSettings(storage: Store, settings: Record<string, unknown>): boolean {
  try {
    storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

/** The stored value if it is one of the setting's options, and otherwise its default. */
function valueOf<Name extends keyof Settings>(name: Name, stored: unknown): Settings[Name] {
  const { options } = SETTINGS[name];
  const found = options.find(([value]) => value === stored) ?? options[0];
  return found[0] as Settings[Name];
}

/**
 * The settings kept in `storage`, each read on its own, so that a value this page doesn't know
 * gives way to its default and leaves the rest as chosen. Each change is stored and announced on
 * `win` at once, and announced again when another page may have changed them. When the store
 * refuses a change, the page keeps the visit's choices itself.
 */
export function createSettings(storage: Store, win: typeof window) {
  /** The visit's choices since the store last refused one, or undefined while it keeps them. */
  let unkept: Settings | undefined;
  const read = (): Settings => {
    // A value that cannot be read is no choice.
    const stored = storedSettings(storage) ?? {};
    return Object.fromEntries(
      SETTING_NAMES.map((name) => [name, valueOf(name, stored[name])]),
    ) as Settings;
  };
  const get = (): Settings => unkept ?? read();
  // The window's own event, so that it reaches the window's listeners wherever it was made.
  const announce = () => win.dispatchEvent(new win.CustomEvent(SETTINGS_EVENT, { detail: get() }));
  // A page brought back by Back, or open in another tab, missed the changes made on other pages.
  win.addEventListener("pageshow", (event) => {
    if (event.persisted) announce();
  });
  win.addEventListener("storage", (event) => {
    if (event.key === SETTINGS_KEY) announce();
  });
  return {
    get,
    set<Name extends keyof Settings>(name: Name, value: Settings[Name]): void {
      // What is stored keeps a later version's settings and options, which this page doesn't know.
      const stored = { ...storedSettings(storage), ...unkept, [name]: value };
      // Storage full or blocked: the choice lasts as long as the page.
      unkept = storeSettings(storage, stored) ? undefined : { ...get(), [name]: value };
      announce();
    },
    /** Whether a choice outlasts the visit: not when the store forgets or refused the last one. */
    get lasts(): boolean {
      return lasts(storage) && unkept === undefined;
    },
  };
}

export type DeviceSettings = ReturnType<typeof createSettings>;

let device: DeviceSettings | undefined;

/** The page's settings, which every part of the page shares. */
export function deviceSettings(): DeviceSettings {
  device ??= createSettings(siteStorage(), window);
  return device;
}

/** Calls `listener` with the whole settings after each change. */
export function onSettings(win: Window, listener: (settings: Settings) => void): void {
  win.addEventListener(SETTINGS_EVENT, (event) =>
    listener((event as CustomEvent<Settings>).detail),
  );
}
