// Notifications on this device: whether they can be, are, or are not on, and turning them on and
// off. It is given `navigator`, `Notification`, the storage, and the API calls, so the tests can
// stand them in. The service worker, /sw.js, shows what the server sends (push-worker.ts).
import { fromBase64url } from "@spirecrown/protocol/ids";
import type { Problem, subscribePush, unsubscribePush } from "./api";
import { registerWorker } from "./offline";
import type { SiteStore } from "./storage";

/** Which account turned notifications on in this browser: its WebAuthn user handle. */
export const PUSH_KEY = "spirecrown.push";

export type PushState =
  /** No service worker, Push API, or notifications in this browser. */
  | "unsupported"
  /** Safari on iPhone or iPad, outside the Home Screen app, where push isn't offered. */
  | "home-screen"
  /** The server has no key, so it sends nothing. */
  | "off-server"
  | "denied"
  | "on"
  | "off"
  /** Off, because the server's key changed since this device turned them on. */
  | "renew";

/**
 * What stops notifications turning on: the server, the prompt dismissed or blocked, the worker
 * missing, or still installing.
 */
export type PushProblem = Problem | "dismissed" | "denied" | "worker" | "installing";

export type Switched = { ok: true } | { ok: false; problem: PushProblem };

/** As much of a push subscription as this reads. */
interface Subscription {
  options: { applicationServerKey: ArrayBuffer | null };
  toJSON(): PushSubscriptionJSON;
  unsubscribe(): Promise<boolean>;
}

/** A service worker registration; it has no `pushManager` where the browser has no Push API. */
interface Registration {
  /** The worker in charge, which subscribing needs; null until the first one is active. */
  active: object | null;
  pushManager?: {
    getSubscription(): Promise<Subscription | null>;
    subscribe(options: PushSubscriptionOptionsInit): Promise<Subscription>;
  };
}

export interface PushBrowser {
  navigator: {
    serviceWorker?: {
      register(url: string, options: RegistrationOptions): Promise<Registration>;
    };
    /** Only Safari on iPhone and iPad has it: false outside the Home Screen app. */
    standalone?: boolean;
  };
  Notification: { readonly permission: NotificationPermission } | undefined;
  storage: SiteStore;
  api: { subscribePush: typeof subscribePush; unsubscribePush: typeof unsubscribePush };
}

export function createPush({ navigator, Notification, storage, api }: PushBrowser) {
  const worker = navigator.serviceWorker;
  const supported = worker !== undefined && "PushManager" in globalThis && !!Notification;
  /** The registration of /sw.js, once asked for; null where it couldn't be made. */
  let registration: Promise<Registration | null> | null = null;

  function start(): void {
    if (worker && supported) {
      registration ??= registerWorker(worker);
    }
  }

  async function held(): Promise<Subscription | null> {
    const manager = (await registration)?.pushManager;
    return (await manager?.getSubscription().catch(() => null)) ?? null;
  }

  /** Ends the subscription in the browser, if there is one, and forgets the account. */
  async function drop(subscription: Subscription | null): Promise<void> {
    await subscription?.unsubscribe().catch(() => false);
    storage.removeItem(PUSH_KEY);
  }

  return {
    /** Whether this browser can receive notifications at all. */
    supported,

    /** Registers /sw.js, when the page loads, so that a press only has to subscribe. */
    startPush: start,

    /**
     * Where notifications stand for this account, `userId`, with the server's `key`, null when it
     * has none. A subscription another account turned on, or one made with another key, is
     * dropped: off, or `renew` when only the key changed.
     */
    async pushState({ userId, key }: { userId: string; key: string | null }): Promise<PushState> {
      if (!supported) return navigator.standalone === false ? "home-screen" : "unsupported";
      if (key === null) return "off-server";
      if (Notification?.permission === "denied") return "denied";
      const subscription = await held();
      if (!subscription) return "off";
      const mine = storage.getItem(PUSH_KEY) === userId;
      const server = subscription.options.applicationServerKey;
      const current =
        server !== null && new Uint8Array(server).join() === fromBase64url(key)?.join();
      if (mine && current) return "on";
      await drop(subscription);
      return mine ? "renew" : "off";
    },

    /**
     * Subscribes first, as the browser asks of a button's press, then keeps the subscription with
     * the sign-in and remembers the account. A post the server refuses ends the subscription again.
     */
    async turnOn(userId: string, key: string): Promise<Switched> {
      const found = await registration;
      const manager = found?.pushManager;
      if (!manager) return { ok: false, problem: "worker" };
      // Only an active worker can subscribe. A first visit's is still saving the offline copy, and
      // waiting for it would outlast the press the browser asks for, or never end where it fails.
      if (!found.active) return { ok: false, problem: "installing" };
      let subscription: Subscription;
      try {
        subscription = await manager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: fromBase64url(key) ?? key,
        });
      } catch (error) {
        if ((error as Error).name !== "NotAllowedError") return { ok: false, problem: "worker" };
        // Closing the prompt leaves the permission as it was; blocking changes it.
        const asked = Notification?.permission === "default";
        return { ok: false, problem: asked ? "dismissed" : "denied" };
      }
      const posted = await api.subscribePush(subscription.toJSON());
      if (!posted.ok) {
        await drop(subscription);
        return posted;
      }
      storage.setItem(PUSH_KEY, userId);
      return { ok: true };
    },

    /**
     * Ends the subscription, tells the server, and forgets the account. The server's answer
     * doesn't matter: a dead endpoint is removed at the next notice.
     */
    async turnOff(): Promise<Switched> {
      await drop(await held());
      await api.unsubscribePush();
      return { ok: true };
    },

    /**
     * Ends the subscription an account turned on in this browser, if one did, and forgets the
     * account, as its sign-in ends; the server's copy goes with the sign-in.
     */
    async leave(): Promise<void> {
      if (storage.getItem(PUSH_KEY) === null) return;
      start();
      await drop(await held());
    },

    /**
     * Posts the subscription again, which marks it seen, and binds it to a new sign-in; with no
     * subscription there is nothing to post.
     */
    async refreshPush(): Promise<Switched> {
      const subscription = await held();
      return subscription ? api.subscribePush(subscription.toJSON()) : { ok: true };
    },
  };
}

export type Push = ReturnType<typeof createPush>;
