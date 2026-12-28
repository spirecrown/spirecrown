// @vitest-environment jsdom
//
// The connection, from the online plan's interface (web/src/connection.ts):
//   new Connection({ url, hello, onMessage, onStatus, socket?, random?, timers? })
//   send(message): boolean, false while not open;  close(): void, which stops for good
//   backoff(attempt, random): number, full jitter, in milliseconds
// Where the plan leaves a detail open, the tests fix this much and no more:
//   - The connection keeps time by its timers alone, so the injected ones are enough.
//   - A heartbeat is the text "ping", answered by the text "pong", as the server answers it;
//     neither is JSON, and neither reaches onMessage.
//   - The browser's "online" event on the window and "visibilitychange" on the document are how
//     it hears that the network or the tab is back; `navigator.onLine` says the network is gone.
//   - Whether the first retry is attempt 0 or 1 is left open: the tests take whichever the first
//     delay shows and hold the rest to it.
import { CLOSE } from "@spirecrown/protocol";
import type { ClientMessage, LobbyClientMessage, ServerMessage } from "@spirecrown/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { backoff, Connection } from "../src/connection";
import type { ConnectionOptions, Status } from "../src/connection";

const URL = "wss://spirecrown.com/api/rooms/k7m2q9xr4t";
const SECOND = 1000;
/** The longest a retry may wait. */
const CAP = 10 * SECOND;
const PING_EVERY = 20 * SECOND;
const PONG_WITHIN = 10 * SECOND;

const ROOM_MESSAGE: ServerMessage = {
  type: "room",
  phase: "waiting",
  options: { turnTime: "standard" },
  you: null,
  seats: {
    north: { taken: true, connected: true, rematch: false, name: null, rating: null },
    south: { taken: false, connected: false, rematch: false, name: null, rating: null },
  },
  push: [],
  watchers: 0,
  delayed: false,
  rated: false,
  listed: false,
  tournament: null,
};

type Listener = (event: Event) => void;

/**
 * A WebSocket the test plays the far end of. It answers nothing by itself: the test accepts it,
 * speaks on it, and drops it, and a `close()` from the page gets no close event unless the test
 * gives one, as when the far end has gone silent.
 */
class FakeSocket {
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readyState = 0;
  /** What the page sent, first to last. */
  readonly sent: string[] = [];
  /** How many times the page closed it, and the code and reason it last gave. */
  closes = 0;
  closedWith: [number | undefined, string | undefined] = [undefined, undefined];
  onopen: Listener | null = null;
  onmessage: Listener | null = null;
  onerror: Listener | null = null;
  onclose: Listener | null = null;
  readonly #listeners = new Map<string, Set<Listener>>();

  constructor(
    readonly url: string,
    /** The time on the test's clock when the page made it. */
    readonly madeAt: number,
  ) {}

  addEventListener(type: string, listener: Listener): void {
    const listeners = this.#listeners.get(type) ?? new Set();
    this.#listeners.set(type, listeners.add(listener));
  }

  removeEventListener(type: string, listener: Listener): void {
    this.#listeners.get(type)?.delete(listener);
  }

  /** As a browser's: it throws before the socket has opened, and drops what is sent after it closed. */
  send(data: string): void {
    if (this.readyState === this.CONNECTING) throw new Error("InvalidStateError: still connecting");
    if (this.readyState === this.OPEN) this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closes += 1;
    this.closedWith = [code, reason];
    if (this.readyState < this.CLOSING) this.readyState = this.CLOSING;
  }

  /** The far end accepts the socket. */
  accept(): void {
    this.readyState = this.OPEN;
    this.#emit("open", {});
  }

  /** The far end says this. */
  say(data: string): void {
    this.#emit("message", { data });
  }

  /** The socket is gone: it never opened, the network dropped it, or the far end closed it. */
  drop(code = 1006): void {
    if (this.readyState === this.CONNECTING) this.#emit("error", {});
    this.readyState = this.CLOSED;
    this.#emit("close", { code, reason: "", wasClean: code !== 1006 });
  }

