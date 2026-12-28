import { DurableObject } from "cloudflare:workers";
import type { Side } from "@spirecrown/engine";
import { CLOSE, isDaily, parseClientMessage } from "@spirecrown/protocol";
import type { ClientMessage, PushTarget, Refusal, RoomOptions } from "@spirecrown/protocol";
import { insertGame } from "./archive";
import type { Archived } from "./archive";
import { countIn, languageFor } from "./counts";
import type { CountRow } from "./counts";
import { release, reserve, writeIndex } from "./daily";
import type { Reserved } from "./daily";
import {
  addressOf,
  HEARTBEAT_MS,
  HELLO_MS,
  SOCKETS_PER_ROOM,
  WATCHERS_PER_ADDRESS,
  WATCHERS_PER_ROOM,
} from "./limits";
import { lobbyStub } from "./lobby-object";
import type { Listing } from "./lobby-object";
import { logError, logging } from "./log";
import { owed, relay, retryLater } from "./outbox";
import { pushServices, sendNudge } from "./push";
import type { Nudge } from "./push";
import { reaches, Room } from "./room";
import type {
  Account,
  Made,
  Outgoing,
  Reply,
  Reported,
  RoomContext,
  RoomRecord,
  SeatNudge,
} from "./room";
import { isWatching, randomBytes, tournamentStub } from "./rooms";
import {
  accept,
  admit,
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

/** What the lobby last heard of this room's game in play; absent until it first heard. */
const REPORTED = "reported";

/** The rows D1's index last got from this daily room; absent until it first got any. */
const INDEXED = "indexed";

/** What this tournament room last told its tournament; absent until it first told any. */
const TOLD = "told";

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

/**
 * What the lobby should know of the room: its arena game in play, or null. A daily room reports
 * nothing, since its game isn't the lobby's.
 */
function listingOf(room: Room): Listing | null {
  const { options, from, rated } = room.record;
  const { turnTime } = options;
  if (isDaily(turnTime) || room.phase !== "playing") return null;
  return { options: { turnTime, rated: rated !== undefined }, listed: from === "lobby" };
}

/** Tells a socket that its room is gone, and closes it. */
function gone(ws: WebSocket): void {
  send(ws, { type: "refused", reason: "no-room" });
  shut(ws, 1000, "No such room");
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
      const { id, options, made } = await request.json<{
        id: string;
        options: RoomOptions;
        made?: Made;
      }>();
      if (await this.#load(null)) return new Response(null, { status: 409 });
      const record = Room.create(id, options, Date.now(), made);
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
    if (!room) return gone(ws);
    if (swept) this.#unwatched(room.record, ws);
    if (attachment.watching) return this.#watch(room, ws, message, first);
    const { account } = attachment;
    let reserved: Reserved | null;
    try {
      reserved = await this.#reserve(room, message, account);
    } catch (error) {
      // The page connects again and sends its join again.
      logError("room", error);
      return shut(ws, 1011, "The seat could not be taken");
    }
    if (reserved === "over") return send(ws, { type: "refused", reason: "daily-limit" });
    // Other messages may have reached the room while D1 answered, so it is read again.
    const current = reserved ? await this.#load(ws) : room;
    const seat = current && (await this.#event(current, ws, message, attachment));
    // A join that took no seat gives back the slot it, or Quick game, took; one a failure leaves,
    // the daily sweep deletes.
    if (message.type === "join" && room.daily && account && !seat) {
      await release(this.env.DB, account.id, room.record.id).catch((error: unknown) =>
        logError("room", error),
      );
    }
    if (!current) gone(ws);
  }

  /**
   * A join to a daily room's open seat first takes the account's slot in D1's index, within
   * DAILY_GAMES: `over` at the limit. Null for any other message.
   */
  async #reserve(
    room: Room,
    message: ClientMessage,
    account: Account | null,
  ): Promise<Reserved | null> {
    const { id, options, game } = room.record;
    const { turnTime } = options;
    if (message.type !== "join" || !account || !isDaily(turnTime) || game) return null;
    return reserve(this.env.DB, account.id, id, turnTime, Date.now());
  }

  /**
   * Answers a player's message: the room's reply to each socket it reaches, the notifications it
   * owes, and then the lobby, the archive, and the index; a room called off is deleted at once.
   * The caller's seat after it.
   */
  async #event(
    room: Room,
    ws: WebSocket,
    message: ClientMessage,
    attachment: Attachment,
  ): Promise<Side | null> {
    const before = JSON.stringify(room.record);
    const reply = room.receive(seatOf(room, ws), message, attachment.account);
    attachment.token = reply.seat ? (room.record.seats[reply.seat]?.token ?? null) : null;
    ws.serializeAttachment(attachment);
    if (reply.seat) this.#replace(room, ws, reply.seat);
    await this.#save(room, before);
    this.#deliver(room, reply.out, ws);
    await this.#nudge(room.record, reply.seat);

    if (refused(reply, PARTING) && !reply.seat) shut(ws, 1000, "No seat in this room");
    if (room.record.cancelled) await this.#expire();
    else await this.#relayAll();
    return reply.seat;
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
    await this.#relayAll();
    return out.length > 0 && room.phase !== "over";
  }

  /**
   * What a report from this token's seat, or in a daily room the account's, names, or "gone" for a
   * room that no longer exists.
   */
  async report(
    token: string | null,
    account: Account,
  ): Promise<Reported | "no-seat" | "guest" | "not-over" | "gone"> {
    const room = await this.#load(null);
    return room ? room.report(token, account) : "gone";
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
    await this.#relayAll();
  }

  async #alarm(): Promise<void> {
    const room = await this.#load(null);
    if (!room) return;
    const before = JSON.stringify(room.record);
    const { out, expired } = room.wake();
    if (expired) return this.#expire();
    await this.#store(room, before);
    // The alarm that ran is spent, so the next is set even when nothing changed.
    await this.#wake(room);
    this.#deliver(room, out, null);
    await this.#nudge(room.record);
    await this.#relayAll();
  }

  /**
   * Deletes a room that expired or was called off. The lobby hears first, so that it never counts
   * a game whose room is gone, and the room stays until the archive holds each of its games and
   * the index has none of its rows; a failure is tried again by the alarm.
   */
  async #expire(): Promise<void> {
    if (!(await this.#relayAll(true))) return;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    for (const ws of this.ctx.getWebSockets()) shut(ws, 1000, "The room has expired");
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
   * Sets the alarm for the room's next event, or sooner while the lobby is owed a report, the
   * archive a game, D1's index a write, or the tournament an outcome, so that a save after a failed
   * one doesn't put its retry off until the room's next timer.
   */
  async #wake(room: Room): Promise<void> {
    const { storage } = this.ctx;
    await storage.setAlarm(room.nextWake());
    const due =
      (room.record.unarchived?.length ?? 0) > 0 ||
      (await owed(storage, REPORTED, listingOf(room))) ||
      (await owed(storage, INDEXED, room.index)) ||
      (await owed(storage, TOLD, room.outcome(false)));
    if (due) await retryLater(storage);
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
   * Brings the lobby, the archive, D1's index, and the room's tournament up to date with the stored
   * room, after the players have their replies, so a slow write delays no one; `deleting` once the
   * room is about to go. Whether all four are.
   */
  async #relayAll(deleting = false): Promise<boolean> {
    const reported = await this.#report();
    const archived = await this.#archive();
    const indexed = await this.#indexDaily(deleting);
    const told = await this.#tell(deleting);
    return reported && archived && indexed && told;
  }

  /** Tells the lobby the arena game in play, or that none is, until it has what listingOf gives. */
  #report(): Promise<boolean> {
    return this.#relay(REPORTED, listingOf, (room, listing) =>
      lobbyStub(this.env).report(room.record.id, listing),
    );
  }

  /** Writes a daily room's rows to D1's index as the room has them; none once it is `deleting`. */
  #indexDaily(deleting: boolean): Promise<boolean> {
    return this.#relay(
      INDEXED,
      (room) => (deleting ? null : room.index),
      (room, rows) => writeIndex(this.env.DB, room.record.id, rows),
    );
  }

  /**
   * Tells a tournament room's tournament how its game went, once the archive holds it, or which
   * players arrived when the room goes with no game. A room no tournament made tells nothing.
   */
  #tell(deleting: boolean): Promise<boolean> {
    return this.#relay(
      TOLD,
      (room) => room.outcome(deleting),
      async (room, outcome) => {
        const { id, tournament } = room.record;
        if (tournament && outcome)
          await tournamentStub(this.env, tournament.id).played(id, outcome);
      },
    );
  }

  /**
   * The transactional outbox's relay (outbox.ts) from the stored room to a store outside it. A
   * failed write is tried again by the alarm, RETRY_MS later.
   */
  #relay<T>(
    key: string,
    current: (room: Room) => T | null,
    write: (room: Room, value: T | null) => Promise<void>,
  ): Promise<boolean> {
    const read = async () => {
      const room = await this.#load(null);
      return room && { state: room, value: current(room) };
    };
    return relay("room", this.ctx.storage, key, read, write);
  }

  /**
   * Writes each finished game in the outbox to the archive, and tells the room once it is there,
   * with what its write did to the ratings, the transactional outbox's relay. It keeps a loop of
   * its own, since it drains a list. It runs after the players have their replies, and reads the
   * room again after each write, so a rematch played meanwhile is kept. A failed write is tried
   * again by the alarm, RETRY_MS later. Whether the outbox is empty.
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
        await retryLater(this.ctx.storage);
        return false;
      }
      const room = await this.#load(null);
      if (!room) return true;
      const before = JSON.stringify(room.record);
      const out = room.archived(row.id, archived.held, archived.ratings);
      // A daily game's end is told once the archive page it links to exists.
      const told = archived.held ? room.overNotices(row.id) : [];
      await this.#store(room, before);
      this.#deliver(room, out, null);
      const now = Date.now();
      await Promise.all(told.map(({ account, notice }) => notify(this.env, account, notice, now)));
    }
  }

  /**
   * Sends the notifications the room owes, once it has stored that they were sent, so that none
   * goes twice. Every open socket counts, the caller's too, whose seat is `here`. They are sent
   * after the response, and an address its service says is gone is forgotten.
   */
  async #nudge(record: RoomRecord, here: Side | null = null): Promise<void> {
    const room = this.#room(record, null);
    const before = JSON.stringify(room.record);
    const owed = room.nudges(here);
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
