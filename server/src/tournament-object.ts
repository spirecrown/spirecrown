import { DurableObject } from "cloudflare:workers";
import { SIDES } from "@spirecrown/engine";
import { CLOSE, parseTournamentMessage } from "@spirecrown/protocol";
import type { TournamentClientMessage, TournamentServerMessage } from "@spirecrown/protocol";
import type { PushNotice } from "@spirecrown/protocol/notices";
import { ratingView } from "./glicko";
import { NAMES_MS, STANDINGS_MS, TOURNAMENT_FINISHED_MS, TOURNAMENT_SOCKETS } from "./limits";
import { relay } from "./outbox";
import { notify } from "./subscriptions";
import { RATING_COLUMNS, ratedOf } from "./ratings";
import type { RatingRow } from "./ratings";
import { ACCOUNT_HEADER } from "./room-object";
import { logError, logging } from "./log";
import { initRoom, randomBytes } from "./rooms";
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
import { Tournament } from "./tournament";
import type {
  Entrant,
  FinalRow,
  GameOutcome,
  NewRoom,
  Pairing,
  Refused,
  TournamentRecord,
} from "./tournament";

const RECORD = "record";
/** Each player under their account: `player:<account>`. */
const PLAYER = "player:";
/** Each pairing under its room: `pairing:<room>`. */
const PAIRING = "pairing:";
/** The row's changing columns as D1 last got them; absent until it first got any. */
const LISTED = "listed";
/** The final standings as D1 last got them; absent until the end. */
const RESULTS = "results";

/** Storage takes at most this many keys in one put. */
const PUT_KEYS = 128;

/** What a socket keeps through hibernation. */
interface Attachment extends Metered {
  /** The signed-in player, as the Worker named them in ACCOUNT_HEADER; null for a guest. */
  account: { id: string; name: string } | null;
  /** The standings page it shows. */
  page: number;
  /** The page holding it said it is hidden. */
  away: boolean;
}

/** The tournament as storage held it, and each key's value then, to store only what changed. */
interface Loaded {
  tournament: Tournament;
  stored: Map<string, string>;
}

/** What a join reads of the account: its name and rating now, and its rated games. */
interface Joining extends RatingRow {
  name: string;
  rated_games: number;
}

/**
 * What the alarm did with no other event running: the players to tell of the start, and the rooms
 * made.
 */
interface Woke {
  tournament: Tournament;
  absent: string[];
  rooms: NewRoom[];
}

/** The names of the accounts that exist of those listed in ?1, a JSON array. */
const NAMES = "SELECT id, name FROM accounts WHERE id IN (SELECT value FROM json_each(?1))";

function accountOf(ws: WebSocket): string | null {
  return attachmentOf<Attachment>(ws).account?.id ?? null;
}

/** Each key the tournament is stored under, and its value. */
function entriesOf(tournament: Tournament): Map<string, unknown> {
  return new Map<string, unknown>([
    [RECORD, tournament.record],
    ...tournament.entrants.map((each): [string, Entrant] => [`${PLAYER}${each.account}`, each]),
    ...tournament.pairings.map((each): [string, Pairing] => [`${PAIRING}${each.room}`, each]),
  ]);
}

