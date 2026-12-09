import type { Level, Placement, Side } from "@spirecrown/engine";
import { html } from "./dom";
import { decodeTeam, encodeTeam, readLink } from "./team-code";
import { cleanName, findTeam, loadTeams, playable, shownName } from "./team-store";
import type { SavedTeam } from "./team-store";

/**
 * The new-game dialog's answers: who plays the other side, how well, the player's side, and the
 * two teams by id ("default" for rule 2.7's). The first team is North's in local play and the
 * player's against the computer.
 */
export interface Setup {
  opponent: "human" | "computer";
  level: Level;
  side: Side | "random";
  teams: [string, string];
}

/** The game a setup describes: the sides played at the screen, the computer's, and the teams. */
export interface Game {
  humans: Side[];
  computer: Side | null;
  level: Level;
  north: Placement[];
  south: Placement[];
}

/** The part of `localStorage` the dialog uses. */
export type Store = Pick<Storage, "getItem" | "setItem">;

const KEY = "spirecrown.setup";

/** The radio groups. */
type Choice = Exclude<keyof Setup, "teams">;

const CHOICES: { [Name in Choice]: readonly Setup[Name][] } = {
  opponent: ["human", "computer"],
  level: ["easy", "normal", "hard"],
  side: ["north", "south", "random"],
};

const NAMES = Object.keys(CHOICES) as Choice[];

/** The two team selects, in the order of `Setup.teams`. */
const TEAM_SELECTS = ["first-team", "second-team"] as const;

const DEFAULT_TEAMS: Setup["teams"] = ["default", "default"];

const DEFAULT: Setup = {
  opponent: "computer",
  level: "normal",
  side: "random",
  teams: DEFAULT_TEAMS,
};

function isChoice(value: unknown): value is Omit<Setup, "teams"> {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return NAMES.every((name) => (CHOICES[name] as readonly unknown[]).includes(record[name]));
}

function isTeams(value: unknown): value is Setup["teams"] {
  return Array.isArray(value) && value.length === 2 && value.every((id) => typeof id === "string");
}

/** A setup from stored or entered answers: bad teams fall back to the default team on both sides. */
function toSetup(value: unknown): Setup {
  if (!isChoice(value)) return { ...DEFAULT };
  const { opponent, level, side } = value;
  const { teams } = value as { teams?: unknown };
  return { opponent, level, side, teams: isTeams(teams) ? [teams[0], teams[1]] : DEFAULT_TEAMS };
}

/** The stored choice, or the default when none is stored or it cannot be read. */
export function loadSetup(storage: Pick<Storage, "getItem">): Setup {
  try {
    return toSetup(JSON.parse(storage.getItem(KEY) ?? "null"));
  } catch {
    // A choice that cannot be read is no choice.
    return { ...DEFAULT };
  }
}

/** Remembers the choice, if the browser lets the page store anything. */
export function saveSetup(storage: Pick<Storage, "setItem">, setup: Setup): void {
  try {
    storage.setItem(KEY, JSON.stringify(setup));
  } catch {
    // Storage full or blocked: the dialog just starts from the default next time.
  }
}

/** The stand-ins siteStorage made, which keep nothing past the visit. */
const standIns = new WeakSet<Store>();

/**
 * The page's storage, or a stand-in that forgets on reload when the browser blocks site data:
 * reading `localStorage` then throws.
 */
export function siteStorage(read: () => Store = () => localStorage): Store {
  try {
    return read();
  } catch {
    const items = new Map<string, string>();
    const standIn: Store = {
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => void items.set(key, value),
    };
    standIns.add(standIn);
    return standIn;
  }
}

/** Whether what is stored outlasts the visit: false for siteStorage's stand-in. */
export function lasts(storage: Store): boolean {
  return !standIns.has(storage);
}

/** The id a team opened from a link takes in the dialog when it isn't one of the saved teams. */
const LINKED = "link";

/**
 * The legal team a /play.html link carries, as the saved team with the same code if there is one,
 * so that the choice is remembered by its id; null if the hash carries no legal team.
 */
export function linkedTeam(hash: string, saved: SavedTeam[]): SavedTeam | null {
  const link = readLink(hash);
  const formation = link && decodeTeam(link.code);
  if (!link || !formation) return null;
  const code = encodeTeam(formation);
  const linked = { id: LINKED, name: cleanName(link.name ?? ""), code };
  return playable(linked) ? (saved.find((team) => team.code === code) ?? linked) : null;
}

