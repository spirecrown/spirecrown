import type { Placement, Side } from "@spirecrown/engine";
import { newSeatToken } from "@spirecrown/protocol";
import type { PlayerCommand, PushSender, RoomOptions, ServerMessage } from "@spirecrown/protocol";
import { candidate, TEAM } from "../../protocol/tests/helpers";
import type { CountRow } from "../src/counts";
import { Lobby } from "../src/lobby";
import type { LobbyOutgoing, Visitor } from "../src/lobby";
import { Room } from "../src/room";
import type { Account, Game, Made, Outgoing, Reply, RoomContext } from "../src/room";
import { Tournament } from "../src/tournament";
import type { Entrant, TournamentRecord } from "../src/tournament";

export const ID = "k7m2q9xr4t";
export const START = 1_700_000_000_000;
export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
/** A tournament's id, as newTournamentId draws one. */
export const TOURNAMENT = "k7m2q9xr";

/** A second legal team, so that a test can tell the two sides' teams apart. */
export const OTHER_TEAM: Placement[] = [
  { type: "cleric", x: 5, y: 0 },
  { type: "knight", x: 4, y: 2 },
  { type: "knight", x: 5, y: 2 },
  { type: "scout", x: 9, y: 2 },
];

/** Bytes that differ on every call, so that tokens and seeds never repeat. */
export function counting(): (bytes: number) => Uint8Array {
  let calls = 0;
  return (bytes) => {
    calls += 1;
    return Uint8Array.from({ length: bytes }, (_v, index) => (calls * 37 + index * 11) % 256);
  };
}

export function constant(byte: number): (bytes: number) => Uint8Array {
  return (bytes) => new Uint8Array(bytes).fill(byte);
}

export interface Player {
  side: Side;
  token: string;
}

export interface Table {
  room: Room;
  context: RoomContext;
  clock: { now: number };
  /** The counts the room wrote, first to last. */
  counts: CountRow[];
  /** The seats with a socket open, other than the caller's; the Durable Object reads its sockets. */
  online: Set<Side>;
  /** The watching sockets open, other than the caller's. */
  watching: { count: number };
  /** The replies to the joins, first to last. */
  joins: Reply[];
  players: Record<Side, Player>;
}

interface TableOptions {
  options?: RoomOptions;
  random?: (bytes: number) => Uint8Array;
  teams?: [Placement[], Placement[]];
  /** The services the server can notify through: none by default, as in development. */
  push?: PushSender[];
  /**
   * How the room was made, as Room.create takes it: by the lobby, for the two accounts it paired
   * for a rated game, or open in the arenas.
   */
  made?: Made;
  /** Spectators see the game a full round behind, as the lobby marks a rated game. */
  delayed?: true;
  /** The signed-in players who join, North first; guests when absent. */
  accounts?: [Account, Account];
}

/**
 * A room with an injected clock, random source, set of connected seats, and count of spectators,
 * and nobody in it.
 */
export function openRoom({ options, random, push = [], made, delayed }: TableOptions = {}) {
  const clock = { now: START };
  const online = new Set<Side>();
  const counts: CountRow[] = [];
  const watching = { count: 0 };
  const context: RoomContext = {
    now: () => clock.now,
    random: random ?? counting(),
    connected: (side) => online.has(side),
    watchers: () => watching.count,
    timeScale: 1,
    push,
    language: "en-US",
    count: (row) => counts.push(row),
  };
  const record = Room.create(ID, options ?? { turnTime: "standard" }, START, made);
  const room = new Room(delayed ? { ...record, delayed } : record, context);
  return { room, context, clock, online, counts, watching };
}

export function ofType<T extends ServerMessage["type"]>(
  messages: ServerMessage[],
  type: T,
): Extract<ServerMessage, { type: T }>[] {
  return messages.filter(
    (message): message is Extract<ServerMessage, { type: T }> => message.type === type,
  );
}

/** The one message of this type, or an error. */
export function one<T extends ServerMessage["type"]>(
  messages: ServerMessage[],
  type: T,
): Extract<ServerMessage, { type: T }> {
  const found = ofType(messages, type);
  const [first] = found;
  if (!first || found.length > 1) throw new Error(`expected exactly one ${type} message`);
  return first;
}

/** What this seat receives from these messages, the caller's own included when it is the caller. */
export function heardBy(out: Outgoing[], side: Side, caller: Side | null = null): ServerMessage[] {
  return out
    .filter(
      (each) => each.to === "both" || each.to === side || (each.to === "caller" && caller === side),
    )
    .map((each) => each.message);
}

export function heard(reply: Reply, side: Side): ServerMessage[] {
  return heardBy(reply.out, side, reply.seat);
}

/** What the spectators receive. */
export function heardByWatchers(out: Outgoing[]): ServerMessage[] {
  return out.filter((each) => each.to === "watchers").map((each) => each.message);
}

/** What only the caller receives. */
export function toCaller(reply: Reply): ServerMessage[] {
  return reply.out.filter((each) => each.to === "caller").map((each) => each.message);
}