  #emit(type: "open" | "message" | "error" | "close", detail: object): void {
    const event = { type, target: this, ...detail } as unknown as Event;
    this[`on${type}`]?.(event);
    for (const listener of [...(this.#listeners.get(type) ?? [])]) listener(event);
  }
}

/** Timers on a clock the test advances by hand. */
function fakeTimers() {
  const clock = { now: 0 };
  let ids = 0;
  const pending = new Map<number, { at: number; every: number | null; run: () => void }>();
  const set = (every: boolean) => (run: () => void, delay?: number) => {
    ids += 1;
    const wait = Math.max(0, delay ?? 0);
    pending.set(ids, { at: clock.now + wait, every: every ? Math.max(1, wait) : null, run });
    return ids;
  };
  const clear = (id?: number) => void pending.delete(id ?? 0);

  function advance(ms: number): void {
    const end = clock.now + ms;
    for (;;) {
      const due = [...pending].filter(([, timer]) => timer.at <= end);
      const [next] = due.sort(([a, first], [b, second]) => first.at - second.at || a - b);
      if (!next) break;
      const [id, timer] = next;
      clock.now = timer.at;
      if (timer.every === null) pending.delete(id);
      else timer.at += timer.every;
      timer.run();
    }
    clock.now = end;
  }

  const timers = {
    setTimeout: set(false),
    clearTimeout: clear,
    setInterval: set(true),
    clearInterval: clear,
  } as unknown as NonNullable<ConnectionOptions["timers"]>;
  return { clock, timers, advance };
}

const opened: Connection<ClientMessage | LobbyClientMessage>[] = [];

/**
 * A connection over fake sockets and timers, with what it reported and the tokens it greets with;
 * or, given `hello`, a connection that greets as the lobby's does.
 */
function connect(
  random: () => number = () => 0.5,
  {
    hello,
    pauseWhenHidden,
  }: { hello?: () => LobbyClientMessage | null; pauseWhenHidden?: boolean } = {},
) {
  const { clock, timers, advance } = fakeTimers();
  const sockets: FakeSocket[] = [];
  const statuses: [Status, number][] = [];
  const messages: ServerMessage[] = [];
  // No seat token until the room gives one, as after the first join.
  const greeting = { token: null as string | null };
  const connection = new Connection<ClientMessage | LobbyClientMessage>({
    url: URL,
    hello: hello ?? (() => ({ type: "hello", token: greeting.token })),
    onMessage: (message) => void messages.push(message),
    onStatus: (status, attempt) => void statuses.push([status, attempt]),
    socket: (url) => {
      const socket = new FakeSocket(url, clock.now);
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
    random,
    timers,
    ...(pauseWhenHidden !== undefined && { pauseWhenHidden }),
  });
  opened.push(connection);

  const latest = (): FakeSocket => {
    const socket = sockets.at(-1);
    if (!socket) throw new Error("the connection has made no socket");
    return socket;
  };
  const status = (): [Status, number] => {
    const last = statuses.at(-1);
    if (!last) throw new Error("the connection has reported no status");
    return last;
  };
  /**
   * Drops the latest socket and waits out the longest backoff: the wait before the next socket
   * was made, and the attempt the connection reported for it.
   */
  const retry = (): { delay: number; attempt: number } => {
    const count = sockets.length;
    const dropped = clock.now;
    latest().drop();
    const [reported, attempt] = status();
    expect(reported).toBe("reconnecting");
    advance(CAP);
    expect(sockets, "a retry within 10 seconds").toHaveLength(count + 1);
    return { delay: latest().madeAt - dropped, attempt };
  };
  return {
    connection,
    sockets,
    statuses,
    messages,
    greeting,
    clock,
    advance,
    latest,
    status,
    retry,
  };
}

function sentOn(socket: FakeSocket): unknown[] {
  return socket.sent.filter((text) => text !== "ping").map((text) => JSON.parse(text) as unknown);
}

function pings(socket: FakeSocket): number {
  return socket.sent.filter((text) => text === "ping").length;
}

/** What the browser reports of the network and the tab, set by hand. */
function browser(state: { online?: boolean; visible?: boolean }): void {
  if (state.online !== undefined) {
    const { online } = state;
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  }
  if (state.visible !== undefined) {
    const visibility = state.visible ? "visible" : "hidden";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => !state.visible });
    document.dispatchEvent(new Event("visibilitychange"));
  }
}

afterEach(() => {
  // A connection left open would hear the next test's events.
  for (const connection of opened.splice(0)) connection.close();
  delete (navigator as { onLine?: boolean }).onLine;
  delete (document as { visibilityState?: string }).visibilityState;
  delete (document as { hidden?: boolean }).hidden;
});

describe("backoff: the wait before a retry", () => {
  // Decision, Reconnection: "exponential backoff and full jitter (a delay drawn uniformly from 0
  // to min(10 s, 0.5 s × 2^attempt))".
  it.each([
    [0, 500],
    [1, 1000],
    [2, 2000],
    [3, 4000],
    [4, 8000],
    [5, CAP],
    [6, CAP],
    [30, CAP],
  ])("backoff: attempt %i draws from 0 up to %i ms, never past 10 seconds", (attempt, ceiling) => {
    expect(backoff(attempt, () => 0)).toBe(0);
    expect(backoff(attempt, () => 0.25)).toBe(ceiling / 4);
    expect(backoff(attempt, () => 0.5)).toBe(ceiling / 2);
    expect(backoff(attempt, () => 0.999)).toBeLessThan(ceiling);
    expect(backoff(attempt, () => 0.999)).toBeGreaterThan(ceiling * 0.99);
  });
});

describe("connection: one WebSocket with hello, heartbeat, and backoff", () => {
  // Tests (row 2), connection: "`hello` is the first message on every open."
  it("connection: hello is the first message on every open, with the token of that moment", () => {
    const { connection, sockets, greeting, latest, retry } = connect();
    expect(sockets.map((socket) => socket.url)).toEqual([URL]);
    expect(latest().sent).toEqual([]);

    latest().accept();
    expect(sentOn(latest())).toEqual([{ type: "hello", token: null }]);

    const join: ClientMessage = {
      type: "join",
      team: [{ type: "knight", x: 5, y: 4 }],
      token: "c2VhdC10b2tlbi1kcmF3bg",
    };
    expect(connection.send(join)).toBe(true);
    expect(sentOn(latest())).toEqual([{ type: "hello", token: null }, join]);

    // The room gave a seat token; after a drop, the next socket greets with it.
    greeting.token = "c2VhdC10b2tlbg";
    retry();
    expect(latest().url).toBe(URL);
    latest().accept();
    expect(sentOn(latest())).toEqual([{ type: "hello", token: "c2VhdC10b2tlbg" }]);
  });

  // Arenas plan, connection.ts: "`hello` becomes `() => Send | null`: with null, nothing is sent
  // first." The lobby speaks first, so the socket is heard and kept.
  it("connection: a hello of null sends nothing first, and the socket is still open and pinged", () => {
    const { connection, latest, advance } = connect(undefined, { hello: () => null });
    latest().accept();
    expect(latest().sent).toEqual([]);
    latest().say(JSON.stringify(ROOM_MESSAGE));
    advance(PING_EVERY);
    expect(latest().sent).toEqual(["ping"]);
    const cancel: LobbyClientMessage = { type: "cancel" };
    expect(connection.send(cancel)).toBe(true);
    expect(sentOn(latest())).toEqual([cancel]);
  });

  // Arenas plan: "a page that was waiting when its socket dropped opens its arena again on every
  // reconnect."
  it("connection: hello is asked again on every open, so a seek wanted after a drop goes first on the next open", () => {
    const seek: LobbyClientMessage = {
      type: "seek",
      options: { turnTime: "standard", rated: false },
    };
    let wanted: LobbyClientMessage | null = null;
    const { latest, retry } = connect(undefined, { hello: () => wanted });
    latest().accept();
    expect(latest().sent).toEqual([]);
    wanted = seek;
    retry();
    latest().accept();
    expect(sentOn(latest())).toEqual([seek]);
  });

  // Interface: "send(message: ClientMessage): boolean; // false while not open".
  it("connection: send is false, and sends nothing, while the socket is not open", () => {
    const { connection, latest } = connect();
    const pass: ClientMessage = { type: "command", command: { type: "pass" }, at: 0 };
    expect(connection.send(pass)).toBe(false);
    expect(latest().sent).toEqual([]);

    latest().accept();
    expect(connection.send(pass)).toBe(true);

    const first = latest();
    first.drop();
    expect(connection.send(pass)).toBe(false);
    expect(sentOn(first)).toEqual([{ type: "hello", token: null }, pass]);
  });

  // Interface: "onMessage: (message: ServerMessage) => void" and "onStatus: (status, attempt)".
  it("connection: the server's messages reach onMessage as objects, and the status follows the socket", () => {
    const { messages, statuses, latest, status } = connect();
    expect(statuses.every(([reported]) => reported === "connecting")).toBe(true);

    latest().accept();
    expect(status()[0]).toBe("open");

    latest().say(JSON.stringify(ROOM_MESSAGE));
    expect(messages).toEqual([ROOM_MESSAGE]);

    latest().drop();
    expect(status()[0]).toBe("reconnecting");
  });

  // Tests (row 2), connection: "Retry delays follow `backoff`, capped at 10 seconds, and reset
  // after an open."
  it.each([0.5, 0.25])(
    "connection: each retry waits backoff of the next attempt with the random given (%f), never past 10 seconds",
    (drawn) => {
      const random = () => drawn;
      const { retry } = connect(random);
      const tries = Array.from({ length: 9 }, () => retry());

      const delays = tries.map(({ delay }) => delay);
      const base = delays[0] === backoff(0, random) ? 0 : 1;
      expect(delays).toEqual(delays.map((_v, index) => backoff(base + index, random)));
      expect(Math.max(...delays)).toBe(CAP * drawn);

      const [first] = tries;
      expect(tries.map(({ attempt }) => attempt)).toEqual(
        tries.map((_v, index) => (first?.attempt ?? 0) + index),
      );
    },
  );

  // Corrected in review: an open alone reset the waits, so a room that accepted sockets and closed
  // them was retried every half second for ever. The room's first answer resets them.
  it("connection: once the room answers on an open socket, the retry delays and the attempt start over", () => {
    const { latest, status, retry } = connect();
    const before = Array.from({ length: 4 }, () => retry());
    expect(before[3]?.delay).toBeGreaterThan(before[0]?.delay ?? Infinity);

    latest().accept();
    expect(status()[0]).toBe("open");
    latest().say(JSON.stringify(ROOM_MESSAGE));
    const after = Array.from({ length: 2 }, () => retry());
    expect(after).toEqual(before.slice(0, 2));
  });

  // Decision, Reconnection: it "sends "ping" every 20 seconds".
  it('connection: an open socket is sent "ping" every 20 seconds, and a "pong" keeps it', () => {
    const { sockets, messages, advance, latest, status } = connect();
    const socket = latest();
    socket.accept();
    // Corrected in review: the room answers every hello, and one that doesn't within 10 seconds
    // is now taken for dead.
    socket.say(JSON.stringify(ROOM_MESSAGE));
    advance(PING_EVERY - 1);
    expect(pings(socket)).toBe(0);

    for (let beat = 1; beat <= 3; beat++) {
      advance(1);
      expect(pings(socket)).toBe(beat);
      socket.say("pong");
      advance(PING_EVERY - 1);
    }
    expect(socket.closes).toBe(0);
    expect(sockets).toHaveLength(1);
    expect(status()[0]).toBe("open");
    // A pong is the heartbeat's, not a message of the room's.
    expect(messages).toEqual([ROOM_MESSAGE]);
  });

  // Tests (row 2), connection: "A missing "pong" closes and retries." Decision: "treating 10
  // seconds without "pong" as a dead connection".
  it('connection: 10 seconds with no "pong" closes the socket and retries, without waiting for its close', () => {
    const { sockets, advance, latest, status } = connect();
    const dead = latest();
    dead.accept();
    // Corrected in review: the room answers every hello, as above.
    dead.say(JSON.stringify(ROOM_MESSAGE));
    advance(PING_EVERY);
    expect(pings(dead)).toBe(1);

    advance(PONG_WITHIN - 1);
    expect(dead.closes).toBe(0);
    expect(status()[0]).toBe("open");

    advance(1);
    expect(dead.closes).toBe(1);
    expect(status()[0]).toBe("reconnecting");
    // A dead socket never finishes closing, so the retry can't wait for its close event.
    advance(CAP);
    expect(sockets).toHaveLength(2);
    // Corrected in review: the retry's socket is answered before the wait below, since a socket
    // the room leaves unanswered for 10 seconds is now retried too.
    latest().accept();
    latest().say(JSON.stringify(ROOM_MESSAGE));
    expect(status()[0]).toBe("open");

    // The dead socket's close, when it comes at last, starts no second retry.
    dead.drop();
    advance(CAP);
    expect(sockets).toHaveLength(2);
    expect(status()[0]).toBe("open");
    expect(sentOn(latest())).toEqual([{ type: "hello", token: null }]);
  });

  // Review: a socket that never opened and never closed was waited on for ever.
  it("connection: a socket the room hasn't answered within 10 seconds is dropped and retried", () => {
    const { sockets, advance, latest, status } = connect();
    const silent = latest();
    advance(PONG_WITHIN - 1);
    expect(sockets).toHaveLength(1);
    advance(1);
    expect(silent.closes).toBe(1);
    expect(status()[0]).toBe("reconnecting");
    advance(CAP);
    expect(sockets).toHaveLength(2);

    // Open but never answered is no better.
    latest().accept();
    advance(PONG_WITHIN);
    expect(status()[0]).toBe("reconnecting");
  });

  // Review: with no retry pending, the network or the tab coming back did nothing.
  it.each([
    ["the browser goes back online", { online: true }],
    ["the tab becomes visible", { visible: true }],
  ] as const)(
    "connection: when %s while a socket is still connecting, it starts again at once",
    (_name, back) => {
      const { sockets, advance, latest } = connect();
      advance(PONG_WITHIN / 2);
      const stuck = latest();
      browser(back);
      expect(sockets).toHaveLength(2);
      expect(stuck.closes).toBe(1);
    },
  );

  it.each([
    ["the browser goes back online", { online: true }],
    ["the tab becomes visible", { visible: true }],
  ] as const)(
    "connection: when %s with a socket open, it pings at once and finds a dead one within 10 seconds",
    (_name, back) => {
      const { sockets, advance, latest, status } = connect();
      const socket = latest();
      socket.accept();
      socket.say(JSON.stringify(ROOM_MESSAGE));
      advance(SECOND);
      browser(back);
      expect(pings(socket)).toBe(1);
      expect(sockets).toHaveLength(1);
      advance(PONG_WITHIN);
      expect(socket.closes).toBe(1);
      expect(status()[0]).toBe("reconnecting");
    },
  );

  // Review: an open reset the waits, so a room that accepted and closed each socket was tried every
  // half second for ever.
  it("connection: sockets the room closes before saying anything wait longer each time", () => {
    const random = () => 0.999;
    const { sockets, clock, advance, latest } = connect(random);
    const waits: number[] = [];
    for (let round = 0; round < 5; round++) {
      latest().accept();
      const closedAt = clock.now;
      latest().drop(1011);
      advance(CAP);
      waits.push((sockets.at(-1)?.madeAt ?? 0) - closedAt);
    }
    expect(waits).toEqual(waits.map((_v, index) => backoff(index, random)));
  });

  // Tests (row 2), connection: "Going online retries at once." Decision: it "retries at once when
  // the browser goes back online or the tab becomes visible".
  it.each([
    ["the browser goes back online", { online: false }, { online: true }],
    ["the tab becomes visible", { visible: false }, { visible: true }],
  ] as const)("connection: when %s, it retries at once", (_name, away, back) => {
    // Nearly the whole backoff, so that a retry at once is no accident of the draw.
    const { sockets, clock, advance, latest, retry } = connect(() => 0.999);
    latest().accept();
    for (let failed = 0; failed < 5; failed++) retry();
    browser(away);
    latest().drop();
    const count = sockets.length;
    advance(1);
    expect(sockets).toHaveLength(count);

    const now = clock.now;
    browser(back);
    expect(sockets).toHaveLength(count + 1);
    expect(latest().madeAt).toBe(now);

    // The retry that was waiting is spent, not doubled.
    advance(CAP);
    expect(sockets).toHaveLength(count + 1);
  });

  // Decision, Accessibility: the connection line says "Offline: waiting for the network", and
  // Status has "offline" for it.
  it("connection: with the network gone, the status is offline until it is back", () => {
    const { sockets, latest, status } = connect();
    latest().accept();
    browser({ online: false });
    latest().drop();
    expect(status()[0]).toBe("offline");

    browser({ online: true });
    expect(sockets).toHaveLength(2);
    expect(status()[0]).not.toBe("offline");
    latest().accept();
    expect(status()[0]).toBe("open");
  });

  // Tests (row 2), connection: "`close()` stops retrying." Interface: "stops for good".
  it("connection: close() closes the socket and never retries, whatever happens after", () => {
    const { connection, sockets, advance, latest, status } = connect();
    const socket = latest();
    socket.accept();
    connection.close();
    expect(socket.closes).toBe(1);
    expect(status()[0]).toBe("closed");
    expect(connection.send({ type: "rematch" })).toBe(false);

    socket.drop(1000);
    advance(10 * PING_EVERY);
    browser({ online: false });
    browser({ online: true });
    browser({ visible: false });
    browser({ visible: true });
    expect(sockets).toHaveLength(1);
    expect(pings(socket)).toBe(0);
    expect(status()[0]).toBe("closed");
  });

  // Gap decided in the build: the room closes a seat's older socket with 4000 when a newer one
  // takes the seat back, as when the game is opened in another tab. Retrying would take it back
  // in turn, and the two tabs would trade the seat for ever, so the connection stops and says so.
  it("connection: when a newer connection takes the seat (close code 4000), it stops for good and reports replaced", () => {
    const { connection, sockets, advance, latest, status } = connect();
    latest().accept();
    latest().drop(CLOSE.seatTaken);
    expect(status()).toEqual(["replaced", 0]);
    expect(connection.send({ type: "rematch" })).toBe(false);

    advance(10 * CAP);
    browser({ online: false });
    browser({ online: true });
    browser({ visible: false });
    browser({ visible: true });
    expect(sockets).toHaveLength(1);
    expect(status()[0]).toBe("replaced");
  });

  // The app-release plan: the server closes a socket that asks for a version it doesn't serve
  // with 4012. Retrying would ask for the same version, so the connection stops and says so.
  it("connection: a close with 4012 stops as outdated", () => {
    const { connection, sockets, advance, latest, status } = connect();
    latest().accept();
    latest().drop(CLOSE.outdated);
    expect(status()).toEqual(["outdated", 0]);
    expect(connection.send({ type: "rematch" })).toBe(false);
    advance(10 * CAP);
    browser({ online: true });
    expect(sockets).toHaveLength(1);
  });

  it("connection: in the phone apps a hidden page lets its socket go and comes back when shown", () => {
    const { sockets, advance, latest, status, greeting } = connect(() => 0.5, {
      pauseWhenHidden: true,
    });
    const first = latest();
    first.accept();
    first.say(JSON.stringify(ROOM_MESSAGE));
    browser({ visible: false });
    expect(first.closes).toBe(1);
    expect(first.closedWith).toEqual([1000, "In the background"]);
    expect(status()).toEqual(["reconnecting", 0]);
    advance(10 * CAP);
    expect(sockets).toHaveLength(1);
    expect(pings(first)).toBe(0);

    greeting.token = "seat-token";
    browser({ visible: true });
    expect(sockets).toHaveLength(2);
    latest().accept();
    expect(sentOn(latest())).toEqual([{ type: "hello", token: "seat-token" }]);
    expect(status()).toEqual(["open", 0]);
  });

  it("connection: a page hidden while a retry waits gives the retry up until it is shown", () => {
    const { sockets, advance, latest } = connect(() => 0.5, { pauseWhenHidden: true });
    latest().accept();
    latest().drop();
    browser({ visible: false });
    advance(10 * CAP);
    expect(sockets).toHaveLength(1);
    browser({ visible: true });
    expect(sockets).toHaveLength(2);
  });

  it("connection: a hidden page in the phone apps ignores the network coming back", () => {
    const { sockets, latest } = connect(() => 0.5, { pauseWhenHidden: true });
    latest().accept();
    browser({ visible: false });
    browser({ online: true });
    expect(sockets).toHaveLength(1);
  });

  it("connection: elsewhere a hidden page keeps its socket", () => {
    const { latest, advance } = connect();
    const socket = latest();
    socket.accept();
    socket.say(JSON.stringify(ROOM_MESSAGE));
    browser({ visible: false });
    expect(socket.closes).toBe(0);
    advance(PING_EVERY);
    expect(pings(socket)).toBe(1);
  });

  // Review: a tournament that is cancelled, gone an hour after its end, or never was closes its
  // sockets with CLOSE.gone; there is nothing to come back to, so the connection stops.
  it("connection: when the tournament is gone (close code 4004), it stops for good", () => {
    const { sockets, advance, latest, status } = connect();
    latest().accept();
    latest().drop(CLOSE.gone);
    expect(status()).toEqual(["closed", 0]);
    advance(10 * CAP);
    browser({ online: true });
    browser({ visible: true });
    expect(sockets).toHaveLength(1);
  });

  it("connection: close() while a retry waits cancels the retry", () => {
    const { connection, sockets, advance, latest, status } = connect();
    latest().accept();
    latest().drop();
    expect(status()[0]).toBe("reconnecting");
    connection.close();
    advance(10 * CAP);
    browser({ online: true });
    expect(sockets).toHaveLength(1);
    expect(status()[0]).toBe("closed");
  });
});
