import { DEFAULT_TEAM } from "@spirecrown/engine";
import type { Command, GameState, Level, Placement, Side } from "@spirecrown/engine";
import { isRoomId, LESSON_IDS } from "@spirecrown/protocol";
import type { DailyTurnTime } from "@spirecrown/protocol";
import { signedInName } from "./account-link";
import { opensNewGame, readVisit, setAddress } from "./address";
import type { Arenas } from "./arenas";
import { createAwake } from "./awake";
import { boardSeat, createBoard } from "./board-view";
import { pause, playTurn } from "./computer";
import { countGames, lessonPlay, localGame } from "./counts";
import type { Counted } from "./counts";
import { announce, createVoice, finder, flagTitle, html, nextTask } from "./dom";
import type { How } from "./game-store";
import { KEEPS_RUNNING, STAYS, wireHowToPlay } from "./how-to-play";
import { markOffered } from "./learn-store";
import type { Lesson, Run } from "./lesson";
import { afterOffer } from "./lesson-offer";
import { Match } from "./match";
import type { TurnTimer } from "./match";
import { applyLatest, ensureLatest, holdUpdates } from "./offline";
import type { OnlineGame, Role, Screen } from "./online";
import { createPanel, seatText, turnText, wireKeys } from "./panel";
import { phone } from "./phone";
import { deviceSettings, onSettings } from "./settings";
import {
  arenasGame,
  createSetup,
  linkedSetup,
  linkedTeam,
  loadSetup,
  offeredTeams,
  resolveSetup,
  saveSetup,
} from "./setup";
import type { ArenasGame, Setup } from "./setup";
import { siteStorage } from "./storage";
import { findTeam } from "./team-code";
import { loadTeams } from "./team-store";
import type { SavedTeam } from "./team-store";
import { createThinker } from "./thinker";
import { PAIRED_PAGE_MS } from "./tournament-lines";
import { wireUnitGuide } from "./unit-links";

// The modules above run in one task once the rules' WebAssembly arrives. The page is built and its
// first game drawn in the next, so that on a slow phone neither holds up input as long as both
// would.
await nextTask();

/** Wall-clock time, sped up in development by `?speed=N` to try the turn timer. */
function clock(): () => number {
  const asked = import.meta.env.DEV ? Number(new URLSearchParams(location.search).get("speed")) : 0;
  const speed = asked > 0 ? asked : 1;
  const start = Date.now();
  return () => start + (Date.now() - start) * speed;
}

/** The online screens that show the board. On the last two it is frozen, under their notice. */
const ON_THE_BOARD: Screen["kind"][] = ["playing", "over", "outdated", "replaced"];

const BAD_LINK = "That game link isn't complete. Ask for it again, or start a new game here.";
const NO_LESSON =
  "There's no lesson by that name. Start a game here, or choose a lesson from Learn.";

const NO_SHOW =
  "Your opponent didn't arrive. You're back in the arenas, and your arena is open again.";

const ONLINE_FAILED = "Online play couldn't load. Check your connection, then try again.";
const LESSON_FAILED = "The lesson couldn't load. Check your connection, then try again.";

/** What the dialog says once the page has brought itself up to date for an online game. */
const UP_TO_DATE = "Spirecrown is up to date. Press Start to create your game.";

/** Online play and the lessons, which the page loads only when it shows them. */
type Online = typeof import("./play-online");
type Lessons = typeof import("./play-lesson");

/** The side played by the computer, or in a lesson by its script, and how it chooses. */
interface Opponent {
  side: Side;
  choose(state: GameState): Promise<Command>;
}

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

const mount = finder(document);

const main = mount<HTMLElement>(".play-main");
const log = mount("#log");
const announcer = mount("#announcer");
const say = createVoice(document, announcer);
const setupDialog = mount<HTMLDialogElement>("#setup");
const welcome = mount<HTMLDialogElement>("#welcome");

// A link to an online game opens its room, one to watch a game watches it, one to the arenas shows
// them, and one to a lesson starts that lesson. Any other visit starts with the new-game dialog,
// on the choice the link made, if any, which is remembered as Start remembers it; a link with
// `start` starts the game at once, unless its room was bad, which the dialog has to say, and
// `updated` says the page has just brought itself up to date for an online game. A device
// never offered the lessons is offered them first. The address keeps only a good room, a good
// room to watch, the arenas, or a lesson, which a reload shows again, so a reload never replays
// the link. What the address names is read by readVisit alone, which start.ts reads too, to offer
// the lessons only on a visit that comes to the new-game dialog.
const visit = readVisit(location.search);
const room = visit.room;
const joining = room !== null && isRoomId(room);
const watched = visit.watch;
const watching = !joining && watched !== null && isRoomId(watched);
const arenasLink = !joining && !watching && visit.arenas !== null;
const lessonId = joining || watching || arenasLink ? null : visit.lesson;
const addressed = LESSON_IDS.find((id) => id === lessonId);

