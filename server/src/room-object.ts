import { DurableObject } from "cloudflare:workers";
import type { Side } from "@spirecrown/engine";
import { CLOSE, parseClientMessage } from "@spirecrown/protocol";
import type { ClientMessage, PushTarget, Refusal, RoomOptions } from "@spirecrown/protocol";
import { insertGame } from "./archive";
import type { Archived } from "./archive";
import { countIn, languageFor } from "./counts";
import type { CountRow } from "./counts";
import {
  addressOf,
  HEARTBEAT_MS,
  HELLO_MS,
  RETRY_MS,
  SOCKETS_PER_ROOM,
  WATCHERS_PER_ADDRESS,
  WATCHERS_PER_ROOM,
} from "./limits";
import { lobbyStub } from "./lobby-object";
import { logError, logging } from "./log";
import { pushServices, sendNudge } from "./push";
import type { Nudge } from "./push";
import { reaches, Room } from "./room";
import type {
  Account,
  Outgoing,
  Reply,
  Reported,
  RoomContext,
  RoomRecord,
  SeatNudge,
} from "./room";
import { isWatching, randomBytes } from "./rooms";
import {
  accept,
  admit,
  alarmBy,
  answerPings,
  attachmentOf,
  isOpen,
  refuseUpgrade,
  send,
  shut,
} from "./sockets";
import type { Metered } from "./sockets";
import { notify } from "./subscriptions";

const KEY = "room";

/** Whether the lobby last heard that this room's game is in play; absent until it first is. */
const REPORTED = "reported";

/** The header in which the Worker, and only the Worker, names a socket's signed-in player. */
export const ACCOUNT_HEADER = "Spirecrown-Account";

/** Refusals after which a socket with no seat has no business in the room, so it is closed. */
const PARTING: Refusal[] = ["full", "not-seated"];

/** What a socket keeps through hibernation. */
interface Attachment extends Metered {
  /** The seat token it showed or was given; null while it holds no seat. */
  token: string | null;
  opened: number;
  greeted: boolean;
  /**
   * Its browser's language from its upgrade request, for counting the games of the seat it
   * takes; null when it objects, and for a spectator's socket, which takes no seat.
   */
  language: string | null;
  /**
   * A spectator's socket, opened with `?watch`: it holds no seat and says only its hello. It is
   * tagged with the client's address, which the runtime holds only while it is open, so that the
   * room can count the spectators' sockets one address holds.
   */
  watching: boolean;
  /** The signed-in player, whom a join puts on the seat it takes; null for a guest. */
  account: Account | null;
}

/** Whether the reply refused the caller for one of the reasons. */
function refused({ out }: Reply, reasons: Refusal[]): boolean {
  return out.some(
    ({ to, message }) =>
      to === "caller" && message.type === "refused" && reasons.includes(message.reason),
  );
}

/** Refuses a spectator's socket that said more than its one hello, and closes it. */
function refuseWatcher(ws: WebSocket): void {
  send(ws, { type: "refused", reason: "watching" });
  shut(ws, 1008, "Spectators only watch");
}

/** The seat a socket sits in, found by its token, so that a rematch's swap needs no update. */
function seatOf(room: Room, ws: WebSocket): Side | null {
  return room.seatOf(attachmentOf<Attachment>(ws).token);
}

