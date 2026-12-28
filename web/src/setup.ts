import type { Level, Placement, Side } from "@spirecrown/engine";
import { LEVELS } from "@spirecrown/protocol";
import { isDaily } from "@spirecrown/protocol/daily";
import { isRatable } from "@spirecrown/protocol/ratings";
import type { TurnTime } from "@spirecrown/protocol";
import { signedInName } from "./account-link";
import { setAddress } from "./address";
import { drawTeam, isPrepared, PREPARED_TEAMS } from "./computer-teams";
import type { PreparedTeam } from "./computer-teams";
import { html, setText } from "./dom";
import type { TurnTimer } from "./match";
import { teamWords } from "./names";
import { applyLatest, ensureLatest, reloadLatest } from "./offline";
import { createRoom, Outdated, roomFromLink } from "./rooms";
import { inApp, playPath } from "./site";
import type { Store } from "./storage";
import { decodeTeam, encodeTeam, findTeam, playable, readLink } from "./team-code";
import { cleanName, loadTeams, shownName } from "./team-store";
import type { SavedTeam } from "./team-store";

/**
 * The new-game dialog's answers: who plays the other side, how well, the player's side, the two
 * teams by id ("default" for rule 2.7's), the computer's team, the turn time chosen for each
 * opponent, of which only the computer and a game at one screen may have none, and whether the
 * arenas' game is rated. The first team is North's at one screen and the player's against the
 * computer or online; the second is South's at one screen and is unused otherwise.
 */
export interface Setup {
  opponent: "human" | "computer" | "online";
  level: Level;
  side: Side | "random";
  teams: [string, string];
  /** The computer's team by id, or "random", the default, for a prepared team drawn at random. */
  computerTeam: string;
  turnTimes: TurnTimes;
  rated?: boolean;
}

/** The turn time remembered for each opponent. */
export interface TurnTimes {
  computer: TurnTimer;
  human: TurnTimer;
  online: TurnTime;
}

/**
 * The game a setup describes: the sides played at the screen, the computer's, the teams, the
 * prepared team the computer fields, null for any other team and at one screen, and the turn time.
 */
export interface Game {
  humans: Side[];
  computer: Side | null;
  level: Level;
  north: Placement[];
  south: Placement[];
  computerTeam: SavedTeam | null;
  turnTime: TurnTimer;
}

const KEY = "spirecrown.setup";

/** The radio groups every stored choice has. */
type Choice = Exclude<keyof Setup, "teams" | "computerTeam" | "turnTimes" | "rated">;

const CHOICES: { [Name in Choice]: readonly Setup[Name][] } = {
  opponent: ["human", "computer", "online"],
  level: LEVELS,
  side: ["north", "south", "random"],
};

/**
 * The turn times each opponent allows. Online, the room's timer is what stops a stalled player,
 * and a daily game is online only.
 */
const TURN_TIMES: { [Opponent in keyof TurnTimes]: readonly TurnTimes[Opponent][] } = {
  computer: ["standard", "long", "off"],
  human: ["standard", "long", "off"],
  online: ["standard", "long", "day", "three-days"],
};

/** Untimed at this screen, as WCAG 2.2.1 allows, and Standard online. */
const DEFAULT_TURN_TIMES: TurnTimes = { computer: "off", human: "off", online: "standard" };

/** The turn-time radio group. */
const TURN_TIME = "turn-time";

const NAMES = Object.keys(CHOICES) as Choice[];

/** The two team selects, in the order of `Setup.teams`. */
const TEAM_SELECTS = ["first-team", "second-team"] as const;

/** The computer's team when the player leaves it to chance. */
const RANDOM = "random";

const DEFAULT_TEAMS: Setup["teams"] = ["default", "default"];

const DEFAULT: Omit<Setup, "turnTimes"> = {
  opponent: "computer",
  level: "easy",
  side: "random",
  teams: DEFAULT_TEAMS,
  computerTeam: RANDOM,
};

function isChoice(value: unknown): value is Pick<Setup, Choice> {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return NAMES.every((name) => (CHOICES[name] as readonly unknown[]).includes(record[name]));
}

function isTeams(value: unknown): value is Setup["teams"] {
  return Array.isArray(value) && value.length === 2 && value.every((id) => typeof id === "string");
}