export function refusal(reply: Reply) {
  return ofType(toCaller(reply), "refused")[0];
}

/** A dataset that keeps every data point written to it. */
export function recorder() {
  const points: unknown[] = [];
  return { points, writeDataPoint: (point: unknown) => void points.push(point) };
}

/** A token as a player draws it, different every time. */
export function drawToken(): string {
  return newSeatToken((bytes) => crypto.getRandomValues(new Uint8Array(bytes)));
}

export function join(
  room: Room,
  team: Placement[] = TEAM,
  account: Account | null = null,
): { reply: Reply; player: Player } {
  const token = drawToken();
  const reply = room.receive(null, { type: "join", team, token }, account);
  if (!reply.seat) throw new Error("the join was refused");
  return { reply, player: { side: reply.seat, token } };
}

/** A room with both seats taken and the game begun. */
export function start({
  options,
  random,
  teams = [TEAM, TEAM],
  push,
  made,
  delayed,
  accounts,
}: TableOptions = {}): Table {
  const { room, context, clock, online, counts, watching } = openRoom({
    ...(options && { options }),
    ...(random && { random }),
    ...(push && { push }),
    ...(made && { made }),
    ...(delayed && { delayed }),
  });
  const north = join(room, teams[0], accounts?.[0]);
  online.add("north");
  const south = join(room, teams[1], accounts?.[1]);
  online.add("south");
  return {
    room,
    context,
    clock,
    counts,
    online,
    watching,
    joins: [north.reply, south.reply],
    players: { north: north.player, south: south.player },
  };
}

export function gameOf(room: Room): Game {
  const { game } = room.record;
  if (!game) throw new Error("the game has not begun");
  return game;
}

/** Sends a command, by default from a player who has seen the whole record. */
export function command(room: Room, side: Side, sent: PlayerCommand, at?: number): Reply {
  return room.receive(side, {
    type: "command",
    command: sent,
    at: at ?? gameOf(room).record.length,
  });
}

/** Plays seeded random commands through the room until the game ends or the steps run out. */
export function drive(room: Room, steps: number, random: () => number): Reply[] {
  const replies: Reply[] = [];
  for (let step = 0; step < steps && !gameOf(room).state.result; step++) {
    const { state } = gameOf(room);
    replies.push(command(room, state.toMove, candidate(state, random)));
  }
  return replies;
}

/**
 * A lobby with a clock at START, a counting random source, and these visitors, each a guest heard
 * at START with no seat, or as given.
 */
export function lobbyOf(...visitors: (string | Visitor)[]) {
  const clock = { now: START };
  const lobby = new Lobby(
    visitors.map((each) =>
      typeof each === "string" ? { id: each, seek: null, heard: START, account: null } : each,
    ),
    { now: () => clock.now, random: counting() },
  );
  return { lobby, clock };
}

/** What this visitor receives from these messages, sent by `caller`. */
export function heardIn(out: LobbyOutgoing[], visitor: string, caller: string | null = null) {
  return out
    .filter(({ to }) => to === visitor || to === "all" || (to === "others" && visitor !== caller))
    .map(({ message }) => message);
}

/**
 * A player of tournamentOf: a name, a rating if not 1500, whether a device of theirs holds the
 * tournament's socket (it does unless `waiting` is false), and whatever else of the entrant differs
 * from a player who joined at START and has played nobody.
 */
export type TournamentPlayer = Partial<Omit<Entrant, "name" | "rating" | "account">> & {
  name: string;
  rating?: number;
  waiting?: boolean;
};

/**
 * A tournament with a clock at START, a counting random source, and these players: a Weekly Arena
 * of an hour that started at START, casual and with no condition, or as `record` says. Each
 * player's account id is their name in capitals, and `waiting` holds the accounts with a socket.
 */
export function tournamentOf({
  players = [],
  record,
}: { players?: TournamentPlayer[]; record?: Partial<TournamentRecord> } = {}) {
  const clock = { now: START };
  const waiting = new Set<string>();
  const entrants = players.map(
    ({ name, rating = 1500, waiting: waits = true, ...over }): Entrant => {
      const account = name.toUpperCase();
      if (waits) waiting.add(account);
      return {
        account,
        name,
        rating: { rating, provisional: false },
        team: TEAM,
        joinedAt: START,
        sheet: [],
        opponents: [],
        last: null,
        paused: false,
        absent: false,
        pauses: 0,
        pausedAt: null,
        waitingSince: waits ? START : null,
        playing: null,
        joins: [],
        ...over,
      };
    },
  );
  const tournament = new Tournament(
    {
      id: TOURNAMENT,
      kind: "weekly",
      createdBy: null,
      startsAt: START,
      minutes: 60,
      turnTime: "standard",
      rated: false,
      listed: true,
      ratedGames: null,
      status: "started",
      paired: false,
      ...record,
    },
    entrants,
    [],
    {
      now: () => clock.now,
      random: counting(),
      waiting: (account: string) => waiting.has(account),
      timeScale: 1,
    },
  );
  return { tournament, clock, waiting };
}
