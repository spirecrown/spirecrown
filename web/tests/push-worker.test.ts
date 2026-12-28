// The service worker's notifications (web/src/push-worker.ts), against a stand-in for the
// worker's scope that keeps its listeners, the notifications it shows, and its windows. Each test
// names the test of the notifications plan it is. The plan writes its example room as ABCDEFGHJK,
// which readNotice refuses, since room ids are lowercase; the tests use the same letters in
// lowercase. Test 31, on the built /sw.js, is in e2e/offline.spec.ts, which reads the build.
import { describe, expect, it, vi } from "vitest";
import type { PushNotice } from "@spirecrown/protocol/notices";
import { receivePush } from "../src/push-worker";
import type { PushScope } from "../src/push-worker";
import { answer, ok, refused, sent, settle, standInServer, waiting } from "./fetch-helpers";

const ROOM = "abcdefghjk";
const PATH = `/play?room=${ROOM}`;
const TURN: PushNotice = {
  kind: "turn",
  room: ROOM,
  opponent: "mira",
  deadline: Date.UTC(2026, 11, 10, 14, 32),
};

/** A window of the site, as the worker's `clients` lists it. */
function windowAt(url: string) {
  return { url, focus: vi.fn(() => Promise.resolve()) };
}

/**
 * A stand-in for the worker's scope: the listeners it was given, by event, its registration's
 * `showNotification` and `pushManager`, and its `clients`, which are these windows.
 */
function standInScope(windows: ReturnType<typeof windowAt>[] = []) {
  const listeners = new Map<string, (event: object) => void>();
  const made = {
    endpoint: "https://fcm.googleapis.com/fcm/send/new",
    expirationTime: null,
    keys: { p256dh: "p".repeat(87), auth: "a".repeat(22) },
  };
  const scope = {
    location: new URL("https://spirecrown.com/sw.js"),
    addEventListener: (type: string, listener: (event: object) => void) =>
      void listeners.set(type, listener),
    registration: {
      showNotification: vi.fn<(title: string, options?: NotificationOptions) => Promise<void>>(() =>
        Promise.resolve(),
      ),
      pushManager: { subscribe: vi.fn(() => Promise.resolve({ toJSON: () => made })) },
    },
    clients: {
      matchAll: vi.fn(() => Promise.resolve(windows)),
      openWindow: vi.fn(() => Promise.resolve(null)),
    },
  };
  return {
    scope,
    listeners,
    /** The subscription `subscribe` gives, as JSON. */
    made,
    /** Sends the worker this event, and waits for all it asked the browser to wait for. */
    async dispatch(type: string, event: object): Promise<void> {
      const waited: Promise<unknown>[] = [];
      listeners.get(type)?.({ ...event, waitUntil: (work: Promise<unknown>) => waited.push(work) });
      await Promise.all(waited);
    },
  };
}

type StandIn = ReturnType<typeof standInScope>;

/**
 * The scope with the worker's listeners added, on a device whose clock reads 14:32. The worker's
 * `location` is also its global, which the API calls read for the site's address.
 */
function worker(windows?: ReturnType<typeof windowAt>[]): StandIn {
  const standIn = standInScope(windows);
  vi.stubGlobal("location", standIn.scope.location);
  receivePush(standIn.scope as unknown as PushScope, () => "14:32");
  return standIn;
}

/** A push with this payload, or with none. */
function push(text?: string) {
  return { data: text === undefined ? null : { text: () => text } };
}

/** A click on a notification that keeps this path. */
function click(path: string) {
  return { notification: { close: vi.fn(), data: { path } } };
}

standInServer();

