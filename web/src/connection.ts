import { CLOSE } from "@spirecrown/protocol";
import type { ClientMessage, ServerMessage } from "@spirecrown/protocol";

/**
 * Where the connection stands: `replaced` when the room gave this seat to a newer connection,
 * such as the same game opened in another tab, `outdated` when the server no longer serves this
 * page's version of the protocol, and `closed` once it was closed for good.
 */
export type Status =
  "connecting" | "open" | "reconnecting" | "offline" | "closed" | "replaced" | "outdated";

/** The connection line a page shows: "Connected", "Reconnecting, try 2", and so on. */
export function connectionText(connection: Status, attempt: number): string {
  switch (connection) {
    case "connecting":
      return "Connecting";
    case "open":
      return "Connected";
    case "reconnecting":
      // Attempt 0 is a phone app coming back from the background.
      return attempt > 0 ? `Reconnecting, try ${attempt}` : "Reconnecting…";
    case "offline":
      return "Offline: waiting for the network";
    case "closed":
    case "replaced":
    case "outdated":
      return "Disconnected";
  }
}

type Timers = Pick<
  typeof globalThis,
  "setTimeout" | "clearTimeout" | "setInterval" | "clearInterval"
>;

export interface ConnectionOptions<Send = ClientMessage, Hear = ServerMessage> {
  url: string;
  /** Sent first on every open; null sends nothing. */
  hello: () => Send | null;
  onMessage: (message: Hear) => void;
  onStatus: (status: Status, attempt: number) => void;
  /**
   * Lets the socket go while the page is hidden, as the phone apps need: their system freezes a
   * hidden app with its socket open, and the room would count a frozen player as there.
   */
  pauseWhenHidden?: boolean;
  /** Injected in tests. */
  socket?: (url: string) => WebSocket;
  random?: () => number;
  timers?: Timers;
}

const SECOND = 1000;

/** The longest wait before a retry, and the first retry's longest (guesses, after AWS's advice). */
const LONGEST_WAIT = 10 * SECOND;
const FIRST_WAIT = SECOND / 2;

/**
 * The heartbeat: browsers can't send WebSocket pings, and a half-open socket never closes by
 * itself, so a "ping" goes up this often and a socket with no "pong" this long after is dead. A
 * new socket the server hasn't answered this long after it was made is dead too.
 */
const PING_EVERY = 20 * SECOND;
const PONG_WITHIN = 10 * SECOND;

/**
 * The wait before retry number `attempt`, counted from 0: exponential backoff with full jitter,
 * a time drawn evenly from 0 up to 0.5 seconds doubled `attempt` times, at most 10 seconds.
 */
export function backoff(attempt: number, random: () => number): number {
  return random() * Math.min(LONGEST_WAIT, FIRST_WAIT * 2 ** attempt);
}

/**
 * One WebSocket to a room, the lobby, or a tournament that says hello on every open, keeps a
 * heartbeat, and comes back after a drop: at once when the network or the tab does, else after a
 * backoff. With `pauseWhenHidden`, a hidden page closes its socket and tries nothing until it is
 * shown. It stops for good when closed, when a room gives its seat to a newer connection, when the
 * server refuses this page's version, or when a tournament is gone.
 */
