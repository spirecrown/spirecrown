import { DEFAULT_TEAM } from "@spirecrown/engine";
import type { GameState, Level, Placement, Side } from "@spirecrown/engine";
import { isRoomId } from "@spirecrown/protocol";
import { setAddress } from "./address";
import { createAwake } from "./awake";
import { boardSeat, createBoard } from "./board-view";
import { playTurn } from "./computer";
import { Connection } from "./connection";
import { announce, anyDialogOpen, html } from "./dom";
import { KEEPS_RUNNING, wireHowToPlay } from "./how-to-play";
import { createLobby } from "./lobby-view";
import { Match } from "./match";
import type { TurnTimer } from "./match";
import { OnlineGame } from "./online";
import type { Screen } from "./online";
import { choose, createPanel, seatText, turnText } from "./panel";
import { phone } from "./phone";
import { deviceSettings, onSettings } from "./settings";
import {
  createSetup,
  linkedSetup,
  linkedTeam,
  loadSetup,
  offeredTeams,
  resolveSetup,
  saveSetup,
} from "./setup";
import type { Setup } from "./setup";
import { siteStorage } from "./storage";
import { findTeam, loadTeams } from "./team-store";
import { createThinker } from "./thinker";
import { wireUnitGuide } from "./unit-guide";
import { wireZoom } from "./zoom";

/** Wall-clock time, sped up in development by `?speed=N` to try the turn timer. */
function clock(): () => number {
  const asked = import.meta.env.DEV ? Number(new URLSearchParams(location.search).get("speed")) : 0;
  const speed = asked > 0 ? asked : 1;
  const start = Date.now();
  return () => start + (Date.now() - start) * speed;
}

/** The pause before each of the computer's commands, so that the player can follow them. */
const PACE_MS = 700;

/** The online screens that show the board. On the last two it is frozen, under their notice. */
const ON_THE_BOARD: Screen["kind"][] = ["playing", "over", "outdated", "replaced"];

const BAD_LINK = "That game link isn't complete. Ask for it again, or start a new game here.";

function newMatch(
  north: Placement[],
  south: Placement[],
  humans: Side[],
  turnTime: TurnTimer,
): Match {
  return new Match({
    north,
    south,
    first: Math.random() < 0.5 ? "north" : "south",
    now: clock(),
    humans,
    turnTime,
  });
}

function mount<E extends Element>(selector: string): E {
  const found = document.querySelector<E>(selector);
  if (!found) throw new Error(`play.html has no ${selector}`);
  return found;
}

const main = mount<HTMLElement>(".play-main");
const log = mount("#log");
const announcer = mount("#announcer");
const setupDialog = mount<HTMLDialogElement>("#setup");

/** The game on the board: none while an online game has not begun. */
let match: Match | null = null;
let computer: Side | null = null;
let level: Level = "normal";
let shown = 0;
let seen: GameState | null = null;
/** The online game this page is in, and its screens. */
let online: { game: OnlineGame; lobby: ReturnType<typeof createLobby> } | null = null;
/** Whether the player has started a game, not just the one behind the dialog the page opens on. */
let begun = false;

const device = phone();
const stayAwake = createAwake(device);

const thinker = createThinker(
  () => new Worker(new URL("./opponent-worker.ts", import.meta.url), { type: "module" }),
);

const storage = siteStorage();
const settings = deviceSettings();
// "Play with this team" on the team page hands the team over in the link, not through storage.
const linked = linkedTeam(location.hash, loadTeams(storage));
const offered = () => offeredTeams(loadTeams(storage), linked);

/** Puts a game on the board, with its log so far, which the announcer doesn't read out again. */
function show(next: Match | null): void {
  match = next;
  const lines = next?.log ?? [];
  log.replaceChildren(...lines.map((line) => html(document, "li", {}, line)));
  shown = lines.length;
  seen = null;
}

function leaveOnline(): void {
  online?.game.leave();
  online?.lobby.leave();
  online = null;
  delete main.dataset["screen"];
}

/** Takes a seat in the room: at once as its host, or from the join screen as a guest. */
function enterRoom(room: string, team: Placement[], host: boolean): void {
  begun = true;
  computer = null;
  show(null);
  const game = new OnlineGame({
    room,
    team,
    host,
    storage,
    connect: (options) => new Connection(options),
  });
  const lobby = createLobby(
    document,
    game,
    board,
    { offered: offered(), chosen: loadSetup(storage).teams[0] },
    device,
    storage,
  );
  online = { game, lobby };
  game.onChange(render);
  render();
}

function start(setup: Setup, room: string | null): void {
  thinker.stop();
  leaveOnline();
  if (room) {
    enterRoom(room, findTeam(setup.teams[0], offered()), true);
    return;
  }
  // A game at this screen: the address no longer names a room.
  setAddress({ room: null });
  const game = resolveSetup(setup, Math.random, offered());
  begun = true;
  computer = game.computer;
  level = game.level;
  show(newMatch(game.north, game.south, game.humans, game.turnTime));
  render();
}

