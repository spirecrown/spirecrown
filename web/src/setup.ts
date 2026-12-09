import type { Level, Side } from "@spirecrown/engine";

/** The new-game dialog's answers: who plays the other side, how well, and the player's side. */
export interface Setup {
  opponent: "human" | "computer";
  level: Level;
  side: Side | "random";
}

/** The game a setup describes: the sides played at the screen and the computer's, if any. */
export interface Game {
  humans: Side[];
  computer: Side | null;
  level: Level;
}

/** The part of `localStorage` the dialog uses. */
export type Store = Pick<Storage, "getItem" | "setItem">;

const KEY = "spirecrown.setup";

const CHOICES: { [Name in keyof Setup]: readonly Setup[Name][] } = {
  opponent: ["human", "computer"],
  level: ["easy", "normal", "hard"],
  side: ["north", "south", "random"],
};

const NAMES = Object.keys(CHOICES) as (keyof Setup)[];

const DEFAULT: Setup = { opponent: "computer", level: "normal", side: "random" };

function isSetup(value: unknown): value is Setup {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return NAMES.every((name) => (CHOICES[name] as readonly unknown[]).includes(record[name]));
}

/** The stored choice, or the default when none is stored or it cannot be read. */
export function loadSetup(storage: Pick<Storage, "getItem">): Setup {
  try {
    const stored: unknown = JSON.parse(storage.getItem(KEY) ?? "null");
    if (isSetup(stored)) {
      const { opponent, level, side } = stored;
      return { opponent, level, side };
    }
  } catch {
    // A choice that cannot be read is no choice.
  }
  return { ...DEFAULT };
}

/** Remembers the choice, if the browser lets the page store anything. */
export function saveSetup(storage: Pick<Storage, "setItem">, setup: Setup): void {
  try {
    storage.setItem(KEY, JSON.stringify(setup));
  } catch {
    // Storage full or blocked: the dialog just starts from the default next time.
  }
}

/**
 * The page's storage, or a stand-in that forgets on reload when the browser blocks site data:
 * reading `localStorage` then throws.
 */
export function siteStorage(read: () => Store = () => localStorage): Store {
  try {
    return read();
  } catch {
    const items = new Map<string, string>();
    return {
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => void items.set(key, value),
    };
  }
}

/** The game the setup describes, with a random side drawn from `random`. */
export function resolveSetup(setup: Setup, random: () => number): Game {
  const { opponent, level, side } = setup;
  if (opponent === "human") return { humans: ["north", "south"], computer: null, level };
  const human = side === "random" ? (random() < 0.5 ? "north" : "south") : side;
  return { humans: [human], computer: human === "north" ? "south" : "north", level };
}

/**
 * Wires the new-game dialog in play.html. It opens on the stored choice; starting a game hands the
 * choice to `start`. Escape leaves the dialog without a new game, unless a game is `required`, as
 * when the page opens: then it starts the game shown.
 */
export function createSetup(
  dialog: HTMLDialogElement,
  storage: Store,
  start: (setup: Setup) => void,
): { open(required: boolean): void } {
  const form = dialog.querySelector("form");
  if (!form) throw new Error("the setup dialog has no form");
  const group = (name: keyof Setup) => form.elements.namedItem(name) as RadioNodeList;
  const forComputer = [...form.querySelectorAll<HTMLFieldSetElement>(".for-computer")];
  const showLevels = () => {
    for (const fieldset of forComputer) fieldset.disabled = group("opponent").value === "human";
  };
  let starts = false;

  form.addEventListener("change", showLevels);
  form.addEventListener("submit", () => {
    starts = true;
  });
  // Browsers may close a dialog on Escape without a cancelable event, so the game starts on close.
  dialog.addEventListener("close", () => {
    if (!starts) return;
    const chosen = Object.fromEntries(NAMES.map((name) => [name, group(name).value]));
    const setup = isSetup(chosen) ? chosen : { ...DEFAULT };
    saveSetup(storage, setup);
    start(setup);
  });

  return {
    open(required: boolean) {
      starts = required;
      const setup = loadSetup(storage);
      for (const name of NAMES) group(name).value = setup[name];
      showLevels();
      dialog.showModal();
    },
  };
}