describe("service worker", () => {
  // Plan, test 27.
  it("service worker: a push shows the notice's words, tagged by its room, and keeps its path", async () => {
    const { scope, dispatch } = worker();
    const shown = waiting<undefined>();
    scope.registration.showNotification.mockReturnValue(shown.promise);
    let done = false;
    const dispatched = dispatch("push", push(JSON.stringify(TURN))).then(() => (done = true));
    await settle();
    expect(scope.registration.showNotification.mock.calls).toEqual([
      [
        "Your turn against mira",
        {
          body: "Give a command by 14:32, or you surrender the game.",
          tag: ROOM,
          renotify: true,
          requireInteraction: true,
          icon: "/apple-touch-icon.png",
          lang: "en",
          dir: "ltr",
          data: { path: PATH },
        },
      ],
    ]);
    // The browser is kept waiting until the notification is shown.
    expect(done).toBe(false);
    shown.resolve(undefined);
    await dispatched;
    expect(done).toBe(true);
  });

  // Plan, test 28. WebKit ends a subscription whose pushes show nothing.
  it("service worker: an unreadable push still shows a notification", async () => {
    for (const unread of [push(), push("not json")]) {
      const { scope, dispatch } = worker();
      await dispatch("push", unread);
      expect(scope.registration.showNotification).toHaveBeenCalledTimes(1);
      const [title, options] = scope.registration.showNotification.mock.calls[0] ?? [];
      expect(title).toBe("Spirecrown");
      expect(options).toMatchObject({
        body: "Something happened in one of your games.",
        requireInteraction: true,
        data: { path: "/play" },
      });
      // With no room there is no tag, and `renotify` without one is a TypeError.
      expect(options?.tag).toBeUndefined();
      expect((options as { renotify?: boolean }).renotify).toBeFalsy();
    }
  });

  // Plan, test 29.
  it("service worker: a click closes the notification and goes to its game", async () => {
    const there = windowAt(`https://spirecrown.com/play?room=${ROOM}&speed=2`);
    const elsewhere = windowAt("https://spirecrown.com/play?room=zzzzzzzzzz");
    const open = worker([elsewhere, there]);
    const first = click(PATH);
    await open.dispatch("notificationclick", first);
    expect(first.notification.close).toHaveBeenCalledTimes(1);
    expect(open.scope.clients.matchAll).toHaveBeenCalledWith({
      type: "window",
      includeUncontrolled: true,
    });
    expect(there.focus).toHaveBeenCalledTimes(1);
    expect(elsewhere.focus).not.toHaveBeenCalled();
    expect(open.scope.clients.openWindow).not.toHaveBeenCalled();

    const other = windowAt("https://spirecrown.com/play?room=zzzzzzzzzz");
    const closed = worker([other]);
    const second = click(PATH);
    await closed.dispatch("notificationclick", second);
    expect(second.notification.close).toHaveBeenCalledTimes(1);
    expect(other.focus).not.toHaveBeenCalled();
    expect(closed.scope.clients.openWindow.mock.calls).toEqual([[PATH]]);

    // Review: a window opened at /play.html, the page's address before clean addresses, is the
    // same game.
    const served = windowAt(`https://spirecrown.com/play.html?room=${ROOM}`);
    const plain = worker([served]);
    await plain.dispatch("notificationclick", click(PATH));
    expect(served.focus).toHaveBeenCalledTimes(1);
    expect(plain.scope.clients.openWindow).not.toHaveBeenCalled();
  });

  // Daily games plan, test 34. A daily game's notices are tagged by its room, as a turn's is, so
  // that each takes the place of the one before it.
  it("service worker: a reminder, a joined game, and an end show their words and open their page", async () => {
    const game = "k7m2q9xr4t";
    /** What the worker shows for this notice: the title, and the options. */
    const shownFor = async (notice: object) => {
      const { scope, dispatch } = worker();
      await dispatch("push", push(JSON.stringify(notice)));
      expect(scope.registration.showNotification).toHaveBeenCalledTimes(1);
      const [title, options] = scope.registration.showNotification.mock.calls[0] ?? [];
      return { title, options };
    };

    const hurry = await shownFor({ ...TURN, kind: "hurry" });
    expect(hurry.title).toBe("Time is almost up against mira");
    expect(hurry.options).toMatchObject({
      body: "Give a command by 14:32, or you surrender the game.",
      tag: ROOM,
      data: { path: PATH },
    });

    const begun = await shownFor({ ...TURN, kind: "begun" });
    expect(begun.title).toBe("mira joined your game");
    expect(begun.options).toMatchObject({
      body: "mira moves first. You'll be told when it's your turn.",
      tag: ROOM,
      data: { path: PATH },
    });

    const won = { kind: "over", room: ROOM, opponent: "mira", game, outcome: "won" };
    const over = await shownFor(won);
    expect(over.title).toBe("You won against mira");
    expect(over.options).toMatchObject({
      body: "Your daily game is over. Open it to see how it ended.",
      tag: ROOM,
      data: { path: `/g/${game}` },
    });

    const { scope, dispatch } = worker([windowAt(`https://spirecrown.com${PATH}`)]);
    const pressed = click((over.options?.data as { path: string }).path);
    await dispatch("notificationclick", pressed);
    expect(pressed.notification.close).toHaveBeenCalledTimes(1);
    expect(scope.clients.openWindow.mock.calls).toEqual([[`/g/${game}`]]);
  });

  // Plan, test 30.
  it("service worker: a changed subscription is made again and posted", async () => {
    const { scope, made, dispatch } = worker();
    const key = Uint8Array.of(4, 1, 2, 3).buffer;
    answer("POST /api/push", { status: 204 });
    await dispatch("pushsubscriptionchange", {
      oldSubscription: { options: { applicationServerKey: key, userVisibleOnly: true } },
      newSubscription: null,
    });
    expect(scope.registration.pushManager.subscribe.mock.calls).toEqual([
      [{ userVisibleOnly: true, applicationServerKey: key }],
    ]);
    expect(sent).toMatchObject([{ key: "POST /api/push", body: made }]);
  });

  // Review: Firefox's event carries neither subscription, and one may carry only the new one.
  it("service worker: a changed subscription is posted whatever the event carries", async () => {
    const changed = worker();
    const given = {
      toJSON: () => ({ ...changed.made, endpoint: `${changed.made.endpoint}/given` }),
    };
    answer("POST /api/push", { status: 204 });
    await changed.dispatch("pushsubscriptionchange", { newSubscription: given });
    expect(changed.scope.registration.pushManager.subscribe).not.toHaveBeenCalled();
    expect(sent).toMatchObject([{ key: "POST /api/push", body: given.toJSON() }]);

    // With no old subscription, it subscribes with the server's key.
    sent.length = 0;
    const bare = worker();
    answer("GET /api/push", ok({ key: "BAEC" }));
    answer("POST /api/push", { status: 204 });
    await bare.dispatch("pushsubscriptionchange", {});
    expect(bare.scope.registration.pushManager.subscribe.mock.calls).toEqual([
      [{ userVisibleOnly: true, applicationServerKey: "BAEC" }],
    ]);
    expect(sent).toMatchObject([
      { key: "GET /api/push" },
      { key: "POST /api/push", body: bare.made },
    ]);

    // A server with no key leaves nothing to subscribe with.
    sent.length = 0;
    const keyless = worker();
    answer("GET /api/push", refused(503, "push-off"));
    await keyless.dispatch("pushsubscriptionchange", { oldSubscription: null });
    expect(keyless.scope.registration.pushManager.subscribe).not.toHaveBeenCalled();
    expect(sent.map(({ key }) => key)).toEqual(["GET /api/push"]);
  });
});