/** One game room, addressed by its id, with its players' sockets hibernating between messages. */
export class RoomObject extends DurableObject<Env> {
  readonly #context: Omit<RoomContext, "connected" | "language" | "watchers">;
  /** The counts of the event being handled, written once the room is stored. */
  readonly #counts: CountRow[] = [];

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#context = {
      now: () => Date.now(),
      random: randomBytes,
      timeScale: Number(env.TIME_SCALE) || 1,
      push: pushServices(env),
      count: (row) => this.#counts.push(row),
    };
    answerPings(ctx);
  }

  /**
   * `POST /init` creates the room (409 if it exists); a WebSocket upgrade opens a socket to it,
   * a watching one with `?watch`. Spectators and players are counted apart, so neither ever
   * displaces the other, and one address holds at most WATCHERS_PER_ADDRESS spectators' sockets.
   */
  override async fetch(request: Request): Promise<Response> {
    if (request.method === "POST") {
      const { id, options, from, rated } = await request.json<{
        id: string;
        options: RoomOptions;
        from?: "lobby";
        rated?: [string, string] | null;
      }>();
      if (await this.#load(null)) return new Response(null, { status: 409 });
      const record = Room.create(id, options, Date.now(), from, rated);
      await this.#save(this.#room(record, null), null);
      return new Response(null, { status: 201 });
    }

    this.#sweep(null);
    const watching = isWatching(request);
    const address = addressOf(request);
    const sockets = this.ctx
      .getWebSockets()
      .filter((ws) => isOpen(ws) && attachmentOf<Attachment>(ws).watching === watching);
    const held = watching ? this.ctx.getWebSockets(address).filter(isOpen) : [];
    if (watching && (sockets.length >= WATCHERS_PER_ROOM || held.length >= WATCHERS_PER_ADDRESS)) {
      return refuseUpgrade(1013, "Too many spectators", { type: "refused", reason: "crowded" });
    }
    if (!watching && sockets.length >= SOCKETS_PER_ROOM) {
      // A seat keeps one socket, so a full room always has a visitor to let go, the oldest first.
      const [visitor] = sockets
        .filter((ws) => attachmentOf<Attachment>(ws).token === null)
        .sort((a, b) => attachmentOf<Attachment>(a).opened - attachmentOf<Attachment>(b).opened);
      if (!visitor) return new Response("This room has too many connections.", { status: 429 });
      shut(visitor, 1008, "Too many connections");
    }
    const now = Date.now();
    const account = request.headers.get(ACCOUNT_HEADER);
    const attachment = {
      token: null,
      opened: now,
      greeted: false,
      language: watching ? null : languageFor(request.headers),
      watching,
      account: account ? (JSON.parse(account) as Account) : null,
    };
    const { client } = accept<Attachment>(this.ctx, attachment, now, watching ? [address] : []);
    return new Response(null, { status: 101, webSocket: client });
  }

  // The runtime's own entry points log what they throw and throw it again, so that the runtime
  // still sees it, and retries an alarm as before.
  override webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    return logging("room", () => this.#message(ws, data));
  }

  override webSocketClose(ws: WebSocket): Promise<void> {
    return logging("room", () => this.#close(ws));
  }

  override alarm(): Promise<void> {
    return logging("room", () => this.#alarm());
  }

  async #message(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    // A spectator may say nothing but its hello, so a message that can't be read is more.
    const unreadable = attachmentOf<Attachment>(ws).watching ? refuseWatcher : undefined;
    const message = admit(ws, data, Date.now(), parseClientMessage, unreadable);
    if (!message) return;
    const attachment = attachmentOf<Attachment>(ws);
    const swept = this.#sweep(ws);
    const first = !attachment.greeted;
    if (message.type === "hello") attachment.greeted = true;
    ws.serializeAttachment(attachment);

    const room = await this.#load(ws);
    if (!room) {
      send(ws, { type: "refused", reason: "no-room" });
      return shut(ws, 1000, "No such room");
    }
    if (swept) this.#unwatched(room.record, ws);
    if (attachment.watching) return this.#watch(room, ws, message, first);
    const before = JSON.stringify(room.record);
    const reply = room.receive(seatOf(room, ws), message, attachment.account);
    attachment.token = reply.seat ? (room.record.seats[reply.seat]?.token ?? null) : null;
    ws.serializeAttachment(attachment);
    if (reply.seat) this.#replace(room, ws, reply.seat);
    await this.#save(room, before);
    this.#deliver(room, reply.out, ws);
    await this.#nudge(room.record);

    if (refused(reply, PARTING) && !reply.seat) shut(ws, 1000, "No seat in this room");
    await this.#report();
    await this.#archive();
  }

  /**
   * Puts the account on the seat this token holds, if it has none, and tells the room. Whether a
   * game not yet over took it: false for a room that is gone, a finished game (which the archive
   * keeps with the account), a token with no seat, or a seat with an account. Storing the room
   * resets its alarm, so the lobby and the archive are tried again at once.
   */
  async claim(token: string, account: Account): Promise<boolean> {
    const room = await this.#load(null);
    if (!room) return false;
    const before = JSON.stringify(room.record);
    const out = room.claim(token, account);
    await this.#save(room, before);
    this.#deliver(room, out, null);
    await this.#report();
    await this.#archive();
    return out.length > 0 && room.phase !== "over";
  }

  /** What a report from this token's seat names, or "gone" for a room that no longer exists. */
  async report(token: string): Promise<Reported | "no-seat" | "guest" | "not-over" | "gone"> {
    const room = await this.#load(null);
    return room ? room.report(token) : "gone";
  }

  async #close(ws: WebSocket): Promise<void> {
    // Answers the peer's Close: without it, wrangler dev's runtime left the peer waiting until
    // it gave up with 1006.
    shut(ws, 1000, "");
    const room = await this.#load(ws);
    if (room && attachmentOf<Attachment>(ws).watching) return this.#unwatched(room.record, ws);
    const seat = room && seatOf(room, ws);
    if (!room || !seat) return;
    const before = JSON.stringify(room.record);
    const out = room.disconnect(seat);
    await this.#save(room, before);
    this.#deliver(room, out, null);
    await this.#nudge(room.record);
    await this.#report();
    await this.#archive();
  }

  async #alarm(): Promise<void> {
    const room = await this.#load(null);
    if (!room) return;
    const before = JSON.stringify(room.record);
    const { out, expired } = room.wake();
    if (expired) {
      // The lobby hears first, so that it never counts a game whose room is gone, and the room
      // stays until the archive holds each of its games.
      const reported = await this.#report();
      const archived = await this.#archive();
      if (!reported || !archived) return;
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      for (const ws of this.ctx.getWebSockets()) shut(ws, 1000, "The room has expired");
      return;
    }
    await this.#store(room, before);
    // The alarm that ran is spent, so the next is set even when nothing changed.
    await this.#wake(room);
    this.#deliver(room, out, null);
    await this.#nudge(room.record);
    await this.#report();
    await this.#archive();
  }

  /**
   * A watching socket's message: its first, a hello, hears the room and the game, and anything
   * else is refused and closes it. The record never changes.
   */
  #watch(room: Room, ws: WebSocket, message: ClientMessage, first: boolean): void {
    const reply = room.watch(message, first);
    // A refusal is the whole reply: no one else hears of it.
    if (refused(reply, ["watching"])) return refuseWatcher(ws);
    this.#deliver(room, reply.out, ws);
  }

  /**
   * Tells everyone but the caller the count of spectators once a watching socket has gone. The
   * room is built with no caller, so that the caller's own socket counts as what it is: a seated
   * caller's seat as connected, and a greeting spectator among the spectators.
   */
  #unwatched(record: RoomRecord, caller: WebSocket): void {
    const room = this.#room(record, null);
    this.#deliver(room, room.unwatch(), caller);
  }

  /**
   * A room whose seats count as connected while a socket other than the caller's holds them, and
   * whose spectators are the other open watching sockets.
   */
  #room(record: RoomRecord, caller: WebSocket | null): Room {
    const others = () => this.ctx.getWebSockets().filter((ws) => ws !== caller && isOpen(ws));
    const room: Room = new Room(record, {
      ...this.#context,
      // Sockets that opened before languages were kept have none.
      language: caller ? (attachmentOf<Attachment>(caller).language ?? null) : null,
      connected: (side) => others().some((ws) => seatOf(room, ws) === side),
      watchers: () => others().filter((ws) => attachmentOf<Attachment>(ws).watching).length,
    });
    return room;
  }

  async #load(caller: WebSocket | null): Promise<Room | null> {
    const record = await this.ctx.storage.get<RoomRecord>(KEY);
    return record ? this.#room(record, caller) : null;
  }

  /** Stores the room and sets its alarm, unless the event left it as it was. */
  async #save(room: Room, before: string | null): Promise<void> {
    if (await this.#store(room, before)) await this.#wake(room);
  }

  /**
   * Sets the alarm for the room's next event, or sooner while the lobby is owed a report or the
   * archive a game, so that a save after a failed report or write doesn't put its retry off until
   * the room's next timer.
   */
  async #wake(room: Room): Promise<void> {
    await this.ctx.storage.setAlarm(room.nextWake());
    const reported = (await this.ctx.storage.get<boolean>(REPORTED)) ?? false;
    const unarchived = (room.record.unarchived?.length ?? 0) > 0;
    if ((room.phase === "playing") !== reported || unarchived) {
      await alarmBy(this.ctx.storage, Date.now() + RETRY_MS);
    }
  }

  /**
   * Stores the room if the event changed it, and says whether it did, then writes the event's
   * counts. A save that throws drops them, so that a retried alarm, which replays the stored room,
   * counts a game's end at most once.
   */
  async #store(room: Room, before: string | null): Promise<boolean> {
    const counts = this.#counts.splice(0);
    const changed = JSON.stringify(room.record) !== before;
    if (changed) await this.ctx.storage.put(KEY, room.record);
    for (const row of counts) countIn(this.env, row);
    return changed;
  }

  /**
   * Tells the lobby whether the game is in play, until what it last heard matches the stored
   * room. It runs after the players have their replies, so a slow lobby delays no one. Each round
   * reads both again, so a change made while a report was on its way is sent too. A failed report
   * is tried again by the alarm, RETRY_MS later. Whether the lobby knows.
   */
  async #report(): Promise<boolean> {
    for (;;) {
      const room = await this.#load(null);
      const playing = room?.phase === "playing";
      const reported = (await this.ctx.storage.get<boolean>(REPORTED)) ?? false;
      if (!room || playing === reported) return true;
      const { id, options, from, rated } = room.record;
      const listing = {
        options: { ...options, rated: rated !== undefined },
        listed: from === "lobby",
      };
      try {
        await lobbyStub(this.env).report(id, playing ? listing : null);
      } catch (error) {
        logError("room", error);
        await alarmBy(this.ctx.storage, Date.now() + RETRY_MS);
        return false;
      }
      await this.ctx.storage.put(REPORTED, playing);
    }
  }

  /**
   * Writes each finished game in the outbox to the archive, and tells the room once it is there,
   * with what its write did to the ratings, the transactional outbox's relay. It runs after the
   * players have their replies, and reads the room again after each write, so a rematch played
   * meanwhile is kept. A failed write is tried again by the alarm, RETRY_MS later. Whether the
   * outbox is empty.
   */
  async #archive(): Promise<boolean> {
    for (;;) {
      const row = (await this.#load(null))?.record.unarchived?.[0];
      if (!row) return true;
      let archived: Archived;
      try {
        archived = await insertGame(this.env.DB, row);
      } catch (error) {
        logError("room", error);
        await alarmBy(this.ctx.storage, Date.now() + RETRY_MS);
        return false;
      }
      const room = await this.#load(null);
      if (!room) return true;
      const before = JSON.stringify(room.record);
      const out = room.archived(row.id, archived.held, archived.ratings);
      await this.#store(room, before);
      this.#deliver(room, out, null);
    }
  }

  /**
   * Sends the notifications the room owes, once it has stored that they were sent, so that none
   * goes twice. Every open socket counts, the caller's too. They are sent after the response, and
   * an address its service says is gone is forgotten.
   */
  async #nudge(record: RoomRecord): Promise<void> {
    const room = this.#room(record, null);
    const before = JSON.stringify(room.record);
    const owed = room.nudges();
    await this.#save(room, before);
    for (const nudge of owed) this.ctx.waitUntil(this.#send(nudge));
  }

  async #send({ side, target, browsers, ...nudge }: SeatNudge): Promise<void> {
    await Promise.all([
      browsers && notify(this.env, browsers.account, browsers.notice, Date.now()),
      target && this.#sendApp(side, target, nudge),
    ]);
  }

  /** Sends a notification to the seat's phone app, and forgets an address its service says is gone. */
  async #sendApp(side: Side, target: PushTarget, nudge: Nudge): Promise<void> {
    if ((await sendNudge(this.env, target, nudge)) !== "gone") return;
    const room = await this.#load(null);
    if (!room) return;
    const before = JSON.stringify(room.record);
    room.forget(side, target);
    await this.#save(room, before);
  }

  /**
   * Closes the sockets that have not said hello in time, so that idle sockets cannot fill the
   * room, and the spectators' with no ping in HEARTBEAT_MS, which a page that lost its network
   * leaves open. Whether it closed a spectator's.
   */
  #sweep(except: WebSocket | null): boolean {
    const now = Date.now();
    let swept = false;
    for (const ws of this.ctx.getWebSockets().filter((each) => each !== except && isOpen(each))) {
      const { greeted, opened, watching } = attachmentOf<Attachment>(ws);
      const heard = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? opened;
      if (!greeted && now - opened >= HELLO_MS) shut(ws, 1008, "No hello");
      else if (watching && now - heard >= HEARTBEAT_MS) shut(ws, 1001, "No heartbeat");
      swept ||= watching && !isOpen(ws);
    }
    return swept;
  }

  /** One socket a seat: a hello or a join that takes a seat back closes the seat's older sockets. */
  #replace(room: Room, caller: WebSocket, seat: Side): void {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws !== caller && seatOf(room, ws) === seat) {
        ws.serializeAttachment({ ...attachmentOf<Attachment>(ws), token: null });
        shut(ws, CLOSE.seatTaken, "This seat was taken back by a newer connection");
      }
    }
  }

  /** Sends each message to the sockets it reaches. */
  #deliver(room: Room, out: Outgoing[], caller: WebSocket | null): void {
    const sockets = this.ctx
      .getWebSockets()
      .filter(isOpen)
      .map((ws) => ({
        ws,
        socket: {
          seat: seatOf(room, ws),
          watching: attachmentOf<Attachment>(ws).watching,
          caller: ws === caller,
        },
      }));
    for (const { to, message } of out) {
      const text = JSON.stringify(message);
      for (const { ws, socket } of sockets) if (reaches(to, socket)) ws.send(text);
    }
  }
}