/** The game on the board: none while an online game has not begun. */
let match: Match | null = null;
let opponent: Opponent | null = null;
/** The lesson on the page, if any, and its panel, made when the first lesson starts. */
let run: Run | null = null;
let lessonView: ReturnType<Lessons["createLessonView"]> | null = null;
/** The prepared team the computer fields in the game on the board, if it fields one. */
let fielded: SavedTeam | null = null;
let shown = 0;
let seen: GameState | null = null;
/** The online game this page is in, its screens, and online play's code, which has loaded. */
let online: {
  code: Online;
  game: OnlineGame;
  lobby: ReturnType<Online["createLobby"]>;
  phrases: ReturnType<Online["createPhrases"]>;
  report: ReturnType<Online["createReport"]>;
  /** After a tournament's game, the tournament, which pairs the player again. */
  tournament: InstanceType<Online["TournamentClient"]> | null;
} | null = null;
/** Whether the player has started a game, not just the one behind the dialog the page opens on. */
let begun = false;

const device = phone();
const stayAwake = createAwake(device);
/** The arenas, while they are on screen or the player waits in them beside a computer game. */
let arenas: { lobby: Arenas; view: ReturnType<Online["createArenas"]> } | null = null;

const thinker = createThinker(
  () => new Worker(new URL("./opponent-worker.ts", import.meta.url), { type: "module" }),
);

/**
 * The computer, thinking in its worker at this level. The worker starts loading now, as the game
 * begins, so that the computer's first turn doesn't wait for it, whichever side moves first. Made
 * after the game is put on the board, which ends the worker of the game it replaces.
 */
function computerOpponent(side: Side, level: Level): Opponent {
  thinker.warm();
  return {
    side,
    choose: (state) => thinker.think({ state, level, seed: Math.floor(Math.random() * 2 ** 32) }),
  };
}

const storage = siteStorage();
const settings = deviceSettings();
const counts = countGames(window);
/** How each game at this screen is played, for My games. A lesson's game isn't kept. */
const ways = new WeakMap<Match, Pick<How, "mode" | "level">>();
/** How a game between two players at this screen is played. */
const AT_TABLE = { mode: "table", level: null } as const;
/** The games already kept, so that each is kept once. */
const kept = new WeakSet<Match>();
// "Play with this team" on the team page hands the team over in the link, not through storage.
const linked = linkedTeam(location.hash, loadTeams(storage));
const offered = () => offeredTeams(loadTeams(storage), linked);

/**
 * Puts a game on the board, with its log so far, which the announcer doesn't read out again. The
 * computer's search for the game it replaces is ended. With no game to replace, as when a lesson's
 * first game begins after its team form, the computer's worker is kept, which is already loading
 * for the game put.
 */
function put(next: Match | null): void {
  if (match) thinker.stop();
  match = next;
  const lines = next?.log ?? [];
  log.replaceChildren(...lines.map((line) => html(document, "li", {}, line)));
  shown = lines.length;
  seen = null;
}

/**
 * Puts a game on the board and counts what is now played there: `counted`, a game at this screen
 * or a lesson, or nothing. A game or lesson it replaces before the end is counted as left.
 */
function show(next: Match | null, counted: Counted | null = null): void {
  counts.start(counted);
  put(next);
}

/** Tells the lobby whether the page is hidden, so that someone sitting at the arena is notified. */
function tellAway(): void {
  arenas?.lobby.setAway(document.visibilityState === "hidden");
}

/** Closes the lobby's socket, and with it the player's arena. */
function leaveArenas(): void {
  document.removeEventListener("visibilitychange", tellAway);
  // Cleared first: closing the socket reports its status, which draws the page again.
  const left = arenas;
  arenas = null;
  left?.lobby.leave();
  left?.view.leave();
  delete main.dataset["screen"];
}

function leaveOnline(): void {
  online?.game.leave();
  online?.lobby.leave();
  online?.phrases.leave();
  online?.report.leave();
  online?.tournament?.close();
  online = null;
  leaveArenas();
}

