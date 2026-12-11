// Stand-ins for the tests of online play: a connection the test opens and drops by hand, and a
// table, which is the server's own Room (server/src/room.ts) behind such
// connections, wired as its Durable Object wires it (server/src/room-object.ts). The games
// under test are real; only the socket between them and the room is missing.
import type { Placement, Side, Tile } from "@spirecrown/engine";
import type {
  ClientMessage,
  PushSender,
  RoomOptions,
  ServerMessage,
  TurnTime,
} from "@spirecrown/protocol";
import { DUEL } from "../../protocol/tests/helpers";
import { Room } from "../../server/src/room";
import type { Game, Outgoing } from "../../server/src/room";
import { counting } from "../../server/tests/helpers";
import type { Connection, ConnectionOptions, Status } from "../src/connection";
import type { Match } from "../src/match";
import { OnlineGame } from "../src/online";
import { fakeStorage, ROOM, START } from "./helpers";

/** A message as it is after the socket: text, and read back. */
function overTheWire<T>(message: T): T {
  return JSON.parse(JSON.stringify(message)) as T;
}

/** What a wire's messages reach: the room, or nothing. */
interface Server {
  hear(wire: Wire, message: ClientMessage): void;
  lost(wire: Wire): void;
}

/**
 * One game's connection, as the test sees it. The game was given the other end by `connect`: a
 * Connection whose `send` is false while the wire is not open, and whose `close` ends it.
 */
export class Wire {
  /** Everything the game's side sent, hello included, first to last. */
  readonly sent: ClientMessage[] = [];
  /** The game closed the connection for good. */
  closed = false;
  isOpen = false;
  /** The seat token the room knows this socket by. */
  token: string | null = null;

  constructor(
    readonly options: ConnectionOptions,
    private readonly server: Server,
  ) {}

  /** The socket opens, as the first time or after a drop: hello goes first, as Connection sends it. */
  open(): void {
    this.isOpen = true;
    this.options.onStatus("open", 0);
    this.say(this.options.hello());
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

  /** The server says this to the game. */
  deliver(message: ServerMessage): void {
    this.options.onMessage(overTheWire(message));
  }

  say(message: ClientMessage): boolean {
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

/** A `connect` for one game, and the wire it made once the game has called it. */
export interface Link {
  connect: (options: ConnectionOptions) => Connection;
  readonly wire: Wire;
}

function linkTo(server: Server, made: (wire: Wire) => void = () => undefined): Link {
  let wire: Wire | undefined;
  return {
    connect(options) {
      wire = new Wire(options, server);
      made(wire);
      const { say, close } = wire;
      return { send: say.bind(wire), close: close.bind(wire) } as unknown as Connection;
    },
    get wire() {
      if (!wire) throw new Error("the game has not connected");
      return wire;
    },
  };
}

/** A link with no server behind it: the test delivers every message by hand. */
export function loneLink(): Link {
  return linkTo({ hear: () => undefined, lost: () => undefined });
}

export interface PlayerOptions {
  host: boolean;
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
    host: options.host,
    storage,
    connect: link.connect,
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
}

/**
 * A room with nobody in it yet. Messages from the games wait until `settle`, since a socket
 * never answers inside `send`; the room's answers then reach the games at once.
 */
export function openTable({
  turnTime = "standard",
  first = "north",
  push = [],
}: TableOptions = {}) {
  const clock = { now: START };
  const wires: Wire[] = [];
  const inbox: { wire: Wire; message: ClientMessage }[] = [];
  let caller: Wire | null = null;
  const bytes = counting();
  const options: RoomOptions = { turnTime };

  const room: Room = new Room(Room.create(ROOM, options, START), {
    now: () => clock.now,
    // The one-byte draw is who moves first; the rest are tokens and seeds, never the same twice.
    random: (count) => (count === 1 ? Uint8Array.of(first === "north" ? 0 : 255) : bytes(count)),
    connected: (side) =>
      wires.some((wire) => wire !== caller && wire.isOpen && room.seatOf(wire.token) === side),
    timeScale: 1,
    push,
  });

  function route(out: Outgoing[], from: Wire | null): void {
    const seated = wires
      .filter((wire) => wire.isOpen)
      .map((wire) => ({ wire, seat: room.seatOf(wire.token) }));
    for (const { to, message } of out) {
      for (const { wire, seat } of seated) {
        const reached =
          to === "caller" ? wire === from : seat !== null && (to === "both" || seat === to);
        if (reached) wire.deliver(message);
      }
    }
  }

  function answer(wire: Wire, message: ClientMessage): void {
    caller = wire;
    const reply = room.receive(room.seatOf(wire.token), message);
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
    /** The room answers everything sent so far, and whatever those answers bring. */
    settle(): void {
      for (let next = inbox.shift(); next; next = inbox.shift()) answer(next.wire, next.message);
    },
    /** The room's alarm rings. */
    wake(): void {
      route(room.wake().out, null);
    },
  };
  return table;
}

export type Table = ReturnType<typeof openTable>;

/** A table whose host has joined and waits: North's seat is taken, South's is free. */
export function hosted(options: TableOptions = {}) {
  const table = openTable(options);
  const host = table.player({ host: true });
  host.wire.open();
  table.settle();
  return { table, host };
}

/** A table with a game in play: the host is North, the guest South. */
export function started(options: TableOptions = {}) {
  const { table, host } = hosted(options);
  const guest = table.player({ host: false });
  guest.wire.open();
  table.settle();
  guest.game.join();
  table.settle();
  return { table, host, guest };
}

export function matchOf(player: { game: OnlineGame }): Match {
  const { match } = player.game;
  if (!match) throw new Error("the game has no match yet");
  return match;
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
