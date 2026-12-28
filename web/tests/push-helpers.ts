// A stand-in for the browser's side of notifications, for the tests of push.ts and of the account
// page: a service worker registration whose push manager subscribes and unsubscribes, the
// permission, and whether the page is an installed web app. It keeps what was asked of it, with
// the requests the stand-in server (fetch-helpers.ts) had been sent by then, so that a test can
// say which came first.
import { base64url, fromBase64url } from "@spirecrown/protocol/ids";
import { vi } from "vitest";
import { sent } from "./fetch-helpers";

/** The bytes of a key in base64url. */
function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  return fromBase64url(key) ?? new Uint8Array();
}

/** A server's public key as `GET /api/push` gives it: 65 bytes in base64url, the first 0x04. */
function serverKey(fill: number): string {
  return base64url(Uint8Array.of(4, ...new Uint8Array(64).fill(fill)));
}

/** The server's key, and the one it had before its owner changed it. */
export const KEY = serverKey(1);
export const OLD_KEY = serverKey(2);

/** The subscription the stand-in browser makes, as `PushSubscription.toJSON()` gives it. */
export const SUBSCRIPTION = {
  endpoint: "https://fcm.googleapis.com/fcm/send/x",
  expirationTime: null,
  keys: { p256dh: serverKey(3), auth: base64url(new Uint8Array(16).fill(4)) },
};

/** A key as `subscribe` may be given it: bytes, or the same in base64url. */
function bytesOf(key: string | BufferSource): Uint8Array<ArrayBuffer> {
  if (typeof key === "string") return keyBytes(key);
  const view = ArrayBuffer.isView(key)
    ? new Uint8Array(key.buffer, key.byteOffset, key.byteLength)
    : new Uint8Array(key);
  return Uint8Array.from(view);
}

export interface BrowserOptions {
  /** No `navigator.serviceWorker`: an old browser, or a page not served over HTTPS. */
  serviceWorker?: false;
  /** No Push API: no `PushManager`, and no `pushManager` on the registration. */
  push?: false;
  /** No `Notification`. */
  notification?: false;
  /** `navigator.standalone`, which only Safari on iPhone and iPad has. */
  standalone?: boolean;
  permission?: NotificationPermission;
  /** The server key of the subscription the browser already holds; none if absent. */
  subscribed?: string;
  /**
   * The registration `register` gives is still installing its first worker, as on a first visit,
   * so it has no active worker and can't subscribe.
   */
  installing?: true;
}

/** What the browser was asked, and the requests the server had been sent before it. */
interface Asked {
  what: "subscribe" | "unsubscribe";
  /** For `subscribe`: its options, the key as base64url whichever way it was given. */
  options?: { userVisibleOnly: boolean | undefined; applicationServerKey: string };
  requests: string[];
}

export function standInBrowser({
  serviceWorker,
  push,
  notification,
  standalone,
  permission = "default",
  subscribed,
  installing,
}: BrowserOptions = {}) {
  const asked: Asked[] = [];
  const requests = () => sent.map(({ key }) => key);
  const shown = { permission };

  function subscriptionWith(key: Uint8Array<ArrayBuffer>) {
    return {
      ...SUBSCRIPTION,
      options: { userVisibleOnly: true, applicationServerKey: key.buffer },
      toJSON: () => SUBSCRIPTION,
      unsubscribe: vi.fn(() => {
        asked.push({ what: "unsubscribe", requests: requests() });
        subscription = null;
        return Promise.resolve(true);
      }),
    };
  }
  let subscription = subscribed === undefined ? null : subscriptionWith(keyBytes(subscribed));

  const pushManager = {
    getSubscription: vi.fn(() => Promise.resolve(subscription)),
    subscribe: vi.fn((options: PushSubscriptionOptionsInit = {}) => {
      const key = bytesOf(options.applicationServerKey ?? "");
      asked.push({
        what: "subscribe",
        options: { userVisibleOnly: options.userVisibleOnly, applicationServerKey: base64url(key) },
        requests: requests(),
      });
      if (shown.permission === "denied") {
        return Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
      }
      // The browser's own prompt, allowed.
      shown.permission = "granted";
      subscription = subscriptionWith(key);
      return Promise.resolve(subscription);
    }),
  };
  const registration: { active: object | null } = {
    active: installing ? null : {},
    ...(push !== false && { pushManager }),
  };
  const worker = { register: vi.fn(() => Promise.resolve(registration)) };

  return {
    /** `navigator`, as much of it as notifications read. */
    navigator: {
      ...(serviceWorker !== false && { serviceWorker: worker }),
      ...(standalone !== undefined && { standalone }),
    },
    /** `Notification`, as much of it as notifications read; undefined in a browser without it. */
    Notification: notification === false ? undefined : shown,
    /** `PushManager`, which a browser with the Push API has as a global. */
    PushManager: push === false ? undefined : function PushManager() {},
    worker,
    registration,
    pushManager,
    asked,
    /** Whether the browser holds a subscription now. */
    get subscribed(): boolean {
      return subscription !== null;
    },
  };
}

export type StandInBrowser = ReturnType<typeof standInBrowser>;

/** Puts this in the window under this name, or with nothing takes the name away. */
export function setGlobal(name: string, value: unknown): void {
  if (value === undefined) Reflect.deleteProperty(globalThis, name);
  else Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

function setOnNavigator(name: string, value: unknown): void {
  if (value === undefined) Reflect.deleteProperty(navigator, name);
  else Object.defineProperty(navigator, name, { configurable: true, value });
}

/**
 * Makes this the window's browser: its `PushManager` and `Notification` as globals, and its
 * service worker and `standalone` on the window's own `navigator`. With no browser, the window is
 * jsdom's again, which has none of them.
 */
export function enterBrowser(browser?: StandInBrowser): void {
  setGlobal("PushManager", browser?.PushManager);
  setGlobal("Notification", browser?.Notification);
  setOnNavigator("serviceWorker", browser?.navigator.serviceWorker);
  setOnNavigator("standalone", browser?.navigator.standalone);
}