/**
 * Each opponent's turn time, where it is one that opponent allows, and otherwise the default. A
 * choice stored before each opponent had its own carries one turn time, `online`'s.
 */
function toTurnTimes(value: unknown, online?: unknown): TurnTimes {
  const stored: Record<string, unknown> = {
    online,
    ...(typeof value === "object" && value !== null ? value : {}),
  };
  const pick = <Opponent extends keyof TurnTimes>(opponent: Opponent): TurnTimes[Opponent] =>
    TURN_TIMES[opponent].find((allowed) => allowed === stored[opponent]) ??
    DEFAULT_TURN_TIMES[opponent];
  return { computer: pick("computer"), human: pick("human"), online: pick("online") };
}

/**
 * A setup from stored or entered answers: bad teams fall back to the default team on both sides,
 * a missing computer's team, as in a choice stored before there was one, to a team at random, a
 * bad turn time to the default for its opponent, and a bad rated choice to none.
 */
function toSetup(value: unknown): Setup {
  if (!isChoice(value)) return { ...DEFAULT, turnTimes: { ...DEFAULT_TURN_TIMES } };
  const { opponent, level, side } = value;
  const { teams, computerTeam, turnTimes, turnTime, rated } = value as Record<string, unknown>;
  return {
    opponent,
    level,
    side,
    teams: isTeams(teams) ? [teams[0], teams[1]] : DEFAULT_TEAMS,
    computerTeam: typeof computerTeam === "string" ? computerTeam : RANDOM,
    turnTimes: toTurnTimes(turnTimes, turnTime),
    ...(typeof rated === "boolean" && { rated }),
  };
}

/** The stored choice, or the default when none is stored or it cannot be read. */
export function loadSetup(storage: Pick<Storage, "getItem">): Setup {
  try {
    return toSetup(JSON.parse(storage.getItem(KEY) ?? "null"));
  } catch {
    // A choice that cannot be read is no choice.
    return toSetup(null);
  }
}

/** A game the arenas offer: its turn time, and whether it is rated. */
export interface ArenasGame {
  turnTime: TurnTime;
  rated: boolean;
}

/**
 * The arenas' game as last chosen: Rated, Standard turns, unless the player chose another. Other
 * turn times, chosen here or in the new-game dialog, are never rated.
 */
