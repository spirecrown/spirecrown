// A stand-in server for the pages' tests: `fetch` answers each "METHOD path" from a queue the test
// sets, the last answer again and again, and records every request it was sent.
import { afterEach, beforeEach, expect, vi } from "vitest";
import { PROTOCOL_VERSION } from "@spirecrown/protocol/version";

export type Reply = { status: number; body?: unknown } | "offline" | (() => Promise<Reply>);

const replies = new Map<string, Reply[]>();
/** Each request sent; `keepalive` only on one sent to outlive its page. */
export const sent: { key: string; body: unknown; keepalive?: true }[] = [];

/** The server answers "METHOD path" with these, one a request, the last again and again. */
export function answer(key: string, ...queue: Reply[]): void {
  replies.set(key, queue);
}

export const ok = (body: unknown = {}) => ({ status: 200, body });
export const refused = (status: number, problem: string, extra = {}) => ({
  status,
  body: { problem, ...extra },
});

async function reply(key: string): Promise<{ status: number; body?: unknown }> {
  const queue = replies.get(key) ?? [];
  let next = (queue.length > 1 ? queue.shift() : queue[0]) ?? refused(404, "none");
  while (typeof next === "function") next = await next();
  if (next === "offline") throw new TypeError("Failed to fetch");
  return next;
}

/** A promise the test settles by hand, as for an answer that is slow to come. */
export function waiting<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve: (value: T) => resolve(value) };
}

/** Lets every answer and ceremony that is ready run, and what they started. */
export function settle(): Promise<void> {
  return new Promise((done) => setTimeout(done, 0));
}

/** Puts the stand-in in place of `fetch` for each test of the file, emptied. */
export function standInServer(): void {
  beforeEach(() => {
    replies.clear();
    sent.length = 0;
    vi.stubGlobal("fetch", async (address: URL, init: RequestInit = {}) => {
      // Every request is to the API, at the protocol's version; the key leaves the version out.
      expect(address.searchParams.get("v")).toBe(String(PROTOCOL_VERSION));
      const query = new URLSearchParams(address.search);
      query.delete("v");
      const key = `${init.method ?? "GET"} ${address.pathname}${query.size > 0 ? `?${query}` : ""}`;
      sent.push({
        key,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
        ...(init.keepalive && { keepalive: true as const }),
      });
      const { status, body } = await reply(key);
      return {
        status,
        ok: status < 300,
        json: () =>
          body === undefined ? Promise.reject(new SyntaxError()) : Promise.resolve(body),
      };
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
}
