// JSON posted to the game's own server: the request every page's POST makes, and a small body
// sent even as the page closes, which needs no answer.
import { apiAddress } from "./address";

/** A request's options that post `body` as JSON. */
export function jsonPost(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

/**
 * Posts `body` as JSON to the API's `path`, at the protocol's version; one that can't be sent is
 * dropped, and must not become an error itself.
 */
export function postQuietly(path: string, body: unknown): void {
  fetch(apiAddress(path), { ...jsonPost(body), keepalive: true }).catch(() => {
    // Dropped: the page goes on without it.
  });
}
