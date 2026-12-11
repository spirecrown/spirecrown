import { DurableObject } from "cloudflare:workers";
import type { Side } from "@spirecrown/engine";
import { CLOSE, parseClientMessage } from "@spirecrown/protocol";
import type { Refusal, RoomOptions } from "@spirecrown/protocol";
import { countIn, languageFor } from "./counts";
import type { CountRow } from "./counts";
import { HELLO_MS, REPORT_RETRY_MS, SOCKETS_PER_ROOM } from "./limits";
import { lobbyStub } from "./lobby-object";
import { logError, logging } from "./log";
import { pushServices, sendNudge } from "./push";
import { Room } from "./room";
import type { Outgoing, RoomContext, RoomRecord, SeatNudge } from "./room";
import { randomBytes } from "./rooms";
import { accept, admit, alarmBy, answerPings, attachmentOf, isOpen, send, shut } from "./sockets";
import type { Metered } from "./sockets";

const KEY = "room";

/** Whether the lobby last heard that this room's game is in play; absent until it first is. */
const REPORTED = "reported";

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
   * takes; null when it objects.
   */
  language: string | null;
}

/** The seat a socket sits in, found by its token, so that a rematch's swap needs no update. */
function seatOf(room: Room, ws: WebSocket): Side | null {
  return room.seatOf(attachmentOf<Attachment>(ws).token);
}

/** One game room, addressed by its id, with its players' sockets hibernating between messages. */
export class RoomObject extends DurableObject<Env> {
  readonly #context: Omit<RoomContext, "connected" | "language">;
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

  /** `POST /init` creates the room (409 if it exists); a WebSocket upgrade opens a socket to it. */
  override async fetch(request: Request): Promise<Response> {
    if (request.method === "POST") {
      const { id, options, from } = await request.json<{
        id: string;
        options: RoomOptions;
        from?: "lobby";
      }>();
      if (await this.#load(null)) return new Response(null, { status: 409 });
      await this.#save(this.#room(Room.create(id, options, Date.now(), from), null), null);
      return new Response(null, { status: 201 });
    }

    this.#sweep(null);
    const sockets = this.ctx.getWebSockets().filter(isOpen);
    if (sockets.length >= SOCKETS_PER_ROOM) {
      // A seat keeps one socket, so a full room always has a visitor to let go, the oldest first.
      const [visitor] = sockets
        .filter((ws) => attachmentOf<Attachment>(ws).token === null)
        .sort((a, b) => attachmentOf<Attachment>(a).opened - attachmentOf<Attachment>(b).opened);
      if (!visitor) return new Response("This room has too many connections.", { status: 429 });
      shut(visitor, 1008, "Too many connections");
    }
    const now = Date.now();
    const { client } = accept<Attachment>(
      this.ctx,
      { token: null, opened: now, greeted: false, language: languageFor(request.headers) },
      now,
    );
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
    const message = admit(ws, data, Date.now(), parseClientMessage);
    if (!message) return;
    const attachment = attachmentOf<Attachment>(ws);
    this.#sweep(ws);
    if (message.type === "hello") attachment.greeted = true;
    ws.serializeAttachment(attachment);

    const room = await this.#load(ws);
    if (!room) {
      send(ws, { type: "refused", reason: "no-room" });
      return shut(ws, 1000, "No such room");
    }
    const before = JSON.stringify(room.record);
    const reply = room.receive(seatOf(room, ws), message);
    attachment.token = reply.seat ? (room.record.seats[reply.seat]?.token ?? null) : null;
    ws.serializeAttachment(attachment);
    if (reply.seat) this.#replace(room, ws, reply.seat);
    await this.#save(room, before);
    this.#deliver(room, reply.out, ws);
    await this.#nudge(room.record);

    const parting = reply.out.some(
      ({ to, message }) =>
        to === "caller" && message.type === "refused" && PARTING.includes(message.reason),
    );
    if (parting && !reply.seat) shut(ws, 1000, "No seat in this room");
    await this.#report();
  }

  async #close(ws: WebSocket): Promise<void> {
    // Answers the peer's Close: without it, wrangler dev's runtime left the peer waiting until
    // it gave up with 1006.
    shut(ws, 1000, "");
    const room = await this.#load(ws);
    const seat = room && seatOf(room, ws);
    if (!room || !seat) return;
    const before = JSON.stringify(room.record);
    const out = room.disconnect(seat);
    await this.#save(room, before);
    this.#deliver(room, out, null);
    await this.#nudge(room.record);
    await this.#report();
  }

