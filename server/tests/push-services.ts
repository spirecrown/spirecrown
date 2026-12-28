// The push services, stood in for the tests in workerd: `fetch` is spied on, and a request to
// fcm.googleapis.com is kept and answered 201, or as a test says; the Worker and its Durable
// Objects share the tests' globals. What was sent is read as its browser reads it
// (web-push-helpers.ts).
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { readNotice } from "@spirecrown/protocol/notices";
import type { PushNotice } from "@spirecrown/protocol/notices";
import { topicOf } from "../src/web-push";
import { request } from "./clients";
import { newBrowser, readAsBrowser, subscriptionOf } from "./web-push-helpers";
import type { Browser } from "./web-push-helpers";

const SECOND = 1000;
const PUSH_HOST = "fcm.googleapis.com";
export const CHROME = `https://${PUSH_HOST}/fcm/send/`;

/** A request a push service was sent. */
export interface Push {
  url: string;
  headers: Headers;
  body: Uint8Array<ArrayBuffer>;
}

/** Each request sent to a push service, and what the service answers by endpoint: 201 if unsaid. */
export const pushes: Push[] = [];
export const answers = new Map<
  string,
  (signal?: AbortSignal | null) => Response | Promise<Response>
>();

/** Stands the push services in for each test of the file, emptied. */
export function standInPushServices(): void {
  beforeEach(() => {
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const sent = new Request(input, init);
      if (new URL(sent.url).hostname !== PUSH_HOST) return real(sent);
      pushes.push({
        url: sent.url,
        headers: sent.headers,
        body: new Uint8Array(await sent.arrayBuffer()),
      });
      return answers.get(sent.url)?.(init?.signal) ?? new Response(null, { status: 201 });
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    pushes.length = 0;
    answers.clear();
  });
}

/** Posts a subscription with this session, and gives the answer. */
export function subscribe(
  cookie: string | null,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return request("/api/push", { cookie, body, headers });
}

export interface Device {
  browser: Browser;
  endpoint: string;
}

/** A browser signed in with this session that turned notifications on, at the endpoint named. */
export async function device(cookie: string, name: string | number): Promise<Device> {
  const browser = await newBrowser();
  const endpoint = `${CHROME}${name}`;
  expect((await subscribe(cookie, subscriptionOf(browser, endpoint))).status).toBe(204);
  return { browser, endpoint };
}

/** The notice in a push, as the service worker of the browser it was sent to reads it. */
export async function noticeIn(
  push: Push | undefined,
  { browser }: Device,
): Promise<PushNotice | null> {
  if (!push) throw new Error("no push was sent");
  return readNotice(await readAsBrowser(push.body, browser));
}

/** The `Topic` a push about this room carries, with the test server's key. */
export function topic(room: string): Promise<string> {
  return topicOf(room, JSON.parse(env.VAPID_KEY ?? "") as JsonWebKey);
}

/** Waits until the push services have been sent this many requests. */
export function sentPushes(count: number): Promise<void> {
  return vi.waitFor(() => expect(pushes).toHaveLength(count), { timeout: 5 * SECOND });
}
