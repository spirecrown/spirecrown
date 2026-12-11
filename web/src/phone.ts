// The phone apps' own plugin (crates/spirecrown-phone), the one way the page reaches native code:
// notifications on the player's turn, the screen kept on, and the system's share sheet. Tauri's
// page API is loaded only inside a phone app, so the site's pages never carry it.
import type { PushSender, PushTarget } from "@spirecrown/protocol";
import { onPhone, shell } from "./site";
import type { Shell } from "./site";

/** Tauri's `invoke`, injected in tests. */
export type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

/** Whether the app may notify: `unavailable` where the phone has no push service at all. */
export type NotificationState = "granted" | "denied" | "prompt" | "unavailable";

export interface Phone {
  /** The service this phone's notifications go through. */
  sender: PushSender;
  notificationState(): Promise<NotificationState>;
  /** Asks the system, and gives the state after the player's answer. */
  requestNotifications(): Promise<NotificationState>;
  /** This app's address with its push service, which the room is given. */
  notificationTarget(): Promise<PushTarget>;
  /** Opens the app's notification settings, where a refusal is undone. */
  openSettings(): Promise<void>;
  keepAwake(on: boolean): Promise<void>;
  share(shared: { text: string; url: string }): Promise<void>;
}

const tauriInvoke: Invoke = async (command, args) => {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke(command, args);
};

/** The phone plugin's commands in a phone app, or null anywhere else. */
export function phone(invoke: Invoke = tauriInvoke, where: Shell = shell()): Phone | null {
  if (!onPhone(where)) return null;
  const call = <T>(command: string, args?: Record<string, unknown>) =>
    invoke(`plugin:phone|${command}`, args) as Promise<T>;
  return {
    sender: where === "ios" ? "apns" : "fcm",
    notificationState: () => call("notification_state"),
    requestNotifications: () => call("request_notifications"),
    notificationTarget: () => call("notification_target"),
    openSettings: () => call("open_settings"),
    keepAwake: (on) => call("keep_awake", { on }),
    share: ({ text, url }) => call("share", { text, url }),
  };
}
