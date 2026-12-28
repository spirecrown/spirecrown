// The transactional outbox's relay, which a room and a tournament share: what an object keeps in
// its own storage is sent on to a store outside it, D1 or another object, until the two match.
import { RETRY_MS } from "./limits";
import { logError } from "./log";
import type { Where } from "./log";
import { alarmBy } from "./sockets";

/** Sets the object's alarm RETRY_MS from now, unless one is due sooner, to try a write again. */
export function retryLater(storage: DurableObjectStorage): Promise<void> {
  return alarmBy(storage, Date.now() + RETRY_MS);
}

/** Whether the store whose last write is kept under `key` has yet to get `value`. */
export async function owed(
  storage: DurableObjectStorage,
  key: string,
  value: unknown,
): Promise<boolean> {
  const written = (await storage.get(key)) ?? null;
  return JSON.stringify(value) !== JSON.stringify(written);
}

/**
 * Until what the store last got, kept under `key`, matches the value `current` reads from the
 * object's state, writes it and keeps it. Each round reads both again, so a change made while a
 * write was on its way is sent too. A failed write is logged as `where`'s and tried again RETRY_MS
 * later. `current` gives null once the state is gone, which leaves nothing to send. Whether the
 * store is up to date.
 */
export async function relay<S, T>(
  where: Where,
  storage: DurableObjectStorage,
  key: string,
  current: () => Promise<{ state: S; value: T | null } | null>,
  write: (state: S, value: T | null) => Promise<void>,
): Promise<boolean> {
  for (;;) {
    const read = await current();
    if (!read) return true;
    if (!(await owed(storage, key, read.value))) return true;
    try {
      await write(read.state, read.value);
    } catch (error) {
      logError(where, error);
      await retryLater(storage);
      return false;
    }
    await storage.put(key, read.value);
  }
}
