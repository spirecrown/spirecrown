// The service worker's notifications: each push shown, a click taken to its game, and a changed
// subscription posted again. Every push shows a notification, even one that can't be read, since
// WebKit ends a subscription whose pushes show nothing.
import { noticeTopic, noticeWords, readNotice, UNREAD } from "@spirecrown/protocol/notices";
import type { PushNotice } from "@spirecrown/protocol/notices";
import { tournamentPath } from "@spirecrown/protocol/tournament-words";
import { pushKey, subscribePush } from "./api";
import { byClock } from "./clock";
import { cleanPath, gamePath, playPath } from "./site";

/** An event the worker may ask the browser to stay awake for. */
interface Waiting {
  waitUntil(work: Promise<unknown>): void;
}

interface PushEvent extends Waiting {
  data: { text(): string } | null;
}

interface ClickEvent extends Waiting {
  notification: { close(): void; data: { path: string } };
}

/** Firefox's carries neither subscription, and the specification lets either be null. */
interface ChangeEvent extends Waiting {
  oldSubscription?: { options: PushSubscriptionOptions } | null;
  newSubscription?: Made | null;
}

/** As much of a subscription as the worker posts. */
interface Made {
  toJSON(): PushSubscriptionJSON;
}

/** The parts of `ServiceWorkerGlobalScope` the notifications use. */
export interface PushScope {
  location: { href: string };
  registration: {
    showNotification(
      title: string,
      options: NotificationOptions & { renotify?: boolean },
    ): Promise<void>;
    pushManager: { subscribe(options: PushSubscriptionOptionsInit): Promise<Made> };
  };
  clients: {
    matchAll(options: {
      type: "window";
      includeUncontrolled: boolean;
    }): Promise<readonly { url: string; focus(): Promise<unknown> }[]>;
    openWindow(url: string): Promise<unknown>;
  };
  addEventListener(type: "push", listener: (event: PushEvent) => void): void;
  addEventListener(type: "notificationclick", listener: (event: ClickEvent) => void): void;
  addEventListener(type: "pushsubscriptionchange", listener: (event: ChangeEvent) => void): void;
}

/**
 * The subscription that takes a changed one's place: the browser's own, or else one made with the
 * old subscription's key or, where the event doesn't carry it, the server's; null without a key.
 */
async function renewed(scope: PushScope, event: ChangeEvent): Promise<Made | null> {
  if (event.newSubscription) return event.newSubscription;
  const old = event.oldSubscription?.options.applicationServerKey;
  const read = old ? null : await pushKey();
  const applicationServerKey = old ?? (read?.ok ? read.data.key : null);
  if (!applicationServerKey) return null;
  return scope.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
}

/** The page a notice opens: an end's archive page, a start's tournament, otherwise its room. */
function noticePath(notice: PushNotice): string {
  if (notice.kind === "over") return gamePath(notice.game);
  if (notice.kind === "started") return tournamentPath(notice.tournament);
  return playPath("room", notice.room);
}

/** Shows each push, takes each click to its game, and posts a changed subscription again. */
export function receivePush(scope: PushScope, clock: (at: number) => string = byClock): void {
  scope.addEventListener("push", (event) => {
    const notice = readNotice(event.data?.text() ?? "");
    const { title, body } = notice ? noticeWords(notice, clock) : UNREAD;
    // A tag puts a game's or a tournament's newer notice in place of its older; `renotify` needs one.
    const tagged = notice ? { tag: noticeTopic(notice), renotify: true } : {};
    const path = notice ? noticePath(notice) : "/play";
    event.waitUntil(
      scope.registration.showNotification(title, {
        body,
        ...tagged,
        requireInteraction: true,
        icon: "/apple-touch-icon.png",
        lang: "en",
        dir: "ltr",
        data: { path },
      }),
    );
  });

  scope.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const wanted = new URL(event.notification.data.path, scope.location.href);
    const room = (url: URL) => url.searchParams.get("room");
    event.waitUntil(
      scope.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
        const open = windows.find(({ url }) => {
          const at = new URL(url);
          return cleanPath(at) === cleanPath(wanted) && room(at) === room(wanted);
        });
        return open ? open.focus() : scope.clients.openWindow(event.notification.data.path);
      }),
    );
  });

  // Firefox moves a subscription to a new endpoint now and then.
  scope.addEventListener("pushsubscriptionchange", (event) => {
    event.waitUntil(renewed(scope, event).then((made) => made && subscribePush(made.toJSON())));
  });
}
