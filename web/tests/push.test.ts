// @vitest-environment jsdom
//
// Notifications on this device (web/src/push.ts): whether they can be, are, or are not on, and
// turning them on and off, against a stand-in browser (push-helpers.ts), a storage that keeps what
// it is given, and the real API calls over the stand-in server (fetch-helpers.ts). Each test names
// the test of the notifications plan it is. Where the plan leaves a detail open, the tests fix
// this much:
//   - push.ts is given its browser the way sync.ts is: `createPush({ navigator, Notification,
//     storage, api })` answers the plan's five functions, and the registration `startPush` keeps
//     is that device's. `Notification` is undefined in a browser without it, and `api` is
//     `{ subscribePush, unsubscribePush }`.
//   - A browser with the Push API has `PushManager` as a global and `pushManager` on its
//     registration, and one without has neither, so that either tells.
//   - `key` is the server's key in base64url as `GET /api/push` gave it, and null in `pushState`
//     and `refreshPush` when the server answered `push-off`.
//   - `turnOn` and `turnOff` answer as the API calls do: `{ ok: true }`, or `{ ok: false,
//     problem }`, where the problem may also be `dismissed` or `denied`.
import { afterEach, describe, expect, it } from "vitest";
import { subscribePush, unsubscribePush } from "../src/api";
import { createPush, PUSH_KEY } from "../src/push";
import { answer, refused, sent, standInServer } from "./fetch-helpers";
import { memory } from "./helpers";
import { KEY, OLD_KEY, setGlobal, standInBrowser, SUBSCRIPTION } from "./push-helpers";
import type { StandInBrowser } from "./push-helpers";

/** keltz's WebAuthn user handle, and another account's. */
const USER = "a2VsdHo";
const OTHER = "bWlyYQ";
const POST = "POST /api/push";
const DELETE = "DELETE /api/push";

/**
 * Notifications on a device with this browser, whose page has loaded, unless it has `started`
 * nothing yet, and its storage: holding the account that turned them on, if one is given.
 */
function deviceWith(browser: StandInBrowser, turnedOnBy?: string, { started = true } = {}) {
  const storage = memory();
  if (turnedOnBy) storage.setItem(PUSH_KEY, turnedOnBy);
  // Only the global is the window's: the rest of the browser is handed over.
  setGlobal("PushManager", browser.PushManager);
  const push = createPush({
    navigator: browser.navigator,
    Notification: browser.Notification,
    storage,
    api: { subscribePush, unsubscribePush },
  });
  if (started) push.startPush();
  return { push, storage };
}

standInServer();

afterEach(() => {
  setGlobal("PushManager", undefined);
});