/**
 * Takes a seat in the room: at once as its host or as a paired player, or from the join screen as
 * a guest; or watches it, with no team.
 */
function enterRoom(
  code: Online,
  room: string,
  team: Placement[],
  role: Role,
  dailyArena = false,
): void {
  const { OnlineGame, Connection, createLobby, createPhrases, createReport } = code;
  begun = true;
  opponent = null;
  fielded = null;
  show(null);
  const game = new OnlineGame({
    room,
    team,
    role,
    dailyArena,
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
  online = {
    code,
    game,
    lobby,
    phrases: createPhrases(document, game, panel.dialog),
    report: createReport(document, game, storage, panel.dialog),
    tournament: null,
  };
  game.onChange(render);
  render();
}

/** Puts a game at this screen on the board, against the computer or between two players here. */
function startLocal(setup: Setup): void {
  const game = resolveSetup(setup, Math.random, offered(), fielded?.id ?? null);
  begun = true;
  const { computer, level } = game;
  fielded = game.computerTeam;
  const next = newMatch(game.north, game.south, game.humans, game.turnTime);
  ways.set(next, computer ? { mode: "computer", level } : AT_TABLE);
  show(next, localGame(next, computer, level));
  opponent = computer && computerOpponent(computer, level);
  render();
}

function start(setup: Setup, room: string | null): void {
  if (room) {
    // The new-game dialog has loaded online play before making the room.
    withOnline((code) => {
      leaveOnline();
      enterRoom(code, room, findTeam(setup.teams[0], offered()), "host");
    });
    return;
  }
  leaveOnline();
  // A game at this screen: the address no longer names a room or the arenas.
  setAddress({ room: null, watch: null, arenas: null });
  startLocal(setup);
}

/**
 * The player leaves the arenas for a room, with the team chosen there; `dailyArena` when Quick
 * game sat them at a daily arena.
 */
function leaveForRoom(code: Online, room: string, role: Role, dailyArena = false): void {
  const team = findTeam(arenas?.view.team() ?? "default", offered());
  leaveArenas();
  setAddress({ room, watch: null, arenas: null });
  enterRoom(code, room, team, role, dailyArena);
}

/**
 * Once a tournament's game is over, or its opponent never arrived, its player is back in the
 * tournament, which pairs them again: the next room opens after PAIRED_PAGE_MS.
 */
function rejoinTournament(current: NonNullable<typeof online>): void {
  const { code } = current;
  const tournament = code.rejoining(current.game);
  if (!tournament || current.tournament) return;
  const client = new code.TournamentClient({
    id: tournament.id,
    connect: (options) => new code.Connection(options),
    onPaired: (room) => {
      flagTitle(document, "Paired");
      setTimeout(() => {
        if (online === current) nextRoom(code, room);
      }, PAIRED_PAGE_MS);
    },
  });
  current.tournament = client;
  client.onChange(render);
}

/** The tournament's next room, where the player's seat waits for them. */
function nextRoom(code: Online, room: string): void {
  leaveOnline();
  setAddress({ room, watch: null, arenas: null });
  enterRoom(code, room, findTeam(loadSetup(storage).teams[0], offered()), "guest");
}

/** The lobby paired the player: the game on the board, if any, gives way to the room. */
function onPaired(code: Online, room: string): void {
  flagTitle(document, "Opponent found");
  leaveForRoom(code, room, "paired");
}

/**
 * Quick game for a daily game, which the API starts rather than the lobby: the player sits at the
 * daily arena that has waited longest, or opens one and waits in it. A problem, such as the
 * limit, is told in the arenas.
 */
async function quickDaily(code: Online, turnTime: DailyTurnTime): Promise<void> {
  const started = await code.startDaily({ turnTime, arena: true });
  if (!arenas) return;
  if (started.ok) {
    const { room, role } = started.data;
    return leaveForRoom(code, room, role, role === "paired");
  }
  arenas.lobby.tell(code.PROBLEMS[started.problem]);
  render();
}

/** A computer game while the player's arena waits, with the arenas' team and the stored rest. */
function waitWithComputer(): void {
  if (!arenas) return;
  const saved = loadSetup(storage);
  arenas.view.beside(true);
  startLocal({
    ...saved,
    opponent: "computer",
    side: "random",
    teams: [arenas.view.team(), saved.teams[1]],
  });
  board.focus();
}

/**
 * Shows the arenas in place of any game; with `seek`, presses Quick game with it at once, or with
 * the game the arenas show for "shown". The team and game chosen there are kept in the stored
 * setup.
 */
function showArenas(code: Online, seek?: ArenasGame | "shown", notice?: string): void {
  const { Arenas, Connection, createArenas } = code;
  leaveOnline();
  opponent = null;
  show(null);
  // Leaving the game draws it once more, with its result; that dialog would keep the focus from
  // the arenas and, closed later, give it back to the hidden board.
  if (panel.dialog.open) panel.dialog.close();
  setAddress({ room: null, watch: null, arenas: "" });
  const lobby = new Arenas({
    connect: (options) => new Connection(options),
    onPaired: (room) => onPaired(code, room),
  });
  const saved = loadSetup(storage);
  const view = createArenas(document, lobby, {
    teams: { offered: offered(), chosen: saved.teams[0] },
    game: arenasGame(saved),
    signedIn: signedInName(storage) !== null,
    onChoice: (team, { turnTime, rated }) => {
      const now = loadSetup(storage);
      saveSetup(storage, {
        ...now,
        teams: [team, now.teams[1]],
        turnTimes: { ...now.turnTimes, online: turnTime },
        rated,
      });
    },
    onDaily: (turnTime) => quickDaily(code, turnTime),
    waitWithComputer,
  });
  arenas = { lobby, view };
  document.addEventListener("visibilitychange", tellAway);
  tellAway();
  lobby.onChange(render);
  if (seek) void view.quickGame(seek === "shown" ? view.game() : seek);
  if (notice) lobby.tell(notice);
  render();
}

/**
 * Sets the lesson up: a drill on the board at its first step, or a practice game at its team form,
 * with the last team chosen checked. Start over does it again.
 */
function startLesson(code: Lessons, lesson: Lesson): void {
  markOffered(storage);
  const started = code.startRun(lesson, { now: clock() }, run);
  begun = true;
  run = started;
  lessonView ??= code.createLessonView(document, mount("#lesson"), {
    restart: () => {
      if (run) startLesson(code, run.lesson);
    },
    begin: () => {
      // The lesson is counted from its team form on, so only the board changes.
      put(run?.match ?? null);
      render();
      board.focus();
    },
    openRules: (part) => void howToPlay.open(part),
    announce: (words) => announce(announcer, words),
    storage,
  });
  lessonView.show(started);
  show(started.match, lessonPlay(started));
  opponent =
    started instanceof code.LessonRun
      ? { side: "north", choose: () => Promise.resolve(started.reply()) }
      : computerOpponent("north", started.lesson.game.level);
  render();
}

/**
 * Code the page loads the first time it needs it. If it can't load, the error is reported and the
 * promise rejects with an error saying `failed`, the words the page shows; the next call tries again.
 */
function later<M>(load: () => Promise<M>, failed: string): () => Promise<M> {
  let loading: Promise<M> | null = null;
  return () => {
    loading ??= load().catch((error: unknown) => {
      loading = null;
      reportError(error);
      throw new Error(failed);
    });
    return loading;
  };
}

const loadOnline = later(() => import("./play-online"), ONLINE_FAILED);
const loadLessons = later(() => import("./play-lesson"), LESSON_FAILED);

/**
 * Runs `then` with online play's code. It has loaded by every call, from an online screen or from
 * Start after the new-game dialog loaded it; if it somehow hasn't and can't, the dialog says so.
 */
function withOnline(then: (code: Online) => void): void {
  loadOnline().then(then, (error: Error) => setup.open(false, error.message));
}

const setup = createSetup(setupDialog, storage, start, {
  linked,
  last: () => fielded?.id ?? null,
  online: loadOnline,
});
const board = createBoard(
  document,
  (tile) => act((current) => current.activate(tile, settings.get().moves === "confirm")),
  { onIdle: render },
);
const note = addressed ? STAYS : KEEPS_RUNNING;
// A dialog's link can be hidden while the dialog is open, as "Why?" is when the turn times out;
// on close the focus then goes to the board.
const fallback = () => document.querySelector<HTMLElement>('#board [role="grid"] [tabindex="0"]');
const howToPlay = wireHowToPlay(document, { note, fallback });
const panel = createPanel(
  document,
  act,
  // While the player's arena waits, Play again starts the next computer game at once.
  () => (arenas && arenas.lobby.state.kind !== "idle" ? waitWithComputer() : setup.open(false)),
  () => online?.game.rematch(),
  () => withOnline((code) => showArenas(code, online?.game.seek ?? undefined)),
  () => withOnline(showArenas),
  (part) => void howToPlay.open(part),
);
// A new version is offered only while no game is on the board.
const recheckUpdate = holdUpdates(() => !setupDialog.open && match !== null && !match.state.result);
mount("#board .board-scroll").append(board.element);
mount("#panel").append(panel.element);
document.body.append(panel.dialog);

/** Shows the last command, then waits until it has played out before the next. */
function pace(): Promise<void> {
  render();
  return pause(board.idle);
}

/** The game whose computer turn is under way, so that a render during it starts no other. */
let playing: Match | null = null;

async function computerTurn(): Promise<void> {
  const game = match;
  if (!game || !opponent || !game.locked || playing === game) return;
  playing = game;
  try {
    await playTurn(game, opponent.side, opponent.choose, pace, () => game !== match);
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

/** Draws the game, the online screens, and the arenas; the live region reads what changed. */
function render(): void {
  const game = online?.game;
  const screen = game?.screen;
  // A stranger who never arrived: back to the arenas, with the player's arena open again. At once,
  // since the room draws the page again as it closes, and it would show the arenas twice.
  if (online && game?.role === "paired" && screen?.kind === "expired" && !game.match) {
    return showArenas(online.code, game.seek ?? "shown", NO_SHOW);
  }
  if (online) rejoinTournament(online);
  if (game && game.match !== match) show(game.match);
  if (match && (!screen || ON_THE_BOARD.includes(screen.kind))) draw(match);
  else if (panel.dialog.open) panel.dialog.close();
  // After the board, so that what the lobby says as the game begins is what is read.
  online?.lobby.update(online.tournament?.paired);
  online?.phrases.update();
  online?.report.update();
  if (arenas) showWaiting(arenas);
  counts.update();
  // The screen stays on while a game is played, and only then.
  stayAwake(begun && !!match && !match.state.result && (!screen || screen.kind === "playing"));
  recheckUpdate();
}

/**
 * The arenas alone, or the bar above a computer game while the player's arena waits. Once the
 * player closes that arena, the bar goes and the game goes on as a plain computer game; an arena
 * that closes for any other reason leaves the bar, saying why, with Quick game to open it again.
 */
function showWaiting({ lobby, view }: NonNullable<typeof arenas>): void {
  if (match && lobby.state.kind === "idle" && !lobby.problem) {
    leaveArenas();
    setAddress({ room: null, watch: null, arenas: null });
    withOnline(({ CLOSED }) => announce(announcer, CLOSED));
    board.focus();
    return;
  }
  main.dataset["screen"] = match ? "arenas-waiting" : "arenas";
  view.update();
}

/** Draws the game and appends the log; the live region reads the new lines and any turn change. */
function draw(game: Match): void {
  const { orientation, look } = settings.get();
  const seat = boardSeat(game, orientation);
  run?.update();
  const swung = board.update(game, seat, look, run?.goals());
  // The panel follows the seat the board is drawn from, which waits for the animation to turn.
  panel.update(
    game,
    online?.game ?? null,
    board.seat,
    fielded,
    look,
    !board.moving,
    online?.tournament ?? null,
  );
  const { state } = game;
  const fresh = game.log.slice(shown);
  shown += fresh.length;
  log.append(...fresh.map((line) => html(document, "li", {}, line)));
  log.scrollTop = log.scrollHeight;

  const turned = !seen || seen.turn !== state.turn;
  // At one screen the board turns with the turn, and the arrow keys with it, so the player is told,
  // even when it turns after the turn's own words, once the last command has played out.
  const seated = swung ? [seatText(seat)] : [];
  const said = [...(turned && !state.result ? [...fresh, `${turnText(game)}.`] : fresh), ...seated];
  if (run && lessonView) said.push(...lessonView.update(run));
  if (said.length > 0) say(said.join(" "));
  // A button disabled under the focus drops it to the page; the player's turn picks it up again.
  const lost = !document.activeElement || document.activeElement === document.body;
  if (turned && lost && !game.locked && !state.result) board.focus();
  seen = state;
  void computerTurn();
  void keep(game);
}

/**
 * Keeps a finished game in My games, once: online, once the server has revealed the seed, which
 * comes with the last command. The result dialog then links to its replay. A watched game isn't
 * the player's, so it isn't kept. The code that keeps games loads when the first one ends.
 */
async function keep(game: Match): Promise<void> {
  const local = ways.get(game);
  const revealed = online && !game.watching ? online.game.revealed : null;
  if (!game.state.result || kept.has(game) || !(local || revealed)) return;
  kept.add(game);
  const how: How = {
    mode: local?.mode ?? "online",
    level: local?.level ?? null,
    side: local?.mode === "table" ? null : game.seat,
    seed: revealed?.seed ?? null,
    commitment: revealed?.commitment ?? null,
  };
  // Code that couldn't load keeps nothing, which the dialog says as it does a store that fails.
  const id = await import("./keep-game").then(
    (code) => code.keepGame(game, how),
    () => null,
  );
  // The dialog of a game since replaced by another isn't shown, so it is told nothing.
  if (game === match) panel.kept(id);
}

wireUnitGuide(document, { note, fallback });
// A change in Settings shows at once.
onSettings(window, render);

wireKeys(document, act);
document
  .querySelector("#online .flip")
  ?.addEventListener("click", () => act((current) => current.flip()));

setInterval(() => {
  // The game behind the setup dialog and the lessons' offer waits for them. Settings doesn't stop
  // the clock: the player chose the time limit with the game, and a pause would stretch a turn
  // already running.
  if (setupDialog.open || welcome.open || !match) return;
  const before = match.state;
  match.tick();
  if (match.state === before) panel.clock(match);
  else render();
}, 250);

/**
 * Puts a game at this screen on the board behind the new-game dialog, and opens the dialog after
 * the lessons' offer, if the device is offered them: saying `problem`, as why the page couldn't
 * open what its address named, or that the page has just brought itself up to date; or else the
 * link's choice starts its game at once if it asked to.
 */
function newGameBehind(problem: string | null): void {
  const behind = newMatch(DEFAULT_TEAM, DEFAULT_TEAM, ["north", "south"], "off");
  ways.set(behind, AT_TABLE);
  show(behind);
  render();
  // The game behind the dialog is counted only if the dialog closes for good without starting
  // another, as Escape does with "A friend online" chosen; the close event comes after a room's
  // game has started or the dialog has opened again to say why not. A game at one screen has no
  // level, so the one given is never sent.
  const played = () => {
    if (setupDialog.open) return;
    setupDialog.removeEventListener("close", played);
    if (match === behind) counts.start(localGame(behind, null, "easy"));
  };
  setupDialog.addEventListener("close", played);
  afterOffer(welcome, () => {
    if (problem) setup.open(true, problem);
    else if (chosen?.start) start(chosen.setup, null);
    else setup.open(true);
  });
}

const updated = new URLSearchParams(location.search).has("updated");
const chosen =
  joining || watching || arenasLink || addressed
    ? null
    : linkedSetup(location.search, loadSetup(storage));
setAddress({
  room: joining ? room : null,
  watch: watching ? watched : null,
  arenas: arenasLink ? "" : null,
  lesson: addressed ?? null,
  opponent: null,
  level: null,
  side: null,
  start: null,
  updated: null,
});
/** A game at this screen behind the new-game dialog, which says the address's code couldn't load. */
function couldNotOpen(error: Error): null {
  newGameBehind(error.message);
  return null;
}

// The page's module finishes, and "Loading the game…" goes, once what the address names is shown.
if (joining || watching || arenasLink) {
  // A room is joined on the server's version: a page on an older one updates and reloads first,
  // or joins as it is when the new version doesn't take over in time.
  const reloading = joining && (await ensureLatest()) && (await applyLatest());
  const code = reloading ? null : await loadOnline().catch(couldNotOpen);
  if (code && joining) {
    enterRoom(code, room, findTeam(loadSetup(storage).teams[0], offered()), "guest");
  } else if (code && watching) enterRoom(code, watched, [], "watcher");
  else if (code) showArenas(code);
} else if (addressed) {
  const code = await loadLessons().catch(couldNotOpen);
  const lesson = code?.LESSONS.find(({ id }) => id === addressed);
  if (code && lesson) startLesson(code, lesson);
} else {
  if (chosen) saveSetup(storage, chosen.setup);
  const unopened = room !== null || watched !== null ? BAD_LINK : NO_LESSON;
  newGameBehind(opensNewGame(visit) ? (updated ? UP_TO_DATE : null) : unopened);
}
