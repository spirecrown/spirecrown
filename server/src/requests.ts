// What the Worker's routes check of a request before they act on it, the rooms' and the
// accounts' alike.
import { addressOf } from "./limits";
import { status } from "./status";

/** A request's Origin, and whether it is this Worker's own. */
export interface Origin {
  origin: string;
  own: boolean;
}

/**
 * The request's Origin, if it is this Worker's own, whatever port it was served on, or one ORIGINS
 * names; null otherwise, and for a request with no Origin.
 */
export function allowedOrigin(request: Request, env: Env): Origin | null {
  const origin = request.headers.get("Origin");
  const allowed = env.ORIGINS.split(",")
    .map((each) => each.trim())
    .filter((each) => each !== "");
  if (origin === null) return null;
  const own = origin === new URL(request.url).origin;
  return own || allowed.includes(origin) ? { origin, own } : null;
}

/**
 * Whether the client is still within `limit`, a rate-limiting binding, counted by its address or
 * by `key`, such as an account.
 */
export async function withinLimit(
  limit: RateLimit,
  request: Request,
  key = addressOf(request),
): Promise<boolean> {
  const { success } = await limit.limit({ key });
  return success;
}

/**
 * A POST's JSON body as text, or the answer refusing it: 415 when it isn't JSON, and 413 over
 * `bytes`. A body sent without its length is read only until it passes `bytes`.
 */
export async function jsonBody(request: Request, bytes: number): Promise<string | Response> {
  const type = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") return status(415, "Expected application/json.");
  if (Number(request.headers.get("Content-Length") ?? 0) > bytes) return status(413);
  if (!request.body) return "";
  const decoder = new TextDecoder();
  let body = "";
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > bytes) return status(413);
    body += decoder.decode(chunk, { stream: true });
  }
  return body + decoder.decode();
}
