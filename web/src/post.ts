// A small JSON body for the game's own server, sent even as the page closes; the page needs no
// answer.
import { apiAddress } from "./address";

/**
 * Posts `body` as JSON to the API's `path`, at the protocol's version; one that can't be sent is
 * dropped, and must not become an error itself.
 */
export function postQuietly(path: string, body: unknown): void {
  fetch(apiAddress(path), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    keepalive: true,
  }).catch(() => {
    // Dropped: the page goes on without it.
  });
}