  async #alarm(): Promise<void> {
    const room = await this.#load(null);
    if (!room) return;
    const before = JSON.stringify(room.record);
    const { out, expired } = room.wake();
    if (expired) {
      // The lobby hears first, so that it never counts a game whose room is gone.
      if (!(await this.#report())) return;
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
  }

  /** A room whose seats count as connected while a socket other than the caller's holds them. */
  #room(record: RoomRecord, caller: WebSocket | null): Room {
    const room: Room = new Room(record, {
      ...this.#context,
      // Sockets that opened before languages were kept have none.
      language: caller ? (attachmentOf<Attachment>(caller).language ?? null) : null,
      connected: (side) =>
        this.ctx
          .getWebSockets()
          .some((ws) => ws !== caller && isOpen(ws) && seatOf(room, ws) === side),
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
   * Sets the alarm for the room's next event, or sooner while the lobby is owed a report, so that
   * a save after a failed report doesn't put its retry off until the room's next timer.
   */
  async #wake(room: Room): Promise<void> {
    await this.ctx.storage.setAlarm(room.nextWake());
    const reported = (await this.ctx.storage.get<boolean>(REPORTED)) ?? false;
    if ((room.phase === "playing") !== reported) {
      await alarmBy(this.ctx.storage, Date.now() + REPORT_RETRY_MS);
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
   * is tried again by the alarm, REPORT_RETRY_MS later. Whether the lobby knows.
   */
  async #report(): Promise<boolean> {
    for (;;) {
      const room = await this.#load(null);
      const playing = room?.phase === "playing";
      const reported = (await this.ctx.storage.get<boolean>(REPORTED)) ?? false;
      if (!room || playing === reported) return true;
      try {
        await lobbyStub(this.env).report(room.record.id, playing);
      } catch (error) {
        logError("room", error);
        await alarmBy(this.ctx.storage, Date.now() + REPORT_RETRY_MS);
        return false;
      }
      await this.ctx.storage.put(REPORTED, playing);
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

  async #send({ side, target, ...nudge }: SeatNudge): Promise<void> {
    if ((await sendNudge(this.env, target, nudge)) !== "gone") return;
    const room = await this.#load(null);
    if (!room) return;
    const before = JSON.stringify(room.record);
    room.forget(side, target);
    await this.#save(room, before);
  }

  /** Closes the sockets that have not said hello in time, so that idle sockets cannot fill the room. */
  #sweep(except: WebSocket | null): void {
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      const { greeted, opened } = attachmentOf<Attachment>(ws);
      if (ws !== except && isOpen(ws) && !greeted && now - opened >= HELLO_MS) {
        shut(ws, 1008, "No hello");
      }
    }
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

  /** Sends each message to its sockets: those in a seat, those in either seat, or the sender's. */
  #deliver(room: Room, out: Outgoing[], caller: WebSocket | null): void {
    const sockets = this.ctx
      .getWebSockets()
      .filter(isOpen)
      .map((ws) => ({ ws, seat: seatOf(room, ws) }));
    for (const { to, message } of out) {
      const text = JSON.stringify(message);
      for (const { ws, seat } of sockets) {
        const reached =
          to === "caller" ? ws === caller : seat !== null && (to === "both" || seat === to);
        if (reached) ws.send(text);
      }
    }
  }
}
