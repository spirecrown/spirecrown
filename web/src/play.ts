import { DEFAULT_TEAM } from "@spirecrown/engine";
import type { GameState, Level, Placement, Side } from "@spirecrown/engine";
import { createBoard } from "./board-view";
import { playTurn } from "./computer";
import { announce, html } from "./dom";
import { Match } from "./match";
import { choose, createPanel, turnText } from "./panel";
import { createSetup, linkedTeam, offeredTeams, resolveSetup, siteStorage } from "./setup";
import type { Setup } from "./setup";
import { loadTeams } from "./team-store";
import { createThinker } from "./thinker";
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

function newMatch(north: Placement[], south: Placement[], humans: Side[]): Match {
  return new Match({
    north,
    south,
    first: Math.random() < 0.5 ? "north" : "south",
    now: clock(),
    humans,
  });
}

function mount<E extends Element>(selector: string): E {
  const found = document.querySelector<E>(selector);
  if (!found) throw new Error(`play.html has no ${selector}`);
  return found;
}

const log = mount("#log");
const announcer = mount("#announcer");
const setupDialog = mount<HTMLDialogElement>("#setup");

// Two players until the setup dialog starts the game it describes.
let match = newMatch(DEFAULT_TEAM, DEFAULT_TEAM, ["north", "south"]);
let computer: Side | null = null;
let level: Level = "normal";
let shown = 0;
let seen: GameState | null = null;

const thinker = createThinker(
  () => new Worker(new URL("./opponent-worker.ts", import.meta.url), { type: "module" }),
);

const storage = siteStorage();
// "Play with this team" on the team page hands the team over in the link, not through storage.
const linked = linkedTeam(location.hash, loadTeams(storage));

function start(setup: Setup): void {
  const game = resolveSetup(setup, Math.random, offeredTeams(loadTeams(storage), linked));
  thinker.stop();
  computer = game.computer;
  level = game.level;
  match = newMatch(game.north, game.south, game.humans);
  shown = 0;
  seen = null;
  log.replaceChildren();
  render();
}

const setup = createSetup(setupDialog, storage, start, linked);
const board = createBoard(document, (tile) => act((current) => current.activate(tile)));
const panel = createPanel(document, act, () => setup.open(false));
mount("#board .board-scroll").append(board.element);
wireZoom(
  mount<HTMLButtonElement>("#zoom-board"),
  mount<HTMLElement>("#board"),
  siteStorage(() => sessionStorage),
);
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
  if (!computer || !game.locked || playing === game) return;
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

function act(command: (current: Match) => void): void {
  command(match);
  render();
}

/** Draws the game and appends the log; the live region reads the new lines and any turn change. */
function render(): void {
  board.update(match);
  panel.update(match);
  const { state } = match;
  const fresh = match.log.slice(shown);
  shown += fresh.length;
  log.append(...fresh.map((line) => html(document, "li", {}, line)));
  log.scrollTop = log.scrollHeight;

  const turned = !seen || seen.turn !== state.turn;
  const said = turned && !state.result ? [...fresh, `${turnText(match)}.`] : fresh;
  if (said.length > 0) announce(announcer, said.join(" "));
  // A button disabled under the focus drops it to the page; the player's turn picks it up again.
  const lost = !document.activeElement || document.activeElement === document.body;
  if (turned && lost && !match.locked && !state.result) board.focus();
  seen = state;
  void computerTurn();
}

document.addEventListener("keydown", (event) => {
  const dialogOpen = panel.dialog.open || setupDialog.open;
  // A held key repeats, and a repeated A would commit the attack its first press aimed.
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || dialogOpen) return;
  const key = event.key.toLowerCase();
  if (key === "escape") act((current) => current.cancel());
  else if (key === "m") act((current) => choose(current, "move"));
  else if (key === "a") act((current) => choose(current, "attack"));
});

setInterval(() => {
  // The game behind the setup dialog waits for it.
  if (setupDialog.open) return;
  const before = match.state;
  match.tick();
  if (match.state === before) panel.clock(match);
  else render();
}, 250);

render();
setup.open(true);