export class Connection<Send = ClientMessage, Hear = ServerMessage> {
  readonly #options: ConnectionOptions<Send, Hear>;
  readonly #timers: Timers;
  readonly #random: () => number;
  #socket: WebSocket | null = null;
  #open = false;
  #stopped = false;
  /** The retries since the server was last heard. */
  #attempt = 0;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #ping: ReturnType<typeof setInterval> | undefined;
  #pong: ReturnType<typeof setTimeout> | undefined;
  /**
   * The network or the tab is back: a socket not open is made again at once, and an open one is
   * pinged at once, so that one that died meanwhile is found within PONG_WITHIN.
   */
  readonly #back = () => {
    if (this.#paused()) return;
    if (this.#open && this.#socket) this.#beat(this.#socket);
    else this.#connect();
  };
  readonly #shown = () => {
    if (document.visibilityState === "visible") this.#back();
    else if (this.#paused()) this.#pause();
  };

  constructor(options: ConnectionOptions<Send, Hear>) {
    this.#options = options;
    this.#timers = options.timers ?? globalThis;
    this.#random = options.random ?? Math.random;
    window.addEventListener("online", this.#back);
    document.addEventListener("visibilitychange", this.#shown);
    options.onStatus("connecting", 0);
    this.#connect();
  }

  /** Sends the message, or returns false while the socket is not open. */
  send(message: Send): boolean {
    if (!this.#open || !this.#socket) return false;
    this.#socket.send(JSON.stringify(message));
    return true;
  }

  /** Stops for good: the room is gone, the page is out of date, or the player left. */
  close(): void {
    this.#stop("closed");
  }

  #paused(): boolean {
    return this.#options.pauseWhenHidden === true && document.visibilityState === "hidden";
  }

  /** Closes the socket as a hidden page, tells the room so at once, and waits to be shown. */
  #pause(): void {
    this.#timers.clearTimeout(this.#retry);
    this.#retry = undefined;
    this.#drop(1000, "In the background");
    this.#attempt = 0;
    this.#options.onStatus("reconnecting", 0);
  }

  #connect(): void {
    this.#timers.clearTimeout(this.#retry);
    this.#retry = undefined;
    this.#drop();
    if (this.#attempt > 0) this.#report();
    const make = this.#options.socket ?? ((url: string) => new WebSocket(url));
    const socket = make(this.#options.url);
    this.#socket = socket;
    // Until the server says something, the socket counts as waiting for a pong.
    this.#pong = this.#timers.setTimeout(() => this.#lost(), PONG_WITHIN);
    // A socket given up on may still report, and must not start a second retry.
    const current = (listener: (event: Event) => void) => (event: Event) => {
      if (socket === this.#socket) listener(event);
    };
    socket.addEventListener(
      "open",
      current(() => this.#opened(socket)),
    );
    socket.addEventListener(
      "message",
      current((event) => this.#heard((event as MessageEvent<string>).data)),
    );
    socket.addEventListener(
      "close",
      current((event) => this.#closed((event as CloseEvent).code)),
    );
  }

  #opened(socket: WebSocket): void {
    this.#open = true;
    const hello = this.#options.hello();
    if (hello !== null) socket.send(JSON.stringify(hello));
    this.#ping = this.#timers.setInterval(() => this.#beat(socket), PING_EVERY);
    this.#options.onStatus("open", 0);
  }

  #heard(data: string): void {
    // Anything from the server shows the socket is alive. A socket that opens and is closed before
    // the server says anything doesn't count, so that the waits between such tries still grow.
    this.#timers.clearTimeout(this.#pong);
    this.#pong = undefined;
    this.#attempt = 0;
    if (data !== "pong") this.#options.onMessage(JSON.parse(data) as Hear);
  }

  #beat(socket: WebSocket): void {
    socket.send("ping");
    this.#pong ??= this.#timers.setTimeout(() => this.#lost(), PONG_WITHIN);
  }

  #closed(code: number): void {
    if (code === CLOSE.seatTaken) this.#stop("replaced");
    else if (code === CLOSE.outdated) this.#stop("outdated");
    else if (code === CLOSE.gone) this.#stop("closed");
    else this.#lost();
  }

  /** The socket is gone or dead: drop it, without waiting for its close, and try again. */
  #lost(): void {
    this.#drop();
    this.#attempt += 1;
    this.#report();
    const wait = backoff(this.#attempt - 1, this.#random);
    this.#retry = this.#timers.setTimeout(() => this.#connect(), wait);
  }

  /** A retry's status: the browser knows when it has no network, though not always when it has. */
  #report(): void {
    const offline = navigator.onLine === false;
    this.#options.onStatus(offline ? "offline" : "reconnecting", this.#attempt);
  }

  #drop(code?: number, reason?: string): void {
    this.#timers.clearInterval(this.#ping);
    this.#timers.clearTimeout(this.#pong);
    this.#ping = undefined;
    this.#pong = undefined;
    this.#open = false;
    this.#socket?.close(code, reason);
    this.#socket = null;
  }

  #stop(status: "closed" | "replaced" | "outdated"): void {
    if (this.#stopped) return;
    this.#stopped = true;
    this.#drop();
    this.#timers.clearTimeout(this.#retry);
    this.#retry = undefined;
    window.removeEventListener("online", this.#back);
    document.removeEventListener("visibilitychange", this.#shown);
    this.#options.onStatus(status, 0);
  }
}
