/**
 * Returns a function that makes a value the first time it is called, and gives the same one after.
 * For the Intl formatters: the first one made holds up a slow phone, so a page that never writes a
 * date or a list makes none.
 */
export function lazily<T>(make: () => T): () => T {
  let made: { value: T } | undefined;
  return () => (made ??= { value: make() }).value;
}
