import { newSeekId } from "@spirecrown/protocol";
import type {
  Counts,
  LiveView,
  LobbyClientMessage,
  LobbyRefusal,
  LobbyServerMessage,
  RoomOptions,
  SeekEnd,
  SeekView,
} from "@spirecrown/protocol";
import { HEARTBEAT_MS, LOBBY_SEEKS, SEEK_LIFE_MS } from "./limits";

/** An open seat: what its socket's attachment keeps. */
export interface Seek {
  id: string;
  options: RoomOptions;
  opened: number;
}

/** A socket in the lobby: an opaque id, its seek, and when it was last heard (a message or a ping). */
export interface Visitor {
  id: string;
  seek: Seek | null;
  heard: number;
}

export interface LobbyContext {
  now(): number;
  random(bytes: number): Uint8Array;
}

/** A message for one visitor (by id), every visitor, or every visitor but the caller. */
export interface LobbyOutgoing {
  to: string | "all" | "others";
  message: LobbyServerMessage;
}

/** Two visitors to put in one room with these options: the seat's owner first. */
export interface Pairing {
  visitors: [string, string];
  options: RoomOptions;
}

export interface LobbyReply {
  out: LobbyOutgoing[];
  pairing: Pairing | null;
}

/** An open seat and its owner. */
interface Open {
  owner: Visitor;
  seek: Seek;
}

function view({ id, options }: Seek): SeekView {
  return { id, options };
}

/** A visitor not heard in HEARTBEAT_MS: its socket is to be closed, and its seat with it. */
function isQuiet({ heard }: Visitor, now: number): boolean {
  return now - heard >= HEARTBEAT_MS;
}

/** A seat open SEEK_LIFE_MS: it closes as expired. */
function isOld({ opened }: Seek, now: number): boolean {
  return now - opened >= SEEK_LIFE_MS;
}

/**
 * The lobby's open seats, with no Cloudflare API. A seat belongs to one socket and closes with it,
 * a new one replaces the socket's old one, and a seek with options takes the oldest open seat
 * with the same options before opening its own, so that quick pairing and sitting are one queue.
 * A seat whose owner went quiet or that grew old stays open until sweep() closes it, which the
 * Durable Object calls before every message as well as on its alarm, so that a message never
 * finds such a seat and every socket hears it close.
 */
export class Lobby {
  readonly #visitors: Map<string, Visitor>;
  readonly #context: LobbyContext;

  constructor(visitors: Visitor[], context: LobbyContext) {
    this.#visitors = new Map(visitors.map((visitor) => [visitor.id, visitor]));
    this.#context = context;
  }

  /** Every visitor, with the seek it now holds, so that the Durable Object can store each. */
  get visitors(): Visitor[] {
    return [...this.#visitors.values()];
  }

  /** The first message for a new socket: the open seats, its own, the counts, and the live games. */
  welcome(visitor: string, counts: Counts, live: LiveView[]): LobbyServerMessage {
    const seeks = this.#open().map(({ seek }) => view(seek));
    const yours = this.#visitor(visitor).seek?.id ?? null;
    return { type: "lobby", seeks, yours, counts, live };
  }

  receive(visitor: string, message: LobbyClientMessage): LobbyReply {
    const caller = this.#visitor(visitor);
    switch (message.type) {
      case "seek":
        return this.#seek(caller, message.options);
      case "sit":
        return this.#sit(caller, message.seek);
      case "cancel":
        return { out: this.#close(caller, "cancelled"), pairing: null };
    }
  }

  /** The visitor's socket closed: its seat closes. */
  leave(visitor: string): LobbyOutgoing[] {
    return this.#close(this.#visitor(visitor), "left");
  }

  /**
   * The alarm: seats past their life close as expired, and visitors not heard in HEARTBEAT_MS
   * are quiet, for the Durable Object to close, their seats closing as left.
   */
  sweep(): { out: LobbyOutgoing[]; quiet: string[] } {
    const now = this.#context.now();
    const out: LobbyOutgoing[] = [];
    const quiet: string[] = [];
    for (const visitor of this.#visitors.values()) {
      if (isQuiet(visitor, now)) {
        quiet.push(visitor.id);
        out.push(...this.#close(visitor, "left"));
      } else if (visitor.seek && isOld(visitor.seek, now)) {
        out.push(...this.#close(visitor, "expired"));
      }
    }
    return { out, quiet };
  }

  /** The room for a pairing was made: both visitors are sent it. */
  paired({ visitors, options }: Pairing, room: string): LobbyOutgoing[] {
    return visitors.map((to) => ({ to, message: { type: "paired", room, options } }));
  }

  /** The room for a pairing couldn't be made: both visitors are told. */
  failed({ visitors }: Pairing): LobbyOutgoing[] {
    return visitors.map((to) => ({ to, message: { type: "refused", reason: "unavailable" } }));
  }

  /** Takes the oldest open seat with these options, or else opens the caller's own. */
  #seek(caller: Visitor, options: RoomOptions): LobbyReply {
    const out = this.#close(caller, "cancelled");
    const wanted = JSON.stringify(options);
    const match = this.#open().find(
      ({ owner, seek }) => owner !== caller && JSON.stringify(seek.options) === wanted,
    );
    if (match) return this.#pair(match, caller, out);
    if (this.visitors.filter(({ seek }) => seek !== null).length >= LOBBY_SEEKS) {
      return this.#refuse(caller, out, "busy");
    }
    const seek: Seek = {
      id: newSeekId(this.#context.random),
      options,
      opened: this.#context.now(),
    };
    caller.seek = seek;
    out.push(
      { to: caller.id, message: { type: "seeking", seek: view(seek) } },
      { to: "others", message: { type: "opened", seek: view(seek) } },
    );
    return { out, pairing: null };
  }

  /** Takes this seat, if it is open and someone else's. */
  #sit(caller: Visitor, id: string): LobbyReply {
    if (caller.seek?.id === id) return this.#refuse(caller, [], "own");
    const match = this.#open().find(({ seek }) => seek.id === id);
    if (!match) return this.#refuse(caller, [], "gone");
    return this.#pair(match, caller, this.#close(caller, "cancelled"));
  }

  /** Closes the seat taken and pairs its owner with the caller, in one step. */
  #pair({ owner, seek }: Open, caller: Visitor, out: LobbyOutgoing[]): LobbyReply {
    out.push(...this.#close(owner, "taken"));
    return { out, pairing: { visitors: [owner.id, caller.id], options: seek.options } };
  }

  /** Closes the visitor's seat, if it has one, and tells everyone. */
  #close(visitor: Visitor, why: SeekEnd): LobbyOutgoing[] {
    const { seek } = visitor;
    if (!seek) return [];
    visitor.seek = null;
    return [{ to: "all", message: { type: "closed", seek: seek.id, why } }];
  }

  /** The open seats, oldest first. */
  #open(): Open[] {
    const open: Open[] = [];
    for (const owner of this.#visitors.values()) {
      if (owner.seek) open.push({ owner, seek: owner.seek });
    }
    return open.sort((a, b) => a.seek.opened - b.seek.opened);
  }

  #visitor(id: string): Visitor {
    const visitor = this.#visitors.get(id);
    if (!visitor) throw new Error(`No visitor ${id} in the lobby.`);
    return visitor;
  }

  #refuse(caller: Visitor, out: LobbyOutgoing[], reason: LobbyRefusal): LobbyReply {
    return {
      out: [...out, { to: caller.id, message: { type: "refused", reason } }],
      pairing: null,
    };
  }
}
