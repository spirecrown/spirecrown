import { newSeekId } from "@spirecrown/protocol";
import type {
  Counts,
  LiveView,
  LobbyClientMessage,
  LobbyRefusal,
  LobbyServerMessage,
  RatedPlayer,
  RatingView,
  SeekEnd,
  SeekOptions,
  SeekView,
} from "@spirecrown/protocol";
import {
  BOTH_PROVISIONAL,
  HEARTBEAT_MS,
  LOBBY_SEEKS,
  SEEK_LIFE_MS,
  WAIT_BONUS,
  WAIT_BONUS_MAX,
  WAIT_STEP_MS,
} from "./limits";

/** An open seat: what its socket's attachment keeps. */
export interface Seek {
  id: string;
  options: SeekOptions;
  opened: number;
}

/** The signed-in player of a lobby socket, as the Worker named it when the socket opened. */
export interface LobbyAccount {
  id: string;
  name: string;
  rating: RatingView;
}

/**
 * A socket in the lobby: an opaque id, its seek, when it was last heard (a message or a ping), and
 * its signed-in player, null for a guest.
 */
export interface Visitor {
  id: string;
  seek: Seek | null;
  heard: number;
  account: LobbyAccount | null;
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

/**
 * Two visitors to put in one room with these options: the seat's owner first, and for a rated
 * game their two accounts in the same order.
 */
export interface Pairing {
  visitors: [string, string];
  options: SeekOptions;
  rated: [string, string] | null;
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

/** A visitor as others see them: their name and rating. */
function playerOf({ name, rating }: LobbyAccount): RatedPlayer {
  return { name, rating };
}

/** A seat as everyone sees it: its player only for a rated seat. */
function view({ id, options }: Seek, owner: Visitor): SeekView {
  const player = options.rated && owner.account ? playerOf(owner.account) : null;
  return { id, options, player };
}

function sameGame(a: SeekOptions, b: SeekOptions): boolean {
  return a.turnTime === b.turnTime && a.rated === b.rated;
}

/** The rating of a rated seat's owner or a rated seeker, who always has an account. */
function ratingOf({ account }: Visitor): RatingView {
  if (!account) throw new Error("A rated player has no account.");
  return account.rating;
}

/** WAIT_BONUS for each WAIT_STEP_MS the seat has waited, up to WAIT_BONUS_MAX; none for no seat. */
function waitBonus(seek: Seek | null, now: number): number {
  if (!seek) return 0;
  return Math.min(WAIT_BONUS_MAX, WAIT_BONUS * Math.floor((now - seek.opened) / WAIT_STEP_MS));
}

/**
 * Lichess's pool score for two rated players: the gap, less the smaller wait bonus of the two,
 * less BOTH_PROVISIONAL when both ratings are provisional. Lower is a better pair.
 */
export function pairScore(a: Visitor, b: Visitor, now: number): number {
  const [one, other] = [ratingOf(a), ratingOf(b)];
  const bonus = Math.min(waitBonus(a.seek, now), waitBonus(b.seek, now));
  const unsure = one.provisional && other.provisional ? BOTH_PROVISIONAL : 0;
  return Math.abs(one.rating - other.rating) - bonus - unsure;
}

/** Lichess's `ratingToMaxScore`: the score allowed at this rating. */
function maxScore(rating: number): number {
  if (rating < 1000) return 130;
  if (rating < 1500) return 100;
  return rating / 15;
}

/** Whether two rated players with this score may pair, by the lower of their ratings. */
export function allowed(score: number, a: Visitor, b: Visitor): boolean {
  return score <= maxScore(Math.min(ratingOf(a).rating, ratingOf(b).rating));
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
 * A rated seek takes the allowed seat nearest its rating instead, and a rated seat that waits is
 * paired by the sweep once its wait allows it. A seat whose owner went quiet or that grew old stays
 * open until sweep() closes it, which the Durable Object calls before every message as well as on
 * its alarm, so that a message never finds such a seat and every socket hears it close.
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

  /**
   * The first message for a new socket: the open seats, its own, the counts, the live games, and
   * who the socket is.
   */
  welcome(visitor: string, counts: Counts, live: LiveView[]): LobbyServerMessage {
    const seeks = this.#open().map(({ owner, seek }) => view(seek, owner));
    const { seek, account } = this.#visitor(visitor);
    const you = account && playerOf(account);
    return { type: "lobby", seeks, yours: seek?.id ?? null, counts, live, you };
  }

  /** A message from the visitor's socket; the Durable Object keeps `away` on the socket itself. */
  receive(visitor: string, message: Exclude<LobbyClientMessage, { type: "away" }>): LobbyReply {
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
   * The alarm: seats past their life close as expired, visitors not heard in HEARTBEAT_MS are
   * quiet, for the Durable Object to close, their seats closing as left, and a rated seat whose
   * player has since signed out closes as cancelled. Then each rated seat left, oldest first, is
   * paired with the nearest one its wait now allows, both closing as taken.
   */
  sweep(): { out: LobbyOutgoing[]; quiet: string[]; pairings: Pairing[] } {
    const now = this.#context.now();
    const out: LobbyOutgoing[] = [];
    const quiet: string[] = [];
    for (const visitor of this.#visitors.values()) {
      if (isQuiet(visitor, now)) {
        quiet.push(visitor.id);
        out.push(...this.#close(visitor, "left"));
      } else if (visitor.seek && isOld(visitor.seek, now)) {
        out.push(...this.#close(visitor, "expired"));
      } else if (visitor.seek?.options.rated && !visitor.account) {
        out.push(...this.#close(visitor, "cancelled"));
      }
    }
    const pairings: Pairing[] = [];
    const waiting = this.#open().filter(({ seek }) => seek.options.rated);
    for (const { owner, seek } of waiting) {
      const match = owner.seek && this.#nearest(owner, seek.options);
      if (match) {
        const { pairing } = this.#pair(match, owner, out);
        out.push(...this.#close(owner, "taken"));
        pairings.push(pairing);
      }
    }
    return { out, quiet, pairings };
  }

  /** The room for a pairing was made: both visitors are sent it. */
  paired({ visitors, options }: Pairing, room: string): LobbyOutgoing[] {
    return visitors.map((to) => ({ to, message: { type: "paired", room, options } }));
  }

  /** The room for a pairing couldn't be made: both visitors are told. */
  failed({ visitors }: Pairing): LobbyOutgoing[] {
    return visitors.map((to) => ({ to, message: { type: "refused", reason: "unavailable" } }));
  }

  /**
   * Takes the oldest open seat with these options, or for a rated game the allowed seat nearest
   * the caller's rating, or else opens the caller's own. A rated seek also closes every other
   * rated seat of the caller's account, so that an account holds one; its casual seats stay.
   */
  #seek(caller: Visitor, options: SeekOptions): LobbyReply {
    const { account } = caller;
    if (options.rated && !account) return this.#refuse(caller, [], "signed-out");
    const replaced = this.visitors.filter(
      (visitor) =>
        visitor === caller ||
        (options.rated && visitor.seek?.options.rated && visitor.account?.id === account?.id),
    );
    const out = replaced.flatMap((visitor) => this.#close(visitor, "cancelled"));
    const match = options.rated
      ? this.#nearest(caller, options)
      : this.#open().find(({ owner, seek }) => owner !== caller && sameGame(seek.options, options));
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
      { to: caller.id, message: { type: "seeking", seek: view(seek, caller) } },
      { to: "others", message: { type: "opened", seek: view(seek, caller) } },
    );
    return { out, pairing: null };
  }

  /**
   * Takes this seat, if it is open and someone else's: a rated seat only for a signed-in player of
   * another account.
   */
  #sit(caller: Visitor, id: string): LobbyReply {
    if (caller.seek?.id === id) return this.#refuse(caller, [], "own");
    const match = this.#open().find(({ seek }) => seek.id === id);
    if (!match) return this.#refuse(caller, [], "gone");
    if (match.seek.options.rated) {
      if (!caller.account) return this.#refuse(caller, [], "signed-out");
      if (match.owner.account?.id === caller.account.id) return this.#refuse(caller, [], "own");
    }
    return this.#pair(match, caller, this.#close(caller, "cancelled"));
  }

  /**
   * Among the open rated seats of other accounts with these options, the one with the lowest
   * allowed pairScore for the caller, the oldest of equals.
   */
  #nearest(caller: Visitor, options: SeekOptions): Open | undefined {
    const now = this.#context.now();
    let best: { open: Open; score: number } | undefined;
    for (const open of this.#open()) {
      const { owner, seek } = open;
      const other = owner.account !== null && owner.account.id !== caller.account?.id;
      if (other && sameGame(seek.options, options)) {
        const score = pairScore(owner, caller, now);
        if (allowed(score, owner, caller) && (!best || score < best.score)) best = { open, score };
      }
    }
    return best?.open;
  }

  /** Closes the seat taken and pairs its owner with the caller, in one step. */
  #pair(
    { owner, seek }: Open,
    caller: Visitor,
    out: LobbyOutgoing[],
  ): { out: LobbyOutgoing[]; pairing: Pairing } {
    out.push(...this.#close(owner, "taken"));
    const rated: Pairing["rated"] =
      seek.options.rated && owner.account && caller.account
        ? [owner.account.id, caller.account.id]
        : null;
    return { out, pairing: { visitors: [owner.id, caller.id], options: seek.options, rated } };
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
