import type { Level, Placement, Side } from "@spirecrown/engine";
import type { TurnTime } from "@spirecrown/protocol";
import { setAddress } from "./address";
import { html, setText } from "./dom";
import { createRoom, roomFromLink } from "./online";
import { decodeTeam, encodeTeam, readLink } from "./team-code";
import { cleanName, findTeam, loadTeams, playable, shownName } from "./team-store";
import type { SavedTeam } from "./team-store";

/**
 * The new-game dialog's answers: who plays the other side, how well, the player's side, the two
 * teams by id ("default" for rule 2.7's), and an online game's turn time, Standard when none was
 * chosen. The first team is North's in local play and the player's against the computer or
 * online.
 */
export interface Setup {
  opponent: "human" | "computer" | "online";
  level: Level;
  side: Side | "random";
  teams: [string, string];
  turnTime?: TurnTime;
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

/** The page's storage as siteStorage gives it, which can also forget a key. */
export type SiteStore = Store & Pick<Storage, "removeItem">;

const KEY = "spirecrown.setup";

/** The radio groups every stored choice has. */
type Choice = Exclude<keyof Setup, "teams" | "turnTime">;

const CHOICES: { [Name in Choice]: readonly Setup[Name][] } = {
  opponent: ["human", "computer", "online"],
  level: ["easy", "normal", "hard"],
  side: ["north", "south", "random"],
};

const TURN_TIMES: readonly TurnTime[] = ["standard", "long"];

/** The turn-time radio group, which only an online game uses. */
const TURN_TIME = "turn-time";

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

function isTurnTime(value: unknown): value is TurnTime {
  return (TURN_TIMES as readonly unknown[]).includes(value);
}

/**
 * A setup from stored or entered answers: bad teams fall back to the default team on both sides,
 * and a bad turn time to none.
 */
function toSetup(value: unknown): Setup {
  if (!isChoice(value)) return { ...DEFAULT };
  const { opponent, level, side } = value;
  const { teams, turnTime } = value as { teams?: unknown; turnTime?: unknown };
  return {
    opponent,
    level,
    side,
    teams: isTeams(teams) ? [teams[0], teams[1]] : DEFAULT_TEAMS,
    ...(isTurnTime(turnTime) && { turnTime }),
  };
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

/**
 * The choice a link to /play.html makes, laid over the stored one. The link can carry `opponent`,
 * `level`, and `side`, each kept only when it is one of the dialog's values, and `start`, which
 * presses Start for the player unless the game is online, since only Start makes a room. Teams and
 * turn time come from the stored choice. Null when the link carries none of the four.
 */
export function linkedSetup(
  search: string,
  stored: Setup,
): { setup: Setup; start: boolean } | null {
  const params = new URLSearchParams(search);
  if (![...NAMES, "start"].some((name) => params.has(name))) return null;
  const chosen = NAMES.filter((name) =>
    (CHOICES[name] as readonly (string | null)[]).includes(params.get(name)),
  ).map((name) => [name, params.get(name)]);
  const setup = toSetup({ ...stored, ...Object.fromEntries(chosen) });
  return { setup, start: params.has("start") && setup.opponent !== "online" };
}

/** The stand-ins siteStorage made, which keep nothing past the visit. */
const standIns = new WeakSet<Store>();

/**
 * The page's storage, or a stand-in that forgets on reload when the browser blocks site data:
 * reading `localStorage` then throws.
 */
export function siteStorage(read: () => SiteStore = () => localStorage): SiteStore {
  try {
    return read();
  } catch {
    const items = new Map<string, string>();
    const standIn: SiteStore = {
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => void items.set(key, value),
      removeItem: (key) => void items.delete(key),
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

/** The options for a team select: the default team, then the offered teams by name. */
export function teamOptions(doc: Document, offered: SavedTeam[]): HTMLOptionElement[] {
  return [
    html(doc, "option", { value: "default" }, "Default team (rule 2.7)"),
    ...offered.map(({ id, name }) =>
      html(
        doc,
        "option",
        { value: id },
        id === LINKED ? `${shownName(name)} (from the link)` : shownName(name),
      ),
    ),
  ];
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
 * game, unless a game is `required`, as when the page opens: then it starts the game shown, though
 * never a game online, which only Start begins.
 *
 * Start on "A friend online" keeps the dialog open, saying the game is being created, while it
 * creates a room with the turn time chosen; then it puts the room in the page's address and hands
 * `start` the room's id too. If the room can't be created, the dialog opens again saying why, and
 * Escape then goes back to the game behind it; `open` takes such a `problem` too.
 *
 * "Join their game" `go`es to the room a pasted invite link names, on this page's origin, or says
 * under the field that the link isn't one.
 */
export function createSetup(
  dialog: HTMLDialogElement,
  storage: Store,
  start: (setup: Setup, room: string | null) => void,
  linked: SavedTeam | null = null,
  go: (address: string) => void = (address) => location.assign(address),
): { open(required: boolean, problem?: string): void } {
  const form = dialog.querySelector("form");
  if (!form) throw new Error("the setup dialog has no form");
  const doc = dialog.ownerDocument;
  const group = (name: Choice | typeof TURN_TIME) => form.elements.namedItem(name) as RadioNodeList;
  const selects = TEAM_SELECTS.map((name) => form.elements.namedItem(name) as HTMLSelectElement);
  const fieldsets = [...form.querySelectorAll<HTMLFieldSetElement>("fieldset[data-for]")];
  const labels = [...form.querySelectorAll<HTMLElement>("[data-opponent]")];
  const note = form.querySelector<HTMLElement>(".setup-note");
  const status = form.querySelector(".setup-status");
  const startButton = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  const showChoices = () => {
    const opponent = group("opponent").value;
    for (const fieldset of fieldsets) fieldset.disabled = fieldset.dataset["for"] !== opponent;
    for (const label of labels) {
      label.hidden = !(label.dataset["opponent"] ?? "").split(" ").includes(opponent);
    }
  };
  let starts = false;
  let first = true;
  /** The room being created, counted so that one given up on, by Escape, starts nothing. */
  let creating = 0;
  let busy = false;
  const setBusy = (on: boolean) => {
    busy = on;
    startButton?.setAttribute("aria-disabled", String(on));
    if (status) setText(status, on ? "Creating your game…" : "");
  };
  const chosen = (): Setup =>
    toSetup({
      ...Object.fromEntries(NAMES.map((name) => [name, group(name).value])),
      teams: selects.map((select) => select.value),
      turnTime: group(TURN_TIME).value,
    });

  const open = (mustStart: boolean, problem?: string) => {
    starts = mustStart;
    const setup = loadSetup(storage);
    for (const name of NAMES) group(name).value = setup[name];
    group(TURN_TIME).value = setup.turnTime ?? "standard";
    if (first && linked) setup.teams = [linked.id, setup.teams[1]];
    first = false;
    const offered = offeredTeams(loadTeams(storage), linked);
    let replaced = false;
    selects.forEach((select, index) => {
      select.replaceChildren(...teamOptions(doc, offered));
      const id = setup.teams[index] ?? "default";
      select.value = offered.some((team) => team.id === id) ? id : "default";
      replaced ||= select.value !== id;
    });
    // The dialog is described by the note, so a screen reader reads it as the dialog opens: why a
    // game couldn't start, and any team that gave way to the default.
    if (note) {
      const replacedText = replaced
        ? "A team chosen last time is no longer saved or breaks a rule, so the default team takes its place."
        : "";
      note.textContent = [problem, replacedText].filter(Boolean).join(" ");
      note.hidden = note.textContent === "";
    }
    showChoices();
    dialog.showModal();
    // The choice made last time, not the first radio button, has the focus.
    form.querySelector<HTMLInputElement>('input[name="opponent"]:checked')?.focus();
  };

  /**
   * Creates the room, then closes the dialog and starts the game in it; or opens the dialog again,
   * saying why not.
   */
  const startOnline = (setup: Setup) => {
    creating += 1;
    const ticket = creating;
    setBusy(true);
    createRoom({ turnTime: setup.turnTime ?? "standard" }).then(
      (room) => {
        if (ticket !== creating) return;
        setBusy(false);
        starts = false;
        dialog.close();
        setAddress({ room });
        start(setup, room);
      },
      (error: unknown) => {
        if (ticket !== creating) return;
        setBusy(false);
        starts = false;
        dialog.close();
        open(false, error instanceof Error ? error.message : String(error));
      },
    );
  };

  wireJoinLink(form, go);
  form.addEventListener("change", showChoices);
  form.addEventListener("submit", (event) => {
    if (busy) return event.preventDefault();
    const setup = chosen();
    if (setup.opponent !== "online") {
      starts = true;
      return;
    }
    // The dialog stays open while the room is created.
    event.preventDefault();
    saveSetup(storage, setup);
    startOnline(setup);
  });
  // Browsers may close a dialog on Escape without a cancelable event, so the game starts on close.
  dialog.addEventListener("close", () => {
    // A room still being created is given up.
    creating += 1;
    setBusy(false);
    if (!starts) return;
    const setup = chosen();
    if (setup.opponent === "online") return;
    saveSetup(storage, setup);
    start(setup, null);
  });

  return { open };
}

const NOT_AN_INVITE =
  "That isn't a Spirecrown invite link. It looks like https://spirecrown.com/play.html?room=k7m2q9xr4t.";

/**
 * The field for a friend's invite link: "Join their game", or Enter in the field, goes to its
 * room. A link that isn't one is marked invalid, said under the field, and given the focus.
 */
function wireJoinLink(form: HTMLFormElement, go: (address: string) => void): void {
  const input = form.querySelector<HTMLInputElement>("#join-link");
  const button = form.querySelector<HTMLButtonElement>(".join-link-go");
  const error = form.querySelector<HTMLElement>("#join-link-error");
  if (!input || !button || !error) throw new Error("the setup dialog has no invite link field");
  const showError = (words: string) => {
    error.textContent = words;
    error.hidden = words === "";
    if (words) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  };
  const join = () => {
    const room = roomFromLink(input.value);
    if (room) return go(new URL(`/play.html?room=${room}`, location.origin).href);
    showError(NOT_AN_INVITE);
    input.focus();
  };
  button.addEventListener("click", join);
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    // Enter would otherwise submit the dialog's form, starting a new game.
    event.preventDefault();
    join();
  });
  input.addEventListener("input", () => showError(""));
}
