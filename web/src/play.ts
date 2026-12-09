import type { GameState, Placement } from "@spirecrown/engine";
import { createBoard } from "./board-view";
import { html } from "./dom";
import { Match } from "./match";
import { SIDE_NAMES } from "./names";
import { choose, createPanel } from "./panel";

/** Rule 2.7, as the north side places it. */
const DEFAULT_TEAM: Placement[] = [
  { type: "cleric", x: 5, y: 0 },
  { type: "dark-magic-witch", x: 2, y: 1 },
  { type: "pyromancer", x: 3, y: 1 },
  { type: "pyromancer", x: 7, y: 1 },
  { type: "enchantress", x: 8, y: 1 },
  { type: "assassin", x: 1, y: 2 },
  { type: "knight", x: 4, y: 2 },
  { type: "knight", x: 5, y: 2 },
  { type: "knight", x: 6, y: 2 },
  { type: "scout", x: 9, y: 2 },
];

/** Wall-clock time, sped up in development by `?speed=N` to try the turn timer. */
function clock(): () => number {
  const asked = import.meta.env.DEV ? Number(new URLSearchParams(location.search).get("speed")) : 0;
  const speed = asked > 0 ? asked : 1;
  const start = Date.now();
  return () => start + (Date.now() - start) * speed;
}

function newMatch(): Match {
  return new Match({
    north: DEFAULT_TEAM,
    south: DEFAULT_TEAM,
    first: Math.random() < 0.5 ? "north" : "south",
    now: clock(),
  });
}

function mount(selector: string): Element {
  const found = document.querySelector(selector);
  if (!found) throw new Error(`play.html has no ${selector}`);
  return found;
}

const log = mount("#log");
const announcer = mount("#announcer");

let match = newMatch();
let shown = 0;
let seen: GameState | null = null;

const board = createBoard(document, (tile) => act((current) => current.activate(tile)));
const panel = createPanel(document, act, () => {
  match = newMatch();
  shown = 0;
  seen = null;
  log.replaceChildren();
  render();
});
mount("#board").prepend(board.element);
mount("#panel").append(panel.element);
document.body.append(panel.dialog);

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
  const said = turned && !state.result ? [...fresh, `${SIDE_NAMES[state.toMove]} to move.`] : fresh;
  if (said.length > 0) announcer.textContent = said.join(" ");
  seen = state;
}

document.addEventListener("keydown", (event) => {
  // A held key repeats, and a repeated A would commit the attack its first press aimed.
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || panel.dialog.open) return;
  const key = event.key.toLowerCase();
  if (key === "escape") act((current) => current.cancel());
  else if (key === "m") act((current) => choose(current, "move"));
  else if (key === "a") act((current) => choose(current, "attack"));
});

setInterval(() => {
  const before = match.state;
  match.tick();
  if (match.state === before) panel.clock(match);
  else render();
}, 250);

render();
