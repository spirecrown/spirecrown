// Stand-ins for the tests of online play: a connection the test opens and drops by hand, and a
// table, which is the server's own Room (server/src/room.ts) behind such
// connections, wired as its Durable Object wires it (server/src/room-object.ts). The games
// under test are real; only the socket between them and the room is missing.
import type { Placement, Side, Tile } from "@spirecrown/engine";
import { newSeatToken } from "@spirecrown/protocol";
import type {
  ClientMessage,
  PushSender,
  RatingOutcome,
  RoomOptions,
  ServerMessage,
  TurnTime,
} from "@spirecrown/protocol";
import { DUEL } from "../../protocol/tests/helpers";
import { reaches, Room } from "../../server/src/room";
import type { Account, Game, Outgoing } from "../../server/src/room";
import { counting } from "../../server/tests/helpers";
import type { Connection, ConnectionOptions, Status } from "../src/connection";
import type { Match } from "../src/match";
import { OnlineGame } from "../src/online";
import type { Role } from "../src/online";
import { CHANGES, fakeStorage, ROOM, START, TOURNAMENT } from "./helpers";

/** A message as it is after the socket: text, and read back. */
function overTheWire<T>(message: T): T {
  return JSON.parse(JSON.stringify(message)) as T;
}

/** What a wire's messages reach: a room, the lobby, or nothing. */
export interface Server<Send = ClientMessage, Hear = ServerMessage> {
  hear(wire: Wire<Send, Hear>, message: Send): void;
  lost(wire: Wire<Send, Hear>): void;
  /** The socket opened, before its hello: the lobby speaks first. */
  opened?(wire: Wire<Send, Hear>): void;
}

/**
 * One page's connection to a room or the lobby, as the test sees it. The page was given the other
 * end by `connect`: a Connection whose `send` is false while the wire is not open, and whose
 * `close` ends it.
 */
export class Wire<Send = ClientMessage, Hear = ServerMessage> {
  /** Everything the page sent, hello included, first to last. */
  readonly sent: Send[] = [];
  /** The game closed the connection for good. */
  closed = false;
  isOpen = false;
  /** The seat token the room knows this socket by. */
  token: string | null = null;
  /** The signed-in player the Worker named on this socket's upgrade; null for a guest. */
  account: Account | null = null;

  constructor(
    readonly options: ConnectionOptions<Send, Hear>,
    private readonly server: Server<Send, Hear>,
  ) {}

  /**
   * The socket opens, as the first time or after a drop: hello goes first, as Connection sends
   * it, unless there is none, and then the page hears that the socket is open.
   */
  open(): void {
    this.isOpen = true;
    this.server.opened?.(this);
    const hello = this.options.hello();
    if (hello !== null) this.say(hello);
    this.options.onStatus("open", 0);
  }

  /** The socket drops, and the connection starts trying again. */
  drop(attempt = 1): void {
    this.isOpen = false;
    this.options.onStatus("reconnecting", attempt);
    this.server.lost(this);
  }

  /** The connection reports a status and nothing else changes. */
  status(status: Status, attempt = 0): void {
    this.options.onStatus(status, attempt);
  }

  /** The server says this to the page. */
  deliver(message: Hear): void {
    this.options.onMessage(overTheWire(message));
  }

  say(message: Send): boolean {
    if (!this.isOpen || this.closed) return false;
    const sent = overTheWire(message);
    this.sent.push(sent);
    this.server.hear(this, sent);
    return true;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const wasOpen = this.isOpen;
    this.isOpen = false;
    this.options.onStatus("closed", 0);
    if (wasOpen) this.server.lost(this);
  }
}

/** A `connect` for one page, and the wire it made once the page has called it. */
export interface Link<Send = ClientMessage, Hear = ServerMessage> {
  connect: (options: ConnectionOptions<Send, Hear>) => Connection<Send, Hear>;
  readonly wire: Wire<Send, Hear>;
}

export function linkTo<Send, Hear>(
  server: Server<Send, Hear>,
  made: (wire: Wire<Send, Hear>) => void = () => undefined,
): Link<Send, Hear> {
  let wire: Wire<Send, Hear> | undefined;
  return {
    connect(options) {
      wire = new Wire(options, server);
      made(wire);
      const { say, close } = wire;
      return { send: say.bind(wire), close: close.bind(wire) } as unknown as Connection<Send, Hear>;
    },
    get wire() {
      if (!wire) throw new Error("the page has not connected");
      return wire;
    },
  };
}

/** A link with no server behind it: the test delivers every message by hand. */
export function loneLink<Send = ClientMessage, Hear = ServerMessage>(): Link<Send, Hear> {
  return linkTo<Send, Hear>({ hear: () => undefined, lost: () => undefined });
}

export interface PlayerOptions {
  role: Role;
  dailyArena?: boolean;
  team?: Placement[];
  storage?: Storage;
  now?: () => number;
}

