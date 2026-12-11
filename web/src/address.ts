/**
 * Sets each parameter given a value in this page's address and takes out each one given null,
 * keeping the rest, such as `?speed` and the hash. The history entry is replaced only on a change.
 */
export function setAddress(params: Record<string, string | null>): void {
  const address = new URL(location.href);
  for (const [name, value] of Object.entries(params)) {
    if (value === null) address.searchParams.delete(name);
    else address.searchParams.set(name, value);
  }
  // A parameter with no value is written bare, as `?arenas`, not `?arenas=`.
  address.search = address.searchParams.toString().replace(/=(?=&|$)/g, "");
  if (address.href !== location.href) history.replaceState(null, "", address);
}