describe("notifications", () => {
  // Plan, test 32.
  it("notifications: the state follows the browser, the server, and the account", async () => {
    const state = (browser: StandInBrowser, key: string | null = KEY, turnedOnBy?: string) =>
      deviceWith(browser, turnedOnBy).push.pushState({ userId: USER, key });

    expect(await state(standInBrowser({ push: false }))).toBe("unsupported");
    expect(await state(standInBrowser({ serviceWorker: false }))).toBe("unsupported");
    expect(await state(standInBrowser({ notification: false }))).toBe("unsupported");
    expect(await state(standInBrowser({ push: false, standalone: false }))).toBe("home-screen");
    expect(await state(standInBrowser(), null)).toBe("off-server");
    expect(await state(standInBrowser({ permission: "denied" }))).toBe("denied");
    expect(await state(standInBrowser())).toBe("off");
    expect(await state(standInBrowser({ subscribed: KEY }), KEY, USER)).toBe("on");

    // In the plan's order: the browser before the server, and the server before the permission.
    expect(await state(standInBrowser({ push: false }), null)).toBe("unsupported");
    expect(await state(standInBrowser({ permission: "denied" }), null)).toBe("off-server");
    // The installed web app on an iPhone has the Push API, and `standalone` true.
    expect(await state(standInBrowser({ standalone: true }))).toBe("off");
  });

  // Plan, test 33.
  it("notifications: a subscription another account turned on, or made with an old key, is dropped", async () => {
    const shared = standInBrowser({ subscribed: KEY });
    const other = deviceWith(shared, OTHER);
    expect(await other.push.pushState({ userId: USER, key: KEY })).toBe("off");
    expect(shared.subscribed).toBe(false);
    expect(other.storage.getItem(PUSH_KEY)).toBeNull();

    const old = standInBrowser({ subscribed: OLD_KEY });
    const renewed = deviceWith(old, USER);
    expect(await renewed.push.pushState({ userId: USER, key: KEY })).toBe("renew");
    expect(old.subscribed).toBe(false);
    expect(renewed.storage.getItem(PUSH_KEY)).toBeNull();
    // Asked again, the device is simply off.
    expect(await renewed.push.pushState({ userId: USER, key: KEY })).toBe("off");
  });

  // Plan, test 34.
  it("notifications: turning on subscribes first, then posts, then remembers the account", async () => {
    const browser = standInBrowser();
    const { push, storage } = deviceWith(browser);
    expect(browser.worker.register.mock.calls).toEqual([["/sw.js", { scope: "/" }]]);
    answer(POST, { status: 204 });

    expect(await push.turnOn(USER, KEY)).toMatchObject({ ok: true });
    expect(browser.asked).toEqual([
      {
        what: "subscribe",
        options: { userVisibleOnly: true, applicationServerKey: KEY },
        requests: [],
      },
    ]);
    expect(sent).toMatchObject([{ key: POST, body: SUBSCRIPTION }]);
    expect(storage.getItem(PUSH_KEY)).toBe(USER);
    expect(await push.pushState({ userId: USER, key: KEY })).toBe("on");
  });

  // Plan, test 35.
  it("notifications: a refused post unsubscribes again and says why", async () => {
    const browser = standInBrowser();
    const { push, storage } = deviceWith(browser);
    answer(POST, refused(400, "push-service"));
    expect(await push.turnOn(USER, KEY)).toMatchObject({ ok: false, problem: "push-service" });
    expect(browser.asked.map(({ what }) => what)).toEqual(["subscribe", "unsubscribe"]);
    expect(browser.subscribed).toBe(false);
    expect(storage.getItem(PUSH_KEY)).toBeNull();

    // The player closed the browser's prompt, which leaves the permission as it was.
    const prompt = () => Promise.reject(new DOMException("Dismissed", "NotAllowedError"));
    const dismissing = standInBrowser();
    dismissing.pushManager.subscribe.mockImplementation(prompt);
    const dismissed = deviceWith(dismissing);
    expect(await dismissed.push.turnOn(USER, KEY)).toMatchObject({
      ok: false,
      problem: "dismissed",
    });
    expect(dismissed.storage.getItem(PUSH_KEY)).toBeNull();

    // The player pressed Block.
    const blocking = standInBrowser();
    blocking.pushManager.subscribe.mockImplementation(() => {
      if (blocking.Notification) blocking.Notification.permission = "denied";
      return prompt();
    });
    expect(await deviceWith(blocking).push.turnOn(USER, KEY)).toMatchObject({
      ok: false,
      problem: "denied",
    });
    expect(sent.map(({ key }) => key)).toEqual([POST]);
  });

  // Plan, test 36.
  it("notifications: turning off unsubscribes, tells the server, and forgets, even offline", async () => {
    const browser = standInBrowser({ subscribed: KEY });
    const { push, storage } = deviceWith(browser, USER);
    answer(DELETE, "offline");
    expect(await push.turnOff()).toMatchObject({ ok: true });
    expect(browser.subscribed).toBe(false);
    expect(sent.map(({ key }) => key)).toEqual([DELETE]);
    expect(storage.getItem(PUSH_KEY)).toBeNull();
    expect(await push.pushState({ userId: USER, key: KEY })).toBe("off");
  });

  // Plan, "What the player sees": the worker couldn't be registered, or the browser refused for
  // another reason than the prompt.
  it("notifications: a worker that couldn't be set up says so, and the next visit posts again", async () => {
    const unregistered = standInBrowser();
    unregistered.worker.register.mockImplementation(() => Promise.reject(new TypeError("no")));
    expect(await deviceWith(unregistered).push.turnOn(USER, KEY)).toMatchObject({
      ok: false,
      problem: "worker",
    });
    expect(await deviceWith(unregistered).push.pushState({ userId: USER, key: KEY })).toBe("off");

    const aborted = standInBrowser();
    aborted.pushManager.subscribe.mockImplementation(() =>
      Promise.reject(new DOMException("No push service", "AbortError")),
    );
    expect(await deviceWith(aborted).push.turnOn(USER, KEY)).toMatchObject({
      ok: false,
      problem: "worker",
    });
    expect(sent).toEqual([]);

    // refreshPush posts the subscription the browser holds, and nothing without one.
    answer(POST, { status: 204 });
    await deviceWith(standInBrowser()).push.refreshPush();
    await deviceWith(standInBrowser({ subscribed: KEY }), USER).push.refreshPush();
    expect(sent).toMatchObject([{ key: POST, body: SUBSCRIPTION }]);

    // Review: a post that fails says why, so the page doesn't call them on.
    answer(POST, "offline");
    expect(
      await deviceWith(standInBrowser({ subscribed: KEY }), USER).push.refreshPush(),
    ).toMatchObject({ ok: false, problem: "network" });
  });

  // Review: a press soon after the first visit, while the worker still installs, can't subscribe,
  // and waiting for the worker would outlast the press, or never end where its install fails.
  it("notifications: a press while the worker installs says so at once, and asks nothing", async () => {
    const browser = standInBrowser({ installing: true });
    const { push, storage } = deviceWith(browser);
    expect(await push.turnOn(USER, KEY)).toMatchObject({ ok: false, problem: "installing" });
    expect(browser.asked).toEqual([]);
    expect(sent).toEqual([]);
    expect(storage.getItem(PUSH_KEY)).toBeNull();
  });

  // Review: as the sign-in ends, the server's copy goes with it, so only the browser's is ended.
  it("notifications: leaving ends what an account turned on here, even before the page started", async () => {
    const browser = standInBrowser({ subscribed: KEY });
    const { push, storage } = deviceWith(browser, USER);
    await push.leave();
    expect(browser.subscribed).toBe(false);
    expect(storage.getItem(PUSH_KEY)).toBeNull();

    // A closed account's page, or a sign-out before the section is shown, registers the worker.
    const early = standInBrowser({ subscribed: KEY });
    await deviceWith(early, USER, { started: false }).push.leave();
    expect(early.subscribed).toBe(false);

    // Where no account turned them on, nothing is registered or ended.
    const untouched = standInBrowser({ subscribed: KEY });
    await deviceWith(untouched, undefined, { started: false }).push.leave();
    expect(untouched.worker.register).not.toHaveBeenCalled();
    expect(untouched.subscribed).toBe(true);
    expect(sent).toEqual([]);
  });
});