/** An OnlineGame over the link, with its storage and its wire. */
export function playerOn(link: Link, options: PlayerOptions) {
  const storage = options.storage ?? fakeStorage();
  const game = new OnlineGame({
    room: ROOM,
    team: options.team ?? DUEL,
    role: options.role,
    storage,
    connect: link.connect,
    ...(options.dailyArena && { dailyArena: options.dailyArena }),
    ...(options.now && { now: options.now }),
  });
  return {
    game,
    storage,
    get wire() {
      return link.wire;
    },
  };
}

export type Player = ReturnType<typeof playerOn>;

export interface TableOptions {
  turnTime?: TurnTime;
  /** The side the room draws to move first (rule 3.1). */
  first?: Side;
  /** The services the room notifies through: none, as in development. */
  push?: PushSender[];
  /** Spectators see the game a full round behind, as row 37 marks a rated game. */
  delayed?: true;
  /** The two accounts the lobby paired for a rated game, which only they may join. */
  rated?: [string, string];
  /** A daily room open in the arenas. */
  listed?: true;
  /**
   * A room the Weekly Arena made for a pairing: keltz holds North's seat and mira South's, each
   * with the DUEL, before either has opened it.
   */
  tournament?: true;
}

/** The tournament whose rooms the tests open, as a room names it. */
export const WEEKLY_ARENA = { id: TOURNAMENT, name: "Weekly Arena" };

/** Whether the wire is a spectator's, opened with `watch`. */
function watching(wire: Wire): boolean {
  return new URL(wire.options.url).searchParams.has("watch");
}

/**
 * A room with nobody in it yet. Messages from the games wait until `settle`, since a socket
 * never answers inside `send`; the room's answers then reach the games at once.
 */
export function openTable({
  turnTime = "standard",
  first = "north",
  push = [],
  delayed,
  rated,
  listed,
  tournament,
}: TableOptions = {}) {
  const clock = { now: START };
  const wires: Wire[] = [];
  const inbox: { wire: Wire; message: ClientMessage }[] = [];
  /** The open sockets that have said hello, as each socket's attachment says. */
  const greeted = new Set<Wire>();
  let caller: Wire | null = null;
  const bytes = counting();
  const options: RoomOptions = { turnTime };
  const others = () => wires.filter((wire) => wire !== caller && wire.isOpen);
  const seat = (account: Account) => ({
    token: newSeatToken(bytes),
    team: DUEL,
    rematch: false,
    account,
  });

  const room: Room = new Room(
    {
      ...Room.create(ROOM, options, START, {
        ...(rated && { from: "lobby" as const, rated }),
        ...(listed && { listed }),
        ...(tournament && {
          from: "tournament" as const,
          tournament: { ...WEEKLY_ARENA, seats: { north: seat(KELTZ), south: seat(MIRA) } },
        }),
      }),
      ...(delayed && { delayed }),
    },
    {
      now: () => clock.now,
      // The one-byte draw is who moves first; the rest are tokens and seeds, never the same twice.
      random: (count) => (count === 1 ? Uint8Array.of(first === "north" ? 0 : 255) : bytes(count)),
      connected: (side) => others().some((wire) => room.seatOf(wire.token) === side),
      watchers: () => others().filter(watching).length,
      timeScale: 1,
      push,
      // The games here are not what the counts are about: the room counts nothing.
      language: null,
      count: () => undefined,
    },
  );

  function route(out: Outgoing[], from: Wire | null): void {
    const sockets = wires
      .filter((wire) => wire.isOpen)
      .map((wire) => ({
        wire,
        socket: { seat: room.seatOf(wire.token), watching: watching(wire), caller: wire === from },
      }));
    for (const { to, message } of out) {
      for (const { wire, socket } of sockets) if (reaches(to, socket)) wire.deliver(message);
    }
  }

  function answer(wire: Wire, message: ClientMessage): void {
    caller = wire;
    const first = !greeted.has(wire);
    if (message.type === "hello") greeted.add(wire);
    if (watching(wire)) {
      route(room.watch(message, first).out, wire);
      caller = null;
      return;
    }
    const reply = room.receive(room.seatOf(wire.token), message, wire.account);
    wire.token = reply.seat ? (room.record.seats[reply.seat]?.token ?? null) : null;
    // One socket a seat: a hello or a join that takes a seat back ends the seat's older socket.
    if (reply.seat) {
      for (const older of wires) {
        if (older !== wire && room.seatOf(older.token) === reply.seat) {
          older.token = null;
          older.isOpen = false;
        }
      }
    }
    route(reply.out, wire);
    caller = null;
  }

  const server: Server = {
    hear: (wire, message) => void inbox.push({ wire, message }),
    lost(wire) {
      greeted.delete(wire);
      if (watching(wire)) return route(room.unwatch(), null);
      const seat = room.seatOf(wire.token);
      if (seat) route(room.disconnect(seat), null);
    },
  };

  const table = {
    room,
    clock,
    options,
    /** The room's game, once both seats are taken. */
    get game(): Game {
      const { game } = room.record;
      if (!game) throw new Error("the game has not begun");
      return game;
    },
    link: (): Link => linkTo(server, (wire) => wires.push(wire)),
    player: (playerOptions: PlayerOptions) =>
      playerOn(table.link(), { now: () => clock.now, ...playerOptions }),
    /** A spectator's page, its socket opened and its hello answered. */
    watcher() {
      const watcher = table.player({ role: "watcher", team: [] });
      watcher.wire.open();
      table.settle();
      return watcher;
    },
    /** The room answers everything sent so far, and whatever those answers bring. */
    settle(): void {
      for (let next = inbox.shift(); next; next = inbox.shift()) answer(next.wire, next.message);
    },
    /** The room's alarm rings. */
    wake(): void {
      route(room.wake().out, null);
    },
    /**
     * The archive has each finished game the room queued, as its Durable Object writes them, and
     * this is what the write made of the players' ratings: null for a casual game.
     */
    archive(ratings: RatingOutcome | null = null): void {
      for (const { id } of [...(room.record.unarchived ?? [])]) {
        route(room.archived(id, true, ratings), null);
      }
    },
    /** A sign-up claims the seat this token holds, as the Worker asks the room to. */
    claim(token: string, account: Account): void {
      route(room.claim(token, account), null);
    },
  };
  return table;
}