/** One arena tournament, addressed by its id, with its page's sockets hibernating between messages. */
export class TournamentObject extends DurableObject<Env> {
  /**
   * Whether the standings may have changed since they last went to every socket, and when that
   * was. A new instance, as after an eviction, sends them at the next change.
   */
  #marked = false;
  #sentAt = 0;
  /**
   * What the sockets were last sent of each standings page (`page:<n>`) and each player's entry
   * (`you:<account>`), so that what hasn't changed isn't sent again.
   */
  readonly #shown = new Map<string, string>();
  /** When the names were last read from D1. */
  #namedAt = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    answerPings(ctx);
  }

  /**
   * `POST /init` stores a new tournament (409 if it exists); `POST /cancel` deletes one that hasn't
   * started (409 once it has); a WebSocket upgrade opens a socket to it, which hears the
   * tournament first, and the player's own entry, or is closed with CLOSE.gone when there is
   * none.
   */
  override async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (request.method === "POST" && pathname === "/init") {
      if (await this.ctx.storage.get(RECORD)) return new Response(null, { status: 409 });
      const record = await request.json<TournamentRecord>();
      await this.ctx.storage.put(RECORD, record);
      await this.ctx.storage.setAlarm(record.startsAt);
      return new Response(null, { status: 201 });
    }
    const stored = await this.#load(null);
    if (!stored) {
      // A socket to a tournament that doesn't exist is closed as it opens, so that its page stops
      // trying.
      return request.method === "POST"
        ? new Response(null, { status: 404 })
        : refuseUpgrade(CLOSE.gone, "There's no tournament here");
    }
    if (request.method === "POST" && pathname === "/cancel") return this.#cancel(stored.tournament);

    if (this.#sockets().length >= TOURNAMENT_SOCKETS) {
      return new Response("This tournament is full right now; try again in a minute.", {
        status: 503,
      });
    }
    const header = request.headers.get(ACCOUNT_HEADER);
    const signed = header ? (JSON.parse(header) as { id: string; name: string }) : null;
    const attachment = {
      account: signed && { id: signed.id, name: signed.name },
      page: 1,
      away: false,
    };
    const { client, server } = accept<Attachment>(this.ctx, attachment, Date.now());
    const loaded = (await this.#renamed()) ?? stored;
    const { tournament } = loaded;
    this.#sendNow(server, "page:1", this.#view(tournament, 1));
    if (signed) {
      this.#sendNow(server, `you:${signed.id}`, {
        type: "you",
        entry: tournament.entry(signed.id),
      });
      await this.#present(loaded, signed.id);
    } else {
      send(server, { type: "you", entry: null });
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  // The runtime's own entry points log what they throw and throw it again, as a room's do.
  override webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    return logging("tournament", () => this.#message(ws, data));
  }

  override webSocketClose(ws: WebSocket): Promise<void> {
    return logging("tournament", () => this.#close(ws));
  }

  override alarm(): Promise<void> {
    return logging("tournament", () => this.#alarm());
  }

  async #message(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const message = admit(ws, data, Date.now(), parseTournamentMessage);
    if (!message) return;
    const attachment = attachmentOf<Attachment>(ws);
    if (message.type === "away")
      return ws.serializeAttachment({ ...attachment, away: message.away });
    if (message.type === "page") {
      ws.serializeAttachment({ ...attachment, page: message.page });
      const loaded = await this.#load(null);
      if (loaded)
        this.#sendNow(ws, `page:${message.page}`, this.#view(loaded.tournament, message.page));
      return;
    }
    const { account } = attachment;
    if (!account) return send(ws, { type: "refused", reason: "signed-out" });
    // A join reads the account as it is now; no other event runs meanwhile, so that each socket's
    // messages are still answered in the order they were sent.
    const joining =
      message.type === "join"
        ? await this.ctx.blockConcurrencyWhile(() => this.#joining(account.id))
        : null;
    const loaded = await this.#load(null);
    if (!loaded) return;
    const refused = this.#act(loaded.tournament, account.id, message, joining);
    if (refused) return send(ws, { type: "refused", ...refused });
    await this.#changed(loaded, [account.id]);
  }

  async #close(ws: WebSocket): Promise<void> {
    // Answers the peer's Close, as a room does.
    shut(ws, 1000, "");
    const account = accountOf(ws);
    const loaded = account && (await this.#load(ws));
    if (loaded) await this.#present(loaded, account);
  }

  /**
   * The tournament's clock: the start, with a notice to each player with no page open; a wave,
   * whose rooms are made; the end; and, an hour after D1 holds the results, the object's end. The
   * pairs then hear of their rooms.
   */
  async #alarm(): Promise<void> {
    const woke = await this.ctx.blockConcurrencyWhile(() => this.#wake());
    if (!woke) return;
    const { tournament, absent, rooms } = woke;
    const current = await this.#load(null);
    const paired = rooms.flatMap(({ seats }) => SIDES.map((side) => seats[side].account?.id ?? ""));
    if (current) await this.#changed(current, paired);
    const now = Date.now();
    const started: PushNotice = {
      kind: "started",
      tournament: tournament.record.id,
      name: tournament.name,
    };
    await Promise.all([
      ...absent.map((account) => notify(this.env, account, started, now, tournament.endsAt)),
      ...rooms.map((room) => this.#tellPaired(room, now)),
    ]);
  }

  /**
   * RPC from a tournament room: how its game went. Each room's outcome counts once, and none after
   * the end.
   */
  async played(room: string, outcome: GameOutcome): Promise<void> {
    const loaded = await this.#load(null);
    const pairing = loaded?.tournament.pairings.find((each) => each.room === room);
    if (!loaded || !pairing || !loaded.tournament.played(room, outcome)) return;
    await this.#changed(loaded, [pairing.north, pairing.south]);
  }

  /** The account's answer to a join, a team change, or a pause: a refusal, or null once done. */
  #act(
    tournament: Tournament,
    account: string,
    message: Exclude<TournamentClientMessage, { type: "away" | "page" }>,
    joining: Joining | null,
  ): Refused | null {
    switch (message.type) {
      case "join": {
        if (!joining) return { reason: "signed-out" };
        const rating = ratingView(ratedOf(joining), Date.now());
        return tournament.join(account, joining.name, rating, message.team, joining.rated_games);
      }
      case "team":
        return tournament.changeTeam(account, message.team);
      case "pause":
        return tournament.pause(account);
    }
  }

  /** The account's name, rating, and rated games now; null once it is closed or gone. */
  #joining(account: string): Promise<Joining | null> {
    return this.env.DB.prepare(
      `SELECT name, ${RATING_COLUMNS},
         (SELECT count(*) FROM rating_changes WHERE account_id = ?1) AS rated_games
       FROM accounts WHERE id = ?1 AND closed_at IS NULL`,
    )
      .bind(account)
      .first<Joining>();
  }

  /**
   * The alarm's work, run with no other event running, so that a wave's pairings are stored only
   * with rooms that exist: the start, the names read again, a wave and its rooms, and the end.
   */
  async #wake(): Promise<Woke | null> {
    const loaded = await this.#load(null);
    if (!loaded) return null;
    const { tournament } = loaded;
    const now = Date.now();
    const { status, startsAt, written } = tournament.record;
    if (written !== undefined && now >= written + TOURNAMENT_FINISHED_MS) {
      for (const ws of this.ctx.getWebSockets()) shut(ws, CLOSE.gone, "The tournament is over");
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      return null;
    }
    const starting = status === "created" && now >= startsAt;
    const absent = starting
      ? tournament.entrants
          .map(({ account }) => account)
          .filter((account) => !this.#waiting(account, null))
      : [];
    if (starting) tournament.start();
    if (status !== "finished" && now >= tournament.endsAt) tournament.finish();
    await this.#rename(tournament);
    const rooms: NewRoom[] = [];
    await Promise.all(
      tournament.wave().map(async (room) => {
        if (await this.#makeRoom(tournament, room)) {
          rooms.push(room);
        } else {
          // A room that can't be made is dropped, and both its players wait again.
          tournament.played(room.room, { kind: "void", arrived: ["north", "south"] });
        }
      }),
    );
    await this.#save(loaded);
    return { tournament, absent, rooms };
  }

  /** Before the start, tells every socket and deletes the tournament; 409 once it has started. */
  async #cancel(tournament: Tournament): Promise<Response> {
    if (tournament.record.status !== "created") return new Response(null, { status: 409 });
    tournament.cancel();
    for (const ws of this.#sockets()) {
      send(ws, { type: "cancelled" });
      shut(ws, CLOSE.gone, "The tournament was cancelled");
    }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    return new Response(null, { status: 204 });
  }

  /** The account's sockets opened or closed: whether it waits may have changed. */
  async #present(loaded: Loaded, account: string): Promise<void> {
    loaded.tournament.present(account);
    await this.#changed(loaded, []);
  }

  /** Makes a wave's room, with both seats taken; whether it was made. */
  async #makeRoom({ record }: Tournament, { room, tournament, seats }: NewRoom): Promise<boolean> {
    const { turnTime, rated } = record;
    const made = await initRoom(
      this.env,
      room,
      { turnTime },
      {
        from: "tournament",
        tournament: { ...tournament, seats },
        rated: rated ? [seats.north.account?.id ?? "", seats.south.account?.id ?? ""] : null,
      },
    ).catch((error: unknown) => {
      logError("tournament", error);
      return 500;
    });
    return made === 201;
  }

  /**
   * Both players of a room made hear they are paired, and one whose pages are all hidden is sent a
   * notice too.
   */
  async #tellPaired({ room, tournament, seats }: NewRoom, now: number): Promise<void> {
    const sides = [
      [seats.north.account?.id ?? "", seats.south.account?.name ?? ""],
      [seats.south.account?.id ?? "", seats.north.account?.name ?? ""],
    ] as const;
    await Promise.all(
      sides.map(([account, opponent]) => {
        const sockets = this.#socketsOf(account);
        for (const ws of sockets) send(ws, { type: "paired", room, opponent });
        const away = sockets.every((ws) => attachmentOf<Attachment>(ws).away);
        const notice: PushNotice = { kind: "paired", room, opponent, tournament: tournament.id };
        return away ? notify(this.env, account, notice, now) : null;
      }),
    );
  }

  /**
   * After an event: stores what changed, reads the names again if NAMES_MS have passed, tells
   * these accounts their entries, sends each socket its standings page and its player's entry
   * where they changed if STANDINGS_MS have passed since they last went, sets the alarm, and
   * brings D1 up to date.
   */
  async #changed(loaded: Loaded, accounts: string[]): Promise<void> {
    await this.#save(loaded);
    const { tournament } = (await this.#renamed()) ?? loaded;
    const entries = tournament.entries();
    const you = (account: string): TournamentServerMessage => ({
      type: "you",
      entry: entries.get(account) ?? null,
    });
    for (const account of accounts) {
      for (const ws of this.#socketsOf(account)) this.#sendNow(ws, `you:${account}`, you(account));
    }
    const now = Date.now();
    this.#marked = true;
    if (now >= this.#sentAt + STANDINGS_MS) {
      this.#marked = false;
      this.#sentAt = now;
      const texts = new Map<string, string>();
      const sent = new Set<string>();
      // A message that changed since it last went is sent to every socket it is for.
      const offer = (ws: WebSocket, key: string, message: () => TournamentServerMessage) => {
        const text = texts.get(key) ?? JSON.stringify(message());
        texts.set(key, text);
        if (sent.has(key) || this.#shown.get(key) !== text) {
          ws.send(text);
          sent.add(key);
        }
      };
      for (const ws of this.#sockets()) {
        const { page, account } = attachmentOf<Attachment>(ws);
        offer(ws, `page:${page}`, () => this.#view(tournament, page));
        if (account) offer(ws, `you:${account.id}`, () => you(account.id));
      }
      for (const key of sent) this.#shown.set(key, texts.get(key) ?? "");
    }
    await this.#schedule(tournament);
    if (await this.#relayAll(tournament)) {
      const current = await this.#load(null);
      if (current?.tournament.results && current.tournament.record.written === undefined) {
        current.tournament.written();
        await this.#save(current);
        await this.#schedule(current.tournament);
      }
    }
  }

  /** The alarm at the tournament's next wake, or sooner for standings still to send. */
  async #schedule(tournament: Tournament): Promise<void> {
    const standings = this.#marked ? this.#sentAt + STANDINGS_MS : Infinity;
    await this.ctx.storage.setAlarm(Math.min(tournament.nextWake(), standings));
  }

  /**
   * Brings D1 up to date with the stored tournament, `stored`: its row's changing columns, then its
   * final standings, or its deletion when no game was played. Whether both are.
   */
  async #relayAll(stored: Tournament): Promise<boolean> {
    const read = <T>(current: (tournament: Tournament) => T | null) => {
      // The first round reads the tournament in hand; a round after a write reads it again, since
      // other events ran while the write was on its way.
      let held: Tournament | null = stored;
      return async () => {
        const tournament = held ?? (await this.#load(null))?.tournament;
        held = null;
        return tournament ? { state: tournament, value: current(tournament) } : null;
      };
    };
    const { storage } = this.ctx;
    const listed = await relay(
      "tournament",
      storage,
      LISTED,
      read((t) => t.row),
      (t, row) => this.#writeRow(t, row),
    );
    const results = await relay(
      "tournament",
      storage,
      RESULTS,
      read((t) => t.results),
      (t, rows) => this.#writeResults(t, rows),
    );
    return listed && results;
  }

  async #writeRow(tournament: Tournament, row: Tournament["row"] | null): Promise<void> {
    if (!row) return;
    await this.env.DB.prepare(
      `UPDATE tournaments SET status = ?2, players = ?3,
         winner_id = (SELECT id FROM accounts WHERE id = ?4)
       WHERE id = ?1`,
    )
      .bind(tournament.record.id, row.status, row.players, row.winner)
      .run();
  }

  /** The final standings, each player's account kept only while it exists; none deletes the row. */
  async #writeResults(tournament: Tournament, rows: FinalRow[] | null): Promise<void> {
    const { DB } = this.env;
    const { id } = tournament.record;
    if (!rows) return;
    if (rows.length === 0) {
      await DB.prepare("DELETE FROM tournaments WHERE id = ?").bind(id).run();
      return;
    }
    await DB.batch(
      rows.map(({ rank, account, rating, points, results, fire, performance }) =>
        DB.prepare(
          `INSERT INTO tournament_players (tournament_id, rank, account_id, rating, provisional,
             points, results, fire, performance)
           VALUES (?1, ?2, (SELECT id FROM accounts WHERE id = ?3), ?4, ?5, ?6, ?7, ?8, ?9)
           ON CONFLICT DO NOTHING`,
        ).bind(
          id,
          rank,
          account,
          rating.rating,
          rating.provisional ? 1 : 0,
          points,
          JSON.stringify(results),
          fire ? 1 : 0,
          performance,
        ),
      ),
    );
  }

  /**
   * Once NAMES_MS have passed since the names were last read, reads them again with no other event
   * running, and stores them: the tournament as it is then. Null while they are fresh.
   */
  async #renamed(): Promise<Loaded | null> {
    if (Date.now() < this.#namedAt + NAMES_MS) return null;
    return this.ctx.blockConcurrencyWhile(async () => {
      const loaded = await this.#load(null);
      if (!loaded) return null;
      await this.#rename(loaded.tournament);
      await this.#save(loaded);
      return loaded;
    });
  }

  /**
   * Gives the players and the creator their names as D1 has them now, once NAMES_MS have passed
   * since they were last read: a renamed account shows its new name, and a deleted one is a deleted
   * player, who is paired no more. A failed read leaves them as they were.
   */
  async #rename(tournament: Tournament): Promise<void> {
    const now = Date.now();
    if (now < this.#namedAt + NAMES_MS) return;
    this.#namedAt = now;
    const { createdBy } = tournament.record;
    const accounts = [
      ...tournament.entrants.map(({ account }) => account),
      ...(createdBy === null ? [] : [createdBy]),
    ];
    try {
      const { results } = await this.env.DB.prepare(NAMES)
        .bind(JSON.stringify(accounts))
        .all<{ id: string; name: string }>();
      tournament.rename(new Map(results.map(({ id, name }) => [id, name])));
    } catch (error) {
      logError("tournament", error);
    }
  }

  /** Sends a socket a message now; the next round of the standings sends that kind to all again. */
  #sendNow(ws: WebSocket, key: string, message: TournamentServerMessage): void {
    this.#shown.delete(key);
    send(ws, message);
  }

  /** The tournament as a socket showing this page of the standings sees it. */
  #view(tournament: Tournament, page: number): TournamentServerMessage {
    return {
      type: "tournament",
      info: tournament.info(),
      standings: tournament.page(page),
      games: tournament.games(),
    };
  }

  #sockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter(isOpen);
  }

  #socketsOf(account: string): WebSocket[] {
    return this.#sockets().filter((ws) => accountOf(ws) === account);
  }

  /** Whether a socket of the account other than `closing` is open. */
  #waiting(account: string, closing: WebSocket | null): boolean {
    return this.#socketsOf(account).some((ws) => ws !== closing);
  }

  /** The tournament as stored, whose players wait while a socket other than `closing` is theirs. */
  async #load(closing: WebSocket | null): Promise<Loaded | null> {
    const record = await this.ctx.storage.get<TournamentRecord>(RECORD);
    if (!record || record.cancelled) return null;
    const [players, pairings] = await Promise.all([
      this.ctx.storage.list<Entrant>({ prefix: PLAYER }),
      this.ctx.storage.list<Pairing>({ prefix: PAIRING }),
    ]);
    const tournament = new Tournament(record, [...players.values()], [...pairings.values()], {
      now: () => Date.now(),
      random: randomBytes,
      waiting: (account) => this.#waiting(account, closing),
      timeScale: Number(this.env.TIME_SCALE) || 1,
    });
    const stored = new Map(
      [...entriesOf(tournament)].map(([key, value]) => [key, JSON.stringify(value)]),
    );
    return { tournament, stored };
  }

  /** Stores each key whose value changed, and deletes each that is gone. */
  async #save(loaded: Loaded): Promise<void> {
    const entries = entriesOf(loaded.tournament);
    const changed: [string, unknown][] = [];
    for (const [key, value] of entries) {
      const text = JSON.stringify(value);
      if (loaded.stored.get(key) !== text) changed.push([key, value]);
      loaded.stored.set(key, text);
    }
    const gone = [...loaded.stored.keys()].filter((key) => !entries.has(key));
    for (let start = 0; start < changed.length; start += PUT_KEYS) {
      await this.ctx.storage.put(Object.fromEntries(changed.slice(start, start + PUT_KEYS)));
    }
    if (gone.length > 0) await this.ctx.storage.delete(gone);
    for (const key of gone) loaded.stored.delete(key);
  }
}
