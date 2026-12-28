// A stand-in for the tests of the arenas: the table, which is the server's own Lobby
// (server/src/lobby.ts) behind the stand-in connections of online-helpers.ts, wired as its
// Durable Object wires it (server/src/lobby-object.ts). The controllers under test are real; only
// the socket between them and the lobby, and the room a pairing makes, are missing.
import type {
  Counts,
  LiveView,
  LobbyClientMessage,
  LobbyServerMessage,
  SeekOptions,
} from "@spirecrown/protocol";
import { Lobby } from "../../server/src/lobby";
import type { LobbyOutgoing, Pairing, Visitor } from "../../server/src/lobby";
import { counting } from "../../server/tests/helpers";
import { Arenas } from "../src/arenas";
import { START } from "./helpers";
import { linkTo } from "./online-helpers";
import type { Link, Server, Wire } from "./online-helpers";

export type LobbyWire = Wire<LobbyClientMessage, LobbyServerMessage>;
export type LobbyLink = Link<LobbyClientMessage, LobbyServerMessage>;
/** The signed-in player the Worker names on a lobby socket's upgrade. */
export type LobbyAccount = NonNullable<Visitor["account"]>;

/** A signed-in player with this rating, settled unless `provisional`. */
export function signedIn(name: string, rating: number, provisional = false): LobbyAccount {
  return { id: `account-${name}`, name, rating: { rating, provisional } };
}

/**
 * The lobby with nobody in it yet, on a clock at START. Each socket that opens is a new visitor
 * that hears the whole lobby first; what the pages send waits until `settle`, since a socket never
 * answers inside `send`. A pairing gets the next room id at once and `paired` goes to both, after
 * which the lobby closes both sockets.
 */
export function lobbyTable() {
  const clock = { now: START };
  const random = counting();
  const visitors = new Map<LobbyWire, Visitor>();
  /** Who each wire's page is signed in as; a guest's wire is not here. */
  const accounts = new Map<LobbyWire, LobbyAccount>();
  const inbox: (() => void)[] = [];
  let sockets = 0;
  let rooms = 0;
  let failing = false;
  /** The arena games in play, newest first, as the lobby lists them. */
  let live: LiveView[] = [];

  /** The lobby as its open sockets hold it, as the Durable Object builds it for each event. */
  const lobby = () => new Lobby([...visitors.values()], { now: () => clock.now, random });

  const counts = (): Counts => ({ players: visitors.size, games: 0 });

  function deliver(out: LobbyOutgoing[], caller: LobbyWire | null): void {
    for (const { to, message } of out) {
      for (const [wire, visitor] of [...visitors]) {
        const reached = to === visitor.id || to === "all" || (to === "others" && wire !== caller);
        if (reached && wire.isOpen) wire.deliver(message);
      }
    }
  }

  /** The pairing's room is made, or can't be, and both players hear which. */
  function pair(here: Lobby, pairing: Pairing): void {
    if (failing) {
      failing = false;
      return deliver(here.failed(pairing), null);
    }
    rooms += 1;
    deliver(here.paired(pairing, String(rooms).padStart(10, "0")), null);
    const paired = [...visitors].filter(([, { id }]) => pairing.visitors.includes(id));
    // The lobby closes a paired player's socket; a page that closed it first hears nothing more.
    for (const [each] of paired) if (each.isOpen) each.drop();
  }

  function answer(wire: LobbyWire, message: LobbyClientMessage): void {
    const visitor = visitors.get(wire);
    if (!visitor) return;
    visitor.heard = clock.now;
    // Whether a page is hidden stays on its socket: the lobby's object keeps it, and the Lobby
    // never hears it.
    if (message.type === "away") return;
    const here = lobby();
    const { out, pairing } = here.receive(visitor.id, message);
    deliver(out, wire);
    if (pairing) pair(here, pairing);
  }

  const server: Server<LobbyClientMessage, LobbyServerMessage> = {
    opened(wire) {
      sockets += 1;
      const visitor: Visitor = {
        id: `visitor${sockets}`,
        seek: null,
        heard: clock.now,
        account: accounts.get(wire) ?? null,
      };
      visitors.set(wire, visitor);
      inbox.push(() => wire.deliver(lobby().welcome(visitor.id, counts(), live)));
    },
    hear: (wire, message) => void inbox.push(() => answer(wire, message)),
    lost(wire) {
      const visitor = visitors.get(wire);
      if (!visitor) return;
      const out = lobby().leave(visitor.id);
      visitors.delete(wire);
      deliver(out, null);
    },
  };

  const table = {
    clock,
    /** A new link, whose page is signed in as `account`, or a guest's. */
    link: (account: LobbyAccount | null = null): LobbyLink =>
      linkTo(server, (wire) => void (account && accounts.set(wire, account))),
    /** An Arenas over a new link, and what it was paired with and heard open. */
    arenas(account: LobbyAccount | null = null) {
      const link = table.link(account);
      const paired: [string, SeekOptions][] = [];
      const lobbyArenas = new Arenas({
        connect: link.connect,
        onPaired: (room, options) => void paired.push([room, options]),
      });
      return {
        arenas: lobbyArenas,
        paired,
        get wire() {
          return link.wire;
        },
      };
    },
    /** The lobby answers everything sent so far, and whatever those answers bring. */
    settle(): void {
      for (let next = inbox.shift(); next; next = inbox.shift()) next();
    },
    /**
     * The lobby's alarm: open sockets ping, so only old arenas close, and the rated arenas whose
     * wait now covers their gap are paired.
     */
    sweep(): void {
      for (const visitor of visitors.values()) visitor.heard = clock.now;
      const here = lobby();
      const { out, pairings } = here.sweep();
      deliver(out, null);
      for (const pairing of pairings) pair(here, pairing);
    },
    /** These games are in play, and the counts go to everyone with them, as the alarm sends them. */
    playing(games: LiveView[]): void {
      live = games;
      deliver([{ to: "all", message: { type: "counts", counts: counts(), live } }], null);
    },
    /** The next pairing's room can't be made. */
    failNextRoom(): void {
      failing = true;
    },
  };
  return table;
}

export type LobbyTable = ReturnType<typeof lobbyTable>;

/** An Arenas at the table, a guest's unless signed in, whose socket has opened and heard the lobby. */
export function seated(table: LobbyTable, account: LobbyAccount | null = null) {
  const player = table.arenas(account);
  player.wire.open();
  table.settle();
  return player;
}

export type Seated = ReturnType<typeof seated>;

/** A player at the table who has pressed Quick game and heard the answer. */
export function opens(
  table: LobbyTable,
  options: SeekOptions,
  account: LobbyAccount | null = null,
): Seated {
  const player = seated(table, account);
  player.arenas.quickGame(options);
  table.settle();
  return player;
}

/** The player's own arena's id, once the lobby has opened it. */
export function seekOf({ arenas }: { arenas: Arenas }): string {
  const { state } = arenas;
  if (state.kind !== "waiting" || !state.seek) throw new Error(`no arena open: ${state.kind}`);
  return state.seek;
}
