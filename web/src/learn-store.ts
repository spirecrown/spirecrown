import type { Store } from "./storage";

/** What this device has done with the lessons. */
export interface Learning {
  /** The lessons have been offered once, or one has been begun. */
  offered: boolean;
  /** The ids of the lessons finished, in the order they were. */
  done: string[];
}

/** The `localStorage` key. */
export const LEARN_KEY = "spirecrown.learn";

/** The lessons' progress on this device: nothing done and not offered when none can be read. */
export function loadLearning(storage: Pick<Storage, "getItem">): Learning {
  try {
    const { offered, done } = (JSON.parse(storage.getItem(LEARN_KEY) ?? "{}") ?? {}) as Record<
      string,
      unknown
    >;
    return {
      offered: offered === true,
      done: Array.isArray(done) ? done.filter((id): id is string => typeof id === "string") : [],
    };
  } catch {
    return { offered: false, done: [] };
  }
}

function change(storage: Store, update: (learning: Learning) => Learning): void {
  try {
    storage.setItem(LEARN_KEY, JSON.stringify(update(loadLearning(storage))));
  } catch {
    // Storage full or blocked: the marks last for this visit at most.
  }
}

export function markOffered(storage: Store): void {
  change(storage, (learning) => ({ ...learning, offered: true }));
}

export function markDone(storage: Store, id: string): void {
  change(storage, ({ offered, done }) => ({
    offered,
    done: done.includes(id) ? done : [...done, id],
  }));
}
