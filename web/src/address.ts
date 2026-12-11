import { PROTOCOL_VERSION } from "@spirecrown/protocol/version";
import { siteOrigin } from "./site";

/**
 * An address of the game server's API, as a URL to change: on this page's origin, or the site's in
 * the app, and at the protocol's version, which the server checks.
 */
export function apiAddress(path: string): URL {
  const address = new URL(path, siteOrigin());
  address.searchParams.set("v", String(PROTOCOL_VERSION));
  return address;
}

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
