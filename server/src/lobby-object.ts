import { DurableObject } from "cloudflare:workers";
import { newSeatToken, parseLobbyMessage } from "@spirecrown/protocol";
import type {
  Counts,
  LiveView,
  LiveTurnTime,
  LobbyServerMessage,
  SeekOptions,
} from "@spirecrown/protocol";
import type { PushNotice } from "@spirecrown/protocol/notices";
import {
  addressOf,
  COUNTS_MS,
  LIVE_GAMES,
  LOBBY_SOCKETS,
  LOBBY_SOCKETS_PER_ADDRESS,
  SWEEP_MS,
} from "./limits";
import { Lobby } from "./lobby";
import type { LobbyAccount, LobbyOutgoing, Pairing, Seek } from "./lobby";
import { logError, logging } from "./log";
import { hashOf } from "./recovery";
import { ACCOUNT_HEADER } from "./room-object";
import { newRoom, randomBytes } from "./rooms";
import { sessionByHash, tokenOf } from "./sessions";
import { accept, admit, alarmBy, answerPings, attachmentOf, isOpen, send, shut } from "./sockets";
import type { Metered } from "./sockets";
import { notify } from "./subscriptions";

/** The rooms whose games are in play, one key each: `playing:<room>`. */
const PLAYING = "playing:";

/** The answer to a seek or sit from a player already paired. */
const PAIRING: LobbyServerMessage = { type: "refused", reason: "pairing" };

/** When the counts last went to everyone, and whether they may have changed since. */
const SENT = "sent";

interface Sent {
  at: number;
  changed: boolean;
}

/** What a room tells the lobby while its game is in play. */
export interface Listing {
  options: SeekOptions;
  /** An arena game, listed for watching; an invite game is counted only. */
  listed: boolean;
}

/**
 * A game in play as the lobby stores it, with when it began; `true` was stored before listings,
 * and a listing stored before ratings has no `rated`.
 */
type Stored =
  | (Omit<Listing, "options"> & {
      options: { turnTime: LiveTurnTime; rated?: boolean };
      began: number;
    })
  | true;

/** A game in play, by its room. */
interface Playing {
  room: string;
  stored: Stored;
}

/** What a socket keeps through hibernation: its seek lives here, and so lives exactly as long. */
interface Attachment extends Metered {
  visitor: string;
  seek: Seek | null;
  /** When it opened or last sent a message; its pings are read from the runtime. */
  heard: number;
  /**
   * The signed-in player, as the Worker named them in ACCOUNT_HEADER and as their session reads
   * at each seek or sit since; null for a guest.
   */
  account: LobbyAccount | null;
  /** The hash of that player's session; null for a guest, or once the session has ended. */
  session: string | null;
  /** The page holding this signed-in socket said it is hidden; it is told when someone sits. */
  away: boolean;
}

/** The lobby as some of its sockets hold it, and the socket of each visitor in it. */
interface View {
  lobby: Lobby;
  sockets: Map<string, WebSocket>;
}

function socketsOf({ sockets }: View, visitors: string[]): WebSocket[] {
  return visitors.flatMap((visitor) => sockets.get(visitor) ?? []);
}

/** What the lobby keeps of a signed-in account: no mute. */
function lobbyAccount({ id, name, rating }: LobbyAccount): LobbyAccount {
  return { id, name, rating };
}

/** The one lobby, as every room and the Worker reach it. */
export function lobbyStub(env: Env) {
  return env.LOBBY.getByName("lobby");
}

/**
 * The lobby for the whole site: the open seats strangers have offered, kept on the sockets that
 * offered them, and the rooms whose games are in play, kept in storage, for the counts.
 */
export class LobbyObject extends DurableObject<Env> {
  /** The games in play, read from storage once and then kept until the next report. */
  #playing: Playing[] | null = null;
  /**
   * SENT, read from storage once and then kept as it is written, so that a new instance, as after
   * an eviction, sends the counts only if they changed before it.
   */
  #sent: Sent | null = null;

