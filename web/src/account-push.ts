// The account page's Notifications section: where notifications stand on this device, and the
// switch that turns them on and off. The page loads it once it offers the section, to a signed-in
// player on the site, so a first visit, and the apps, which notify through their own push, don't.
import { PROBLEMS, pushKey, subscribePush, unsubscribePush } from "./api";
import type { Problem } from "./api";
import { announce, find, setText } from "./dom";
import { createPush } from "./push";
import type { PushProblem, PushState } from "./push";
import type { SiteStore } from "./storage";

const TURN_ON = "Turn on notifications on this device";
const TURN_OFF = "Turn off notifications on this device";

/** Where notifications stand on this device, as the section's status line says it. */
const PUSH_WORDS: Record<PushState, string> = {
  unsupported: "This browser can't receive notifications from Spirecrown.",
  "home-screen":
    "On iPhone and iPad, Spirecrown can notify you only when it's opened from your Home Screen. In Safari, tap Share, then Add to Home Screen, then open Spirecrown there and turn notifications on.",
  "off-server": PROBLEMS["push-off"],
  denied:
    "Notifications are blocked for Spirecrown in this browser's settings. Allow them there, then reload this page.",
  on: "On for this device.",
  off: "Off on this device.",
  renew:
    "Notifications were turned off when Spirecrown's notification key changed. Turn them on again to keep getting them.",
};

/** Why notifications didn't turn on: the server's problems, and the browser's. */
const PUSH_PROBLEMS: Record<PushProblem, string> = {
  ...PROBLEMS,
  dismissed: "Notifications weren't turned on. Press the button to be asked again.",
  denied: PUSH_WORDS.denied,
  worker: "Notifications couldn't be set up in this browser. Reload the page to try again.",
  installing: "This browser is still saving Spirecrown for offline play. Try again in a moment.",
};

/** What the account page lends this part: its one request at a time, its problems, its storage. */
export interface Page {
  act(run: () => Promise<void>): () => void;
  failed(problem: Problem): void;
  storage: SiteStore;
}

/** Wires the section, and answers what the page asks of it as an account is shown and leaves. */
export function createNotifications(section: HTMLElement, { act, failed, storage }: Page) {
  const heading = find<HTMLElement>(section, "#notifications-heading");
  const status = find(section, ".notifications-state");
  const toggle = find<HTMLButtonElement>(section, ".notifications-switch");
  const push = createPush({
    navigator,
    Notification: "Notification" in globalThis ? globalThis.Notification : undefined,
    storage,
    api: { subscribePush, unsubscribePush },
  });
  /** The account shown, and the server's key for notifications, once the section is shown. */
  let userId: string | null = null;
  let serverKey: string | null = null;
  let on = false;

  /** The switch names what pressing it does; with no state that it can change, it is hidden. */
  function showSwitch(state: PushState): void {
    on = state === "on";
    toggle.hidden = !["on", "off", "renew"].includes(state);
    setText(toggle, on ? TURN_OFF : TURN_ON);
  }

  // The press subscribes first, as browsers ask; the focus stays on the switch as its words change.
  toggle.addEventListener(
    "click",
    act(async () => {
      if (userId === null) return;
      if (on) {
        await push.turnOff();
        showSwitch("off");
        return announce(status, "Notifications are off for this device.");
      }
      const turned = await push.turnOn(userId, serverKey ?? "");
      if (!turned.ok && turned.problem === "signed-out") return failed(turned.problem);
      // Blocked at the prompt, the switch can do nothing more until the page is reloaded, so it
      // goes, and the focus moves to the section's heading.
      if (!turned.ok && turned.problem === "denied") {
        showSwitch("denied");
        heading.focus();
      }
      if (!turned.ok) return announce(status, PUSH_PROBLEMS[turned.problem]);
      showSwitch("on");
      announce(status, "Notifications are on for this device.");
    }),
  );

  return {
    /**
     * Registers the service worker and reads the server's key before any press, so that a press
     * only subscribes, then says where notifications stand; a browser that can't receive them
     * asks the server nothing. Where they are on for this account, the subscription is posted
     * again, which keeps it with this sign-in; where that post fails, the section says why and
     * offers to turn them on, which posts it again.
     */
    async show(shown: string): Promise<void> {
      userId = shown;
      push.startPush();
      const read = push.supported ? await pushKey() : null;
      serverKey = read?.ok ? read.data.key : null;
      const state = await push.pushState({ userId, key: serverKey });
      setText(
        status,
        read && !read.ok && state === "off-server" ? PROBLEMS[read.problem] : PUSH_WORDS[state],
      );
      showSwitch(state);
      if (!on) return;
      const refreshed = await push.refreshPush();
      if (refreshed.ok) return;
      showSwitch("off");
      setText(status, PUSH_PROBLEMS[refreshed.problem]);
    },

    /** Ends this browser's notifications, once the sign-in or the account they were for is gone. */
    leave: push.leave,
  };
}

export type Notifications = ReturnType<typeof createNotifications>;