export type Table = ReturnType<typeof openTable>;

/** A table whose host has joined and waits: North's seat is taken, South's is free. */
export function hosted(options: TableOptions = {}) {
  const table = openTable(options);
  const host = table.player({ role: "host" });
  host.wire.open();
  table.settle();
  return { table, host };
}

/** A table with a game in play: the host is North, the guest South. */
export function started(options: TableOptions = {}) {
  const { table, host } = hosted(options);
  const guest = table.player({ role: "guest" });
  guest.wire.open();
  table.settle();
  guest.game.join();
  table.settle();
  return { table, host, guest };
}

/** The players of the rated games: keltz, whose rating is settled, and mira, whose is not yet. */
export const KELTZ: Account = {
  id: "a",
  name: "keltz",
  rating: { rating: 1612, provisional: false },
};
export const MIRA: Account = { id: "b", name: "mira", rating: { rating: 1540, provisional: true } };

/** A page at the table signed in as this account, its socket opened and its hello answered. */
export function arrive(table: Table, account: Account, role: Role): Player {
  const player = table.player({ role });
  player.wire.account = account;
  player.wire.open();
  table.settle();
  return player;
}

/**
 * A rated game in play, as the lobby pairs one: keltz and mira each arrive signed in and join by
 * themselves, keltz as North and mira as South.
 */
export function ratedGame(options: TableOptions = {}) {
  const table = openTable({ ...options, rated: [KELTZ.id, MIRA.id] });
  return { table, north: arrive(table, KELTZ, "paired"), south: arrive(table, MIRA, "paired") };
}

/**
 * A tournament game in play: keltz and mira each open the room the Weekly Arena made for them, as
 * the tournament's page sends them to it, and the game begins when both are in.
 */
export function tournamentGame(options: TableOptions = {}) {
  const table = openTable({ ...options, tournament: true });
  return { table, north: arrive(table, KELTZ, "guest"), south: arrive(table, MIRA, "guest") };
}

/**
 * A daily room, with one day a turn unless told otherwise, whose host, keltz, has joined and
 * waits: an invite room, or one open in the arenas if `listed`.
 */
export function dailyHosted(options: TableOptions = {}) {
  const table = openTable({ turnTime: "day", ...options });
  return { table, host: arrive(table, KELTZ, "host") };
}

/**
 * A daily game in play, keltz North and mira South: mira opened the invite link and joined, or,
 * at an arena, was seated by Quick game.
 */
export function dailyStarted(options: TableOptions = {}) {
  const { table, host } = dailyHosted(options);
  const guest = arrive(table, MIRA, options.listed ? "paired" : "guest");
  if (!options.listed) {
    guest.game.join();
    table.settle();
  }
  return { table, host, guest };
}

/** What the archive's write made of a rated game that keltz, North, won from mira. */
export const OUTCOME: RatingOutcome = { kind: "rated", changes: CHANGES };

export function matchOf(player: { game: OnlineGame }): Match {
  const { match } = player.game;
  if (!match) throw new Error("the game has no match yet");
  return match;
}

/** The player surrenders, and the game ends on both pages. */
export function surrender(table: Table, player: Player): void {
  matchOf(player).surrender();
  table.settle();
}

/** Both players ask for a rematch of the game that ended, and the next game begins. */
export function rematch(table: Table, host: Player, guest: Player): void {
  host.game.rematch();
  guest.game.rematch();
  table.settle();
}

/** Where the DUEL's one knight starts: North's on (5, 4), South's across the middle on (5, 6). */
export function home(side: Side): Tile {
  return side === "north" ? { x: 5, y: 4 } : { x: 5, y: 6 };
}

export const MIDDLE: Tile = { x: 5, y: 5 };

/** The player's knight steps from its home tile to the middle one, by the board's two clicks. */
export function stepUp(match: Match, side: Side): void {
  match.activate(home(side));
  match.activate(MIDDLE);
}

/** The knight on `from` attacks the tile `target`, by the board's clicks; knight on knight draws a roll. */
export function strike(match: Match, from: Tile, target: Tile): void {
  match.activate(from);
  match.setMode("attack");
  match.activate(target);
  match.commit();
}