export function arenasGame({ turnTimes, rated = true }: Setup): ArenasGame {
  const turnTime = turnTimes.online;
  return { turnTime, rated: rated && isRatable(turnTime) };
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
 * The choice a link to /play makes, laid over the stored one. The link can carry `opponent`,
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

/** What the online choice says while the device is offline. */
export const NEEDS_CONNECTION = "Needs a connection. This device is offline.";

/** Why Start on the online choice can't begin while the device is offline. */
export const OFFLINE_ONLINE =
  "Playing a friend online needs a connection, and this device is offline. The computer and a second player at this screen play offline.";

/**
 * Where the page goes once it is up to date for an online game: the dialog, on the online choice.
 * The address's hash, which carries a team opened from a link, goes with it.
 */
const UPDATED = "/play?opponent=online&updated";

/** The id a team opened from a link takes in the dialog when it isn't one of the saved teams. */
const LINKED = "link";

/**
 * The legal team a /play link carries, as the saved team with the same code if there is one,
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

/**
 * The teams a team select offers besides the default: every legal saved team, the linked one, and
 * the prepared teams.
 */
export function offeredTeams(saved: SavedTeam[], linked: SavedTeam | null): SavedTeam[] {
  const legal = saved.filter((team) => playable(team));
  const yours = linked && !legal.some((team) => team.id === linked.id) ? [...legal, linked] : legal;
  return [...yours, ...PREPARED_TEAMS];
}

/**
 * Fills a team select with, given `random`, a prepared team at random first; then the default
 * team; then the group "Your teams", if there are any; then the group "Prepared teams". It chooses
 * `chosen`, or the first option if `chosen` is no longer offered.
 */
export function offerTeams(
  select: HTMLSelectElement,
  offered: SavedTeam[],
  chosen: string,
  random = false,
): void {
  const doc = select.ownerDocument;
  const option = ({ id, name }: SavedTeam) =>
    html(
      doc,
      "option",
      { value: id },
      id === LINKED ? `${shownName(name)} (from the link)` : shownName(name),
    );
  const yours = offered.filter((team) => !isPrepared(team.id));
  const prepared = offered.filter((team) => isPrepared(team.id));
  select.replaceChildren(
    ...(random ? [html(doc, "option", { value: RANDOM }, "A prepared team at random")] : []),
    html(doc, "option", { value: "default" }, "Default team (rule 2.7)"),
    ...(yours.length > 0
      ? [html(doc, "optgroup", { label: "Your teams" }, ...yours.map(option))]
      : []),
    html(doc, "optgroup", { label: "Prepared teams" }, ...prepared.map(option)),
  );
  select.value = chosen;
  if (select.value !== chosen) select.selectedIndex = 0;
}

/**
 * The game the setup describes, with a random side drawn from `random`, out of the teams
 * `offered`. The first team goes North at one screen and on the player's side against the
 * computer, the second South at one screen, and the computer's team on the computer's side; a team
 * that is no longer offered or breaks a rule gives way to the default team. A computer's team left
 * to chance, or no longer offered, is drawn from `random` too, never `last`, the team the computer
 * fielded the game before, as the dialog draws one.
 */
export function resolveSetup(
  setup: Setup,
  random: () => number,
  offered: SavedTeam[],
  last: string | null = null,
): Game {
  const { opponent, level, side } = setup;
  const first = findTeam(setup.teams[0], offered);
  const turnTime = setup.turnTimes[opponent];
  if (opponent === "human") {
    const second = findTeam(setup.teams[1], offered);
    return {
      humans: ["north", "south"],
      computer: null,
      level,
      north: first,
      south: second,
      computerTeam: null,
      turnTime,
    };
  }
  const human = side === "random" ? (random() < 0.5 ? "north" : "south") : side;
  const { computerTeam } = setup;
  const kept = computerTeam === "default" || offered.some((team) => team.id === computerTeam);
  const drawn = kept ? null : drawTeam(level, random, last);
  const id = drawn?.id ?? computerTeam;
  const teams = drawn ? [drawn] : offered;
  const theirs = findTeam(id, teams);
  const [north, south] = human === "north" ? [first, theirs] : [theirs, first];
  const computer = human === "north" ? "south" : "north";
  const fielded = teams.find((team) => team.id === id && isPrepared(team.id)) ?? null;
  return { humans: [human], computer, level, north, south, computerTeam: fielded, turnTime };
}

/** What the new-game dialog is given besides itself, its storage, and `start`. */
export interface SetupOptions {
  /** The team a /play link carries. */
  linked?: SavedTeam | null;
  /** Leaves for an address, as joining a friend's game does. */
  go?: (address: string) => void;
  /** Draws the computer's team at random. */
  random?: () => number;
  /** The id of the team the computer fielded the game before, if any. */
  last?: () => string | null;
  /** Loads what a game online needs; it rejects with the words to say if that can't load. */
  online?: () => Promise<unknown>;
  /** Brings the page up to date before a game online, as web/src/offline.ts does. */
  latest?: {
    ensureLatest: typeof ensureLatest;
    applyLatest: typeof applyLatest;
    reloadLatest: typeof reloadLatest;
  };
}

/**
 * Makes the room for a game online: a live one through `createRoom`, a daily one through
 * `startDaily`, whose code loads only then. It rejects with an Error whose message is for the
 * player.
 */
async function makeRoom(turnTime: TurnTime): Promise<string> {
  if (!isDaily(turnTime)) return createRoom({ turnTime });
  const { PROBLEMS, startDaily } = await import("./api");
  const started = await startDaily({ turnTime, arena: false });
  if (!started.ok) throw new Error(PROBLEMS[started.problem]);
  return started.data.room;
}

/**
 * Wires the new-game dialog in play.html. It opens on the stored choice, offering the default team,
 * every legal saved team, the `linked` team, which is the first choice the first time it opens,
 * and the prepared teams; starting a game hands the choice to `start`.
 *
 * The computer's team can also be a prepared team at random. Each time the dialog opens, it draws
 * one from `random` for each level the player looks at, never `last`, the team the computer
 * fielded the game before, and says which team the computer brings before Start; switching levels shows each
 * level's draw again rather than drawing anew. A game against the computer hands `start` the team
 * drawn, and stores the choice of a team at random. Escape leaves the dialog without a new
 * game, unless a game is `required`, as when the page opens: then it starts the game shown, though
 * never a game online, which only Start begins. The daily turn times are offered only on a device
 * signed in; a guest's stored daily choice falls back to Standard turns.
 *
 * Start on "A friend online" keeps the dialog open, saying the game is being created, while it
 * brings the page up to date with `latest`, loads what a game `online` needs, then creates a room
 * with the turn time chosen, or for a daily one starts it through the API; then it puts the room
 * in the page's address and hands `start` the room's id too. A new version reloads the page into
 * it, back to the dialog, and on the site so does the server's refusal of an outdated page. If any
 * of it can't be done, or the device is offline, the dialog opens again saying why, and Escape
 * then goes back to the game behind it; `open` takes such a `problem` too.
 *
 * "Join their game" `go`es to the room a pasted invite link names, on this page's origin, or says
 * under the field that the link isn't one.
 */
export function createSetup(
  dialog: HTMLDialogElement,
  storage: Store,
  start: (setup: Setup, room: string | null) => void,
  {
    linked = null,
    go = (address) => location.assign(address),
    random = Math.random,
    last = () => null,
    online = () => Promise.resolve(),
    latest = { ensureLatest, applyLatest, reloadLatest },
  }: SetupOptions = {},
): { open(required: boolean, problem?: string): void } {
  const form = dialog.querySelector("form");
  if (!form) throw new Error("the setup dialog has no form");
  const view = dialog.ownerDocument.defaultView ?? window;
  const needsConnection = dialog.ownerDocument.getElementById("needs-connection");
  /** Says, under the online choice, when the device is certainly offline. */
  const showConnection = () => {
    if (needsConnection) setText(needsConnection, view.navigator.onLine ? "" : NEEDS_CONNECTION);
  };
  view.addEventListener("online", showConnection);
  view.addEventListener("offline", showConnection);
  const group = (name: Choice | typeof TURN_TIME) => form.elements.namedItem(name) as RadioNodeList;
  const selects = TEAM_SELECTS.map((name) => form.elements.namedItem(name) as HTMLSelectElement);
  const computerSelect = form.elements.namedItem("computer-team") as HTMLSelectElement;
  const computerNote = form.querySelector<HTMLElement>("#computer-team-note");
  const fieldsets = [...form.querySelectorAll<HTMLFieldSetElement>("fieldset[data-for]")];
  const labels = [...form.querySelectorAll<HTMLElement>("[data-opponent]")];
  const note = form.querySelector<HTMLElement>(".setup-note");
  const status = form.querySelector(".setup-status");
  const startButton = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  const daily = form.querySelector<HTMLElement>(".signed-in-only");
  const dailySignIn = form.querySelector<HTMLElement>(".daily-sign-in");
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
  /** The turn time each opponent had last, so that choosing an opponent brings its own back. */
  let remembered = toTurnTimes(null);
  const opponent = () => group("opponent").value as Setup["opponent"];
  const chosen = (): Setup =>
    toSetup({
      ...Object.fromEntries(NAMES.map((name) => [name, group(name).value])),
      teams: selects.map((select) => select.value),
      computerTeam: computerSelect.value,
      turnTimes: remembered,
      // The arenas' choice, which the dialog doesn't show, is kept as it is.
      rated: loadSetup(storage).rated,
    });

  /** This opening's draw for each level the player has looked at. */
  const drawn = new Map<Level, PreparedTeam>();
  /** The prepared team the computer brings with the choices made, or null for any other team. */
  const bringing = (): PreparedTeam | null => {
    const { computerTeam, level } = chosen();
    if (computerTeam !== RANDOM) {
      return PREPARED_TEAMS.find((team) => team.id === computerTeam) ?? null;
    }
    const team = drawn.get(level) ?? drawTeam(level, random, last());
    drawn.set(level, team);
    return team;
  };
  const showComputerTeam = () => {
    const team = bringing();
    const words = team && `The computer brings ${team.name}: ${teamWords(team.formation)}.`;
    if (computerNote) setText(computerNote, words ?? "");
  };

  const open = (mustStart: boolean, problem?: string) => {
    starts = mustStart;
    const setup = loadSetup(storage);
    for (const name of NAMES) group(name).value = setup[name];
    remembered = setup.turnTimes;
    const signedIn = signedInName(storage) !== null;
    if (daily) daily.hidden = !signedIn;
    // The apps can't sign in yet, so they don't ask.
    if (dailySignIn) dailySignIn.hidden = signedIn || inApp(view.location);
    if (!signedIn && isDaily(remembered.online)) remembered = { ...remembered, online: "standard" };
    group(TURN_TIME).value = remembered[setup.opponent];
    if (first && linked) setup.teams = [linked.id, setup.teams[1]];
    first = false;
    const offered = offeredTeams(loadTeams(storage), linked);
    let replaced = false;
    selects.forEach((select, index) => {
      const id = setup.teams[index] ?? "default";
      offerTeams(select, offered, id);
      replaced ||= select.value !== id;
    });
    offerTeams(computerSelect, offered, setup.computerTeam, true);
    // The dialog is described by the note, so a screen reader reads it as the dialog opens: why a
    // game couldn't start, and any team that gave way to the default or to one at random.
    if (note) {
      const replacedText = replaced
        ? "A team chosen last time is no longer saved or breaks a rule, so the default team takes its place."
        : "";
      const theirsText =
        computerSelect.value === setup.computerTeam
          ? ""
          : "The computer's team chosen last time is no longer saved or breaks a rule, so it brings a prepared team at random.";
      note.textContent = [problem, replacedText, theirsText].filter(Boolean).join(" ");
      note.hidden = note.textContent === "";
    }
    drawn.clear();
    showChoices();
    showComputerTeam();
    showConnection();
    dialog.showModal();
    // The choice made last time, not the first radio button, has the focus.
    form.querySelector<HTMLInputElement>('input[name="opponent"]:checked')?.focus();
  };

  /** Closes the dialog without a game and opens it again, saying why. */
  const reopen = (problem: string) => {
    setBusy(false);
    starts = false;
    dialog.close();
    open(false, problem);
  };

  /**
   * Brings the page up to date, creates the room, then closes the dialog and starts the game in
   * it; or opens the dialog again, saying why not.
   */
  const startOnline = async (setup: Setup) => {
    if (!view.navigator.onLine) return reopen(OFFLINE_ONLINE);
    creating += 1;
    const ticket = creating;
    setBusy(true);
    // Start saved the choice, so an update reloads to the dialog open on it again.
    const again = `${UPDATED}${view.location.hash}`;
    const updating = () => {
      if (status) setText(status, "Updating Spirecrown before your game…");
    };
    const outdated = await latest.ensureLatest();
    if (ticket !== creating) return;
    if (outdated) {
      updating();
      if (await latest.applyLatest(view, again)) return;
      if (ticket !== creating) return;
      // The new version didn't take over in time, so the game goes ahead on this one.
      setBusy(true);
    }
    online()
      .then(() => makeRoom(setup.turnTimes.online))
      .then(
        (room) => {
          if (ticket !== creating) return;
          setBusy(false);
          starts = false;
          dialog.close();
          setAddress({ room, watch: null, arenas: null });
          start(setup, room);
        },
        (error: unknown) => {
          if (ticket !== creating) return;
          // The new version was still on its way, and on the site a reload through it brings it.
          if (error instanceof Outdated && !inApp(view.location)) {
            updating();
            void latest.reloadLatest(view, again);
          } else reopen(error instanceof Error ? error.message : String(error));
        },
      );
  };

  wireJoinLink(form, go);
  form.addEventListener("change", (event) => {
    const { name, value } = event.target as HTMLInputElement;
    if (name === TURN_TIME) remembered = toTurnTimes({ ...remembered, [opponent()]: value });
    if (name === "opponent") group(TURN_TIME).value = remembered[opponent()];
    showChoices();
    showComputerTeam();
  });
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
    void startOnline(setup);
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
    if (setup.opponent === "computer") setup.computerTeam = bringing()?.id ?? setup.computerTeam;
    start(setup, null);
  });

  return { open };
}

const NOT_AN_INVITE =
  "That isn't a Spirecrown invite link. It looks like https://spirecrown.com/play?room=k7m2q9xr4t.";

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
    if (room) return go(new URL(playPath("room", room), location.origin).href);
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