  /**
   * The open sockets that hold a seat, read from the attachments once after a wake and then kept
   * as seats open and close, so that an event reads its caller's socket and these, not every one.
   */
  #seated: Set<WebSocket> | null = null;
  /** The sockets of players paired whose room is being made: they can't seek or sit meanwhile. */
  readonly #pairing = new Set<WebSocket>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    answerPings(ctx);
  }

  /**
   * A WebSocket upgrade: the socket hears the whole lobby first, and who it is. It is tagged with
   * its address, which the runtime holds only while it is open, so that the lobby can count an
   * address's sockets.
   */
  override async fetch(request: Request): Promise<Response> {
    if (this.#sockets().length >= LOBBY_SOCKETS) {
      return new Response("The lobby is full right now; try again in a minute.", { status: 503 });
    }
    const address = addressOf(request);
    if (this.ctx.getWebSockets(address).filter(isOpen).length >= LOBBY_SOCKETS_PER_ADDRESS) {
      return new Response("Too many lobby connections from this address; close one first.", {
        status: 429,
      });
    }
    const now = Date.now();
    const header = request.headers.get(ACCOUNT_HEADER);
    const account = header ? lobbyAccount(JSON.parse(header) as LobbyAccount) : null;
    const token = account && tokenOf(request);
    const attachment = {
      visitor: newSeatToken(randomBytes),
      seek: null,
      heard: now,
      account,
      session: token ? await hashOf(token) : null,
      away: false,
    };
    const { client, server } = accept<Attachment>(this.ctx, attachment, now, [address]);
    const { lobby } = this.#around(server);
    const counts = await this.#counts();
    send(server, lobby.welcome(attachment.visitor, counts, this.#live()));
    await this.#mark();
    return new Response(null, { status: 101, webSocket: client });
  }

  // The runtime's own entry points log what they throw and throw it again, as a room's do.
  override webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    return logging("lobby", () => this.#message(ws, data));
  }

  override webSocketClose(ws: WebSocket): Promise<void> {
    return logging("lobby", () => this.#close(ws));
  }

  override alarm(): Promise<void> {
    return logging("lobby", () => this.#alarm());
  }

  async #message(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const now = Date.now();
    const message = admit(ws, data, now, parseLobbyMessage);
    if (!message) return;
    const attachment = { ...attachmentOf<Attachment>(ws), heard: now };
    // Whether the page is hidden is the socket's own, and answered with nothing. Only a signed-in
    // player is ever told, so a guest's is never kept.
    if (message.type === "away") {
      const away = message.away && attachment.account !== null;
      return ws.serializeAttachment({ ...attachment, away });
    }
    // A session that ended, or an account closed or rerated, since the socket opened counts now.
    if (message.type !== "cancel" && attachment.session) {
      attachment.account = await this.#reread(attachment.session, attachment.account);
      if (!attachment.account) attachment.session = null;
    }
    ws.serializeAttachment(attachment);
    if (this.#pairing.has(ws)) return send(ws, PAIRING);

    const view = this.#around(ws);
    const swept = await this.#sweep(view);
    // A caller the sweep paired is already on its way to a room.
    const { out, pairing } = swept.some(({ visitors }) => visitors.includes(attachment.visitor))
      ? { out: [{ to: attachment.visitor, message: PAIRING }], pairing: null }
      : view.lobby.receive(attachment.visitor, message);
    // The seats paired are written back before the awaits below, so no other event can take them.
    this.#keep(view);
    this.#deliver(out, ws, view);
    await this.#pairAll(pairing ? [...swept, pairing] : swept, view);
  }

  async #close(ws: WebSocket): Promise<void> {
    const view = this.#around(ws);
    const out = view.lobby.leave(attachmentOf<Attachment>(ws).visitor);
    // Answers the peer's Close, as a room does.
    shut(ws, 1000, "");
    this.#keep(view);
    this.#deliver(out, null, view);
    await this.#mark();
  }

  /**
   * Sweeps every socket, pairing the rated seats whose wait now allows it, and sends the counts if
   * they may have changed.
   */
  async #alarm(): Promise<void> {
    const view = this.#view(this.#sockets());
    await this.#pairAll(await this.#sweep(view), view);

    if (this.#sockets().length === 0) return;
    const now = Date.now();
    const { at, changed } = await this.#lastSent();
    if (changed && now >= at + COUNTS_MS) {
      await this.#store({ at: now, changed: false });
      const counts = await this.#counts();
      const message: LobbyServerMessage = { type: "counts", counts, live: this.#live() };
      this.#deliver([{ to: "all", message }], null, view);
    }
    // A report may have come while the counts were read.
    const sent = await this.#lastSent();
    await this.ctx.storage.setAlarm(sent.changed ? sent.at + COUNTS_MS : now + SWEEP_MS);
  }

  /**
   * RPC from a room: its game in play now, or null once it isn't. Repeating a report changes
   * nothing but when the game is said to have begun.
   */
  async report(room: string, playing: Listing | null): Promise<void> {
    const key = `${PLAYING}${room}`;
    if (playing) await this.ctx.storage.put(key, { ...playing, began: Date.now() });
    else await this.ctx.storage.delete(key);
    this.#playing = null;
    await this.#mark();
  }

  /** Pairs each at once, so that every paired socket is marked before the first room is made. */
  async #pairAll(pairings: Pairing[], view: View): Promise<void> {
    await Promise.all(pairings.map((pairing) => this.#pair(pairing, view)));
  }

  /**
   * Makes the paired room and sends both players its id, or tells both it failed. Until then
   * their sockets stay open to hear which, but can't seek or sit, so neither is promised twice.
   */
  async #pair(pairing: Pairing, view: View): Promise<void> {
    const players = socketsOf(view, pairing.visitors);
    for (const ws of players) this.#pairing.add(ws);
    const { options, rated } = pairing;
    const made = newRoom(this.env, { turnTime: options.turnTime }, { from: "lobby", rated });
    const room = await made.catch((error: unknown) => {
      logError("lobby", error);
      return null;
    });
    for (const ws of players) this.#pairing.delete(ws);
    if (!room) return this.#deliver(view.lobby.failed(pairing), null, view);
    this.#deliver(view.lobby.paired(pairing, room), null, view);
    const attachments = players.map((ws) => attachmentOf<Attachment>(ws));
    // A paired player leaves for the game, and opens a new socket to seek again.
    for (const ws of players) shut(ws, 1000, "Paired");
    // A signed-in player whose page is hidden hears that someone sat, once both have their reply.
    await Promise.all(
      attachments.map(({ account, away }, index) => {
        const opponent = attachments[1 - index]?.account?.name ?? null;
        const notice: PushNotice = { kind: "sat", room, opponent, rated: rated !== null };
        return account && away ? notify(this.env, account.id, notice, Date.now()) : null;
      }),
    );
  }

  /**
   * Closes the seats in this view that grew old, and its quiet sockets with their seats, telling
   * everyone, and returns the rated seats its waits now pair, already closed as taken. A socket
   * closed changes the counts.
   */
  async #sweep(view: View): Promise<Pairing[]> {
    const { out, quiet, pairings } = view.lobby.sweep();
    this.#keep(view);
    for (const ws of socketsOf(view, quiet)) shut(ws, 1001, "No heartbeat");
    this.#deliver(out, null, view);
    if (quiet.length > 0) await this.#mark();
    return pairings;
  }

  /**
   * The account of this session as it is now: null once the session has ended or expired, or the
   * account is closed or gone. No other event runs meanwhile, so that the lobby still answers each
   * socket's messages in the order they were sent. A read that fails keeps the account `held`,
   * since anything thrown here would reset the lobby and close every socket in it.
   */
  #reread(session: string, held: LobbyAccount | null): Promise<LobbyAccount | null> {
    return this.ctx.blockConcurrencyWhile(async () => {
      try {
        const signed = await sessionByHash(this.env.DB, session, Date.now());
        return signed && !signed.closed ? lobbyAccount(signed.account) : null;
      } catch (error) {
        logError("lobby", error);
        return held;
      }
    });
  }

  #sockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter(isOpen);
  }

  /**
   * The lobby as these sockets hold it. A socket was last heard at its last message or its last
   * ping, whichever is later.
   */
  #view(sockets: WebSocket[]): View {
    const byVisitor = new Map<string, WebSocket>();
    const visitors = sockets.map((ws) => {
      const { visitor, seek, heard, account } = attachmentOf<Attachment>(ws);
      byVisitor.set(visitor, ws);
      const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? heard;
      return { id: visitor, seek, heard: Math.max(heard, pinged), account };
    });
    const lobby = new Lobby(visitors, { now: () => Date.now(), random: randomBytes });
    return { lobby, sockets: byVisitor };
  }

  /** The lobby as an event sees it: the caller's socket, even as it closes, and every seat. */
  #around(caller: WebSocket): View {
    this.#seated ??= new Set(
      this.#sockets().filter((ws) => attachmentOf<Attachment>(ws).seek !== null),
    );
    for (const ws of this.#seated) if (!isOpen(ws)) this.#seated.delete(ws);
    return this.#view([...[...this.#seated].filter((ws) => ws !== caller), caller]);
  }

  /** Writes each open socket's seek back to its attachment where it changed, and to #seated. */
  #keep({ lobby, sockets }: View): void {
    for (const { id, seek } of lobby.visitors) {
      const ws = sockets.get(id);
      if (ws && isOpen(ws)) {
        const attachment = attachmentOf<Attachment>(ws);
        if (seek?.id !== attachment.seek?.id) ws.serializeAttachment({ ...attachment, seek });
        if (seek) this.#seated?.add(ws);
        else this.#seated?.delete(ws);
      }
    }
  }

  /** Sends each message to one visitor's socket, to every socket, or to all but the caller's. */
  #deliver(out: LobbyOutgoing[], caller: WebSocket | null, view: View): void {
    const everyone = out.some(({ to }) => to === "all" || to === "others") ? this.#sockets() : [];
    for (const { to, message } of out) {
      const text = JSON.stringify(message);
      const reached = to === "all" || to === "others" ? everyone : socketsOf(view, [to]);
      for (const ws of reached) {
        if (isOpen(ws) && !(to === "others" && ws === caller)) ws.send(text);
      }
    }
  }

  /** Players are the open sockets plus two for each game in play. It reads the games in play. */
  async #counts(): Promise<Counts> {
    this.#playing ??= [...(await this.ctx.storage.list<Stored>({ prefix: PLAYING }))].map(
      ([key, stored]) => ({ room: key.slice(PLAYING.length), stored }),
    );
    const games = this.#playing.length;
    return { players: this.#sockets().length + 2 * games, games };
  }

  /** The newest arena games in play, newest first, at most LIVE_GAMES, as #counts last read them. */
  #live(): LiveView[] {
    return (this.#playing ?? [])
      .flatMap(({ room, stored }) => (stored !== true && stored.listed ? [{ room, stored }] : []))
      .sort((a, b) => b.stored.began - a.stored.began)
      .slice(0, LIVE_GAMES)
      .map(({ room, stored: { options } }) => ({
        room,
        options: { turnTime: options.turnTime, rated: options.rated ?? false },
      }));
  }

  async #lastSent(): Promise<Sent> {
    this.#sent ??= (await this.ctx.storage.get<Sent>(SENT)) ?? { at: 0, changed: false };
    return this.#sent;
  }

  /** Writes SENT through to storage. */
  async #store(sent: Sent): Promise<void> {
    this.#sent = sent;
    await this.ctx.storage.put(SENT, sent);
  }

  /**
   * The counts may have changed: the alarm comes as soon as they may go out again, unless it is
   * already sooner. With no socket open there is no one to tell.
   */
  async #mark(): Promise<void> {
    const sent = await this.#lastSent();
    if (!sent.changed) await this.#store({ ...sent, changed: true });
    if (this.#sockets().length === 0) return;
    await alarmBy(this.ctx.storage, Math.max(Date.now(), sent.at + COUNTS_MS));
  }
}