/** The teams the dialog offers besides the default: every legal saved team and the linked one. */
export function offeredTeams(saved: SavedTeam[], linked: SavedTeam | null): SavedTeam[] {
  const legal = saved.filter((team) => playable(team));
  return linked && !legal.some((team) => team.id === linked.id) ? [...legal, linked] : legal;
}

/**
 * The game the setup describes, with a random side drawn from `random`. The first team goes North
 * in local play and on the player's side against the computer; a team that is no longer saved or
 * breaks a rule gives way to the default team.
 */
export function resolveSetup(setup: Setup, random: () => number, saved: SavedTeam[]): Game {
  const { opponent, level, side } = setup;
  const first = findTeam(setup.teams[0], saved);
  const second = findTeam(setup.teams[1], saved);
  if (opponent === "human") {
    return { humans: ["north", "south"], computer: null, level, north: first, south: second };
  }
  const human = side === "random" ? (random() < 0.5 ? "north" : "south") : side;
  const [north, south] = human === "north" ? [first, second] : [second, first];
  return { humans: [human], computer: human === "north" ? "south" : "north", level, north, south };
}

/**
 * Wires the new-game dialog in play.html. It opens on the stored choice, offering the default team,
 * every legal saved team, and the `linked` team, which is the first choice the first time it
 * opens; starting a game hands the choice to `start`. Escape leaves the dialog without a new
 * game, unless a game is `required`, as when the page opens: then it starts the game shown.
 */
export function createSetup(
  dialog: HTMLDialogElement,
  storage: Store,
  start: (setup: Setup) => void,
  linked: SavedTeam | null = null,
): { open(required: boolean): void } {
  const form = dialog.querySelector("form");
  if (!form) throw new Error("the setup dialog has no form");
  const doc = dialog.ownerDocument;
  const group = (name: Choice) => form.elements.namedItem(name) as RadioNodeList;
  const selects = TEAM_SELECTS.map((name) => form.elements.namedItem(name) as HTMLSelectElement);
  const forComputer = [...form.querySelectorAll<HTMLFieldSetElement>(".for-computer")];
  const labels = [...form.querySelectorAll<HTMLElement>("[data-opponent]")];
  const note = form.querySelector<HTMLElement>(".teams-note");
  const showChoices = () => {
    const opponent = group("opponent").value;
    for (const fieldset of forComputer) fieldset.disabled = opponent === "human";
    for (const label of labels) label.hidden = label.dataset["opponent"] !== opponent;
  };
  let starts = false;
  let first = true;

  form.addEventListener("change", showChoices);
  form.addEventListener("submit", () => {
    starts = true;
  });
  // Browsers may close a dialog on Escape without a cancelable event, so the game starts on close.
  dialog.addEventListener("close", () => {
    if (!starts) return;
    const chosen = Object.fromEntries(NAMES.map((name) => [name, group(name).value]));
    const setup = toSetup({ ...chosen, teams: selects.map((select) => select.value) });
    saveSetup(storage, setup);
    start(setup);
  });

  return {
    open(required: boolean) {
      starts = required;
      const setup = loadSetup(storage);
      for (const name of NAMES) group(name).value = setup[name];
      if (first && linked) setup.teams = [linked.id, setup.teams[1]];
      first = false;
      const offered = offeredTeams(loadTeams(storage), linked);
      let replaced = false;
      selects.forEach((select, index) => {
        const options = offered.map(({ id, name }) =>
          html(
            doc,
            "option",
            { value: id },
            id === LINKED ? `${shownName(name)} (from the link)` : shownName(name),
          ),
        );
        select.replaceChildren(
          html(doc, "option", { value: "default" }, "Default team (rule 2.7)"),
          ...options,
        );
        const id = setup.teams[index] ?? "default";
        select.value = offered.some((team) => team.id === id) ? id : "default";
        replaced ||= select.value !== id;
      });
      // The dialog is described by the note, so a screen reader reads it as the dialog opens.
      if (note) {
        note.hidden = !replaced;
        note.textContent = replaced
          ? "A team chosen last time is no longer saved or breaks a rule, so the default team takes its place."
          : "";
      }
      showChoices();
      dialog.showModal();
    },
  };
}
