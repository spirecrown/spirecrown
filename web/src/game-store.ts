// The games kept in this browser, in IndexedDB: every finished game, whatever the mode, until the
// player deletes it or clears the site's data.
//
// It loads none of the engine, so that My games lists the games before the rules' code arrives;
// keep-game writes a finished match's record.
import type { Level, Side } from "@spirecrown/engine";
import type { GameRecord } from "@spirecrown/protocol";
import { LEVEL_NAMES, SIDE_NAMES } from "./names";

/** A game kept on this device: its record, its file, when it ended, and how it was played. */
export interface KeptGame extends GameRecord {
  /** The commitment for an online game, which a reload keeps again under the same id. */
  id: string;
  endedAt: number;
  /**
   * The game's file, written as it was kept, so that it stays faithful under later rules; null
   * when the record doesn't replay to how the game ended.
   */
  text: string | null;
  mode: "table" | "computer" | "online" | "imported";
  /** The computer's level, against the computer. */
  level: Level | null;
  /** The side played on this device, against the computer and online. */
  side: Side | null;
  /** The online game's revealed seed and the commitment it was checked against. */
  seed: string | null;
  commitment: string | null;
}

/** How a game was played: everything a kept game holds besides its record, file, and end. */
export type How = Pick<KeptGame, "mode" | "level" | "side" | "seed" | "commitment">;

/** Where the kept games are: `all` gives them newest first. */
export interface Shelf {
  put(game: KeptGame): Promise<void>;
  all(): Promise<KeptGame[]>;
  get(id: string): Promise<KeptGame | null>;
  remove(id: string): Promise<void>;
}

const DATABASE = "spirecrown.games";
const STORE = "games";

function requested<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Writes in a transaction of its own, which settles once the change is stored or refused. */
function written(db: IDBDatabase, write: (store: IDBObjectStore) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, "readwrite");
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
    write(transaction.objectStore(STORE));
  });
}

function shelfOf(db: IDBDatabase): Shelf {
  const reading = () => db.transaction(STORE, "readonly").objectStore(STORE);
  // A newer version of the page, open in another tab, waits for no one to hold the old one.
  db.onversionchange = () => db.close();
  return {
    put: (game) => written(db, (store) => store.put(game)),
    all: async () => {
      const games = await requested<KeptGame[]>(reading().getAll());
      return games.sort((a, b) => b.endedAt - a.endedAt);
    },
    get: async (id) => (await requested<KeptGame | undefined>(reading().get(id))) ?? null,
    remove: (id) => written(db, (store) => store.delete(id)),
  };
}

/**
 * The shelf in this browser's IndexedDB. It rejects when the browser has none, keeps no data for
 * the site, or the database can't be opened.
 */
export function openShelf(factory: IDBFactory | undefined = globalThis.indexedDB): Promise<Shelf> {
  return new Promise((resolve, reject) => {
    if (!factory) throw new Error("This browser has no IndexedDB.");
    const request = factory.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(shelfOf(request.result));
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("The games' database is blocked by another tab."));
  });
}

/** The game kept with its file, `text`, played as `how` says and ended at `endedAt`. */
export function keptRecord(
  game: GameRecord,
  text: string | null,
  how: How,
  endedAt: number,
): KeptGame {
  const { rules, setup, record, final } = game;
  const id = how.commitment ?? crypto.randomUUID();
  return { rules, setup, record, final, id, endedAt, text, ...how };
}

/** A game read from `text`, a file or a link's, kept as imported with that text. */
export function importedGame(record: GameRecord, text: string, endedAt: number): KeptGame {
  const how = { mode: "imported", level: null, side: null, seed: null, commitment: null } as const;
  return keptRecord(record, text, how, endedAt);
}

/**
 * Keeps the game unless the shelf already has it. An online game is heard again on every
 * reconnection after its end, under the same id, and keeps the time it first ended.
 */
export async function keepOnce(shelf: Shelf, game: KeptGame): Promise<void> {
  if (!(await shelf.get(game.id))) await shelf.put(game);
}

/** "Against the computer (Hard), you as South.": how the game was played. */
export function describeGame(game: KeptGame): string {
  const as = game.side ? `, you as ${SIDE_NAMES[game.side]}` : "";
  switch (game.mode) {
    case "computer":
      return `Against the computer${game.level ? ` (${LEVEL_NAMES[game.level]})` : ""}${as}.`;
    case "online":
      return `Online${as}.`;
    case "table":
      return "Two players at one screen.";
    case "imported":
      return "Imported.";
  }
}
