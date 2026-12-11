/** The part of `localStorage` the page uses. */
export type Store = Pick<Storage, "getItem" | "setItem">;

/** The page's storage as siteStorage gives it, which can also forget a key. */
export type SiteStore = Store & Pick<Storage, "removeItem">;

/** The stand-ins siteStorage made, which keep nothing past the visit. */
const standIns = new WeakSet<Store>();

/**
 * The page's storage, or a stand-in that forgets on reload when the browser blocks site data:
 * reading `localStorage` then throws.
 */
export function siteStorage(read: () => SiteStore = () => localStorage): SiteStore {
  try {
    return read();
  } catch {
    const items = new Map<string, string>();
    const standIn: SiteStore = {
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => void items.set(key, value),
      removeItem: (key) => void items.delete(key),
    };
    standIns.add(standIn);
    return standIn;
  }
}

/** Whether what is stored outlasts the visit: false for siteStorage's stand-in. */
export function lasts(storage: Store): boolean {
  return !standIns.has(storage);
}