const setup = createSetup(setupDialog, storage, start, linked);
const board = createBoard(document, (tile) =>
  act((current) => current.activate(tile, settings.get().moves === "confirm")),
);
const panel = createPanel(
  document,
  act,
  () => setup.open(false),
  () => online?.game.rematch(),
);
mount("#board .board-scroll").append(board.element);
wireZoom(mount<HTMLButtonElement>("#zoom-board"), mount<HTMLElement>("#board"), settings);
mount("#panel").append(panel.element);
document.body.append(panel.dialog);

/** Shows the last command, then waits before the next. */
function pace(): Promise<void> {
  render();
  return new Promise((resolve) => setTimeout(resolve, PACE_MS));
}

/** The game whose computer turn is under way, so that a render during it starts no other. */
let playing: Match | null = null;

async function computerTurn(): Promise<void> {
  const game = match;
  if (!game || !computer || !game.locked || playing === game) return;
  playing = game;
  const think = (state: GameState) => {
    const seed = Math.floor(Math.random() * 2 ** 32);
    return thinker.think({ state, level, seed });
  };
  try {
    await playTurn(game, computer, think, pace, () => game !== match);
  } finally {
    if (playing === game) playing = null;
    render();
  }
}

/** A command from the screen, for the game on the board while it is in play. */
function act(command: (current: Match) => void): void {
  const kind = online?.game.screen.kind;
  if (!match || (kind && kind !== "playing" && kind !== "over")) return;
  command(match);
  render();
}

/** Draws the game and the online screens, if any; the live region reads what changed. */
function render(): void {
  const screen = online?.game.screen;
  if (online && online.game.match !== match) show(online.game.match);
  if (match && (!screen || ON_THE_BOARD.includes(screen.kind))) draw(match);
  else if (panel.dialog.open) panel.dialog.close();
  // After the board, so that what the lobby says as the game begins is what is read.
  online?.lobby.update();
  // The screen stays on while a game is played, and only then.
  stayAwake(begun && !!match && !match.state.result && (!screen || screen.kind === "playing"));
}

/** Draws the game and appends the log; the live region reads the new lines and any turn change. */
function draw(game: Match): void {
  const seat = boardSeat(game, settings.get().orientation);
  const swung = board.update(game, seat);
  panel.update(game, online?.game ?? null, seat);
  const { state } = game;
  const fresh = game.log.slice(shown);
  shown += fresh.length;
  log.append(...fresh.map((line) => html(document, "li", {}, line)));
  log.scrollTop = log.scrollHeight;

  const turned = !seen || seen.turn !== state.turn;
  // At one screen the board turns with the turn, and the arrow keys with it, so the player is told.
  const seated = swung ? [seatText(seat)] : [];
  const said = turned && !state.result ? [...fresh, `${turnText(game)}.`, ...seated] : fresh;
  if (said.length > 0) announce(announcer, said.join(" "));
  // A button disabled under the focus drops it to the page; the player's turn picks it up again.
  const lost = !document.activeElement || document.activeElement === document.body;
  if (turned && lost && !game.locked && !state.result) board.focus();
  seen = state;
  void computerTurn();
}

wireHowToPlay(document, { note: KEEPS_RUNNING });
wireUnitGuide(document, {
  note: KEEPS_RUNNING,
  fallback: () => document.querySelector<HTMLElement>('#board [role="grid"] [tabindex="0"]'),
});
// A change in Settings shows at once.
onSettings(window, render);

document.addEventListener("keydown", (event) => {
  // A held key repeats, and a repeated A would commit the attack its first press aimed.
  const held = event.repeat || event.altKey || event.ctrlKey || event.metaKey;
  if (held || anyDialogOpen(document)) return;
  const key = event.key.toLowerCase();
  if (key === "escape") act((current) => current.cancel());
  else if (key === "m") act((current) => choose(current, "move"));
  else if (key === "a") act((current) => choose(current, "attack"));
});

setInterval(() => {
  // The game behind the setup dialog waits for it. Settings doesn't stop the clock: the player
  // chose the time limit with the game, and a pause would stretch a turn already running.
  if (setupDialog.open || !match) return;
  const before = match.state;
  match.tick();
  if (match.state === before) panel.clock(match);
  else render();
}, 250);

// A link to an online game opens its room. Any other visit starts with the new-game dialog, on
// the choice the link made, if any, which is remembered as Start remembers it; a link with
// `start` starts the game at once, unless its room was bad, which the dialog has to say. The
// address keeps only a good room, which a reload rejoins, so a reload never replays the link.
const room = new URLSearchParams(location.search).get("room");
const joining = room !== null && isRoomId(room);
const chosen = joining ? null : linkedSetup(location.search, loadSetup(storage));
setAddress({ room: joining ? room : null, opponent: null, level: null, side: null, start: null });
if (joining) {
  enterRoom(room, findTeam(loadSetup(storage).teams[0], offered()), false);
} else {
  if (chosen) saveSetup(storage, chosen.setup);
  if (chosen?.start && room === null) {
    start(chosen.setup, null);
  } else {
    show(newMatch(DEFAULT_TEAM, DEFAULT_TEAM, ["north", "south"], "off"));
    render();
    setup.open(true, room === null ? undefined : BAD_LINK);
  }
}
