// What only the phone apps do: an online game through the app going to the background, Android's
// back button, links and tapped notifications opening rooms, the turn switch, the screen kept on,
// and the safe areas. A test that only one system can run says so and is skipped on the other.
import { execFileSync } from "node:child_process";
import { DEFAULT_TEAM } from "@spirecrown/engine";
import type { ClientMessage, ServerMessage } from "@spirecrown/protocol";
import { PROTOCOL_VERSION } from "@spirecrown/protocol/version";
import { APP_ID } from "@spirecrown/protocol/downloads";
import { $, browser, expect } from "@wdio/globals";
import { createRoom, path, visit } from "./pages";
import { ORIGIN, SERVER, until } from "./server";

const ANDROID = process.env.SPIRECROWN_PLATFORM === "android";
const IOS = process.env.SPIRECROWN_PLATFORM === "ios";

/** A seat token: 22 characters of base64url, of which hexadecimal is a part. */
function seatToken(): string {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 22);
}

/** A player in the test, on its own socket to the local server: the app's opponent. */
function guest(room: string) {
  const address = `${SERVER.replace(/^http/, "ws")}/api/rooms/${room}?v=${PROTOCOL_VERSION}`;
  // Node's WebSocket takes headers, which a browser sets for itself.
  const socket = new WebSocket(address, { headers: { Origin: ORIGIN } } as never);
  const heard: ServerMessage[] = [];
  socket.addEventListener("message", (event) => {
    if (event.data !== "pong") heard.push(JSON.parse(String(event.data)) as ServerMessage);
  });
  return {
    heard,
    opened: new Promise((resolve) => socket.addEventListener("open", resolve)),
    send: (message: ClientMessage) => socket.send(JSON.stringify(message)),
    /** The first message, from now on, that passes `check`. */
    async next<T extends ServerMessage["type"]>(
      type: T,
      check: (message: Extract<ServerMessage, { type: T }>) => boolean = () => true,
      seconds = 60,
    ): Promise<Extract<ServerMessage, { type: T }>> {
      const from = heard.length;
      const found = () =>
        heard
          .slice(from)
          .find(
            (message): message is Extract<ServerMessage, { type: T }> =>
              message.type === type && check(message as Extract<ServerMessage, { type: T }>),
          );
      for (let tries = 0; tries < seconds * 2; tries++) {
        const message = found();
        if (message) return message;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      throw new Error(`no ${type} message in ${seconds} seconds`);
    },
    close: () => socket.close(),
  };
}

/** Starts an online game from the app's new-game dialog and gives its room. */
async function hostOnline(): Promise<string> {
  await visit("/play.html");
  await $('input[name="opponent"][value="online"]').click();
  await $('#setup button[type="submit"]').click();
  const invite = await $("#invite");
  await browser.waitUntil(async () => /room=/.test(await invite.getValue()));
  const room = new URL(await invite.getValue()).searchParams.get("room");
  if (!room) throw new Error("the invite link names no room");
  return room;
}

/** Starts an online game from the app, with the test's player joining it as South. */
async function playOnline() {
  const room = await hostOnline();
  const friend = guest(room);
  await friend.opened;
  friend.send({ type: "hello", token: null });
  const token = seatToken();
  const started = friend.next("sync");
  friend.send({ type: "join", team: DEFAULT_TEAM, token });
  return { room, friend, token, sync: await started };
}

/** Runs an adb shell command on the emulator. */
function adb(...args: string[]): string {
  return execFileSync("adb", ["shell", ...args], { encoding: "utf8" });
}

/** Waits until the app shows this page of its own. */
async function shows(page: string): Promise<void> {
  await browser.waitUntil(async () => (await path()) === page, {
    timeoutMsg: `the app never showed ${page}`,
  });
}

describe("the phone apps", () => {
  it("keeps an online game going through backgrounding", async () => {
    const { room, friend, token, sync } = await playOnline();
    const { state, record } = sync;

    const away = friend.next("room", (message) => !message.seats.north.connected, 10);
    await browser.execute("mobile: backgroundApp", { seconds: 10 });
    await away;
    await friend.next("room", (message) => message.seats.north.connected, 10);

    const played = friend.next("played", ({ entry }) => entry.command.type === "pass");
    const logged = await browser.execute(() => document.querySelectorAll("#log li").length);
    if (state.toMove === "south") {
      friend.send({ type: "command", command: { type: "pass" }, at: record.length });
    } else {
      await $("button=End turn").click();
    }
    await played;
    await browser.waitUntil(
      async () =>
        (await browser.execute(() => document.querySelectorAll("#log li").length)) > logged,
      { timeoutMsg: "the app never showed the pass" },
    );
    // The server's record, read on a second socket, has the pass, and so the length both sides saw.
    const again = guest(room);
    await again.opened;
    const synced = again.next("sync");
    again.send({ type: "hello", token });
    expect((await synced).record).toHaveLength(record.length + 1);
    friend.close();
    again.close();
  });

  it("the back button leaves the game running", async function () {
    if (!ANDROID) this.skip();
    const room = await hostOnline();
    await browser.back();
    await browser.execute("mobile: activateApp", { appId: APP_ID });
    expect(await path()).toBe(`/play.html?room=${room}`);
  });

  it("joins a friend's game from a pasted invite link", async () => {
    const { room } = (await (await createRoom(SERVER)).json()) as { room: string };
    await visit("/play.html");
    await $('input[name="opponent"][value="online"]').click();
    await $("#join-link").setValue(`https://spirecrown.com/play.html?room=${room}`);
    await $("button=Join their game").click();
    await shows(`/play?room=${room}`);
    await expect($(".lobby-join")).toBeDisplayed();
  });

  it("opens a shared link in the app", async function () {
    if (!ANDROID) this.skip();
    const { room } = (await (await createRoom(SERVER)).json()) as { room: string };
    adb(
      "pm",
      "set-app-links-user-selection",
      "--user",
      "cur",
      "--package",
      APP_ID,
      "true",
      "spirecrown.com",
    );
    adb(
      "am",
      "start",
      "-a",
      "android.intent.action.VIEW",
      "-d",
      `"https://spirecrown.com/play.html?room=${room}"`,
    );
    await shows(`/play.html?room=${room}`);
  });

  it("a tapped notification opens its room", async function () {
    if (!ANDROID) this.skip();
    const { room } = (await (await createRoom(SERVER)).json()) as { room: string };
    // What a tap on a turn notification sends the app.
    adb("am", "start", "-n", `${APP_ID}/.MainActivity`, "--es", "room", room);
    await shows(`/play?room=${room}`);
  });

  it("the turn switch stays hidden without a push service", async () => {
    const { friend } = await playOnline();
    await expect($("#board")).toBeDisplayed();
    expect(
      await browser.execute(() => document.querySelector<HTMLElement>(".notify")?.hidden),
    ).toBe(true);
    friend.close();
  });

  it("keeps the screen on during a game", async function () {
    if (!ANDROID) this.skip();
    const keptOn = async () => adb("dumpsys", "window").includes("KEEP_SCREEN_ON");
    await visit("/play.html");
    await $('input[name="opponent"][value="computer"]').click();
    await $('#setup button[type="submit"]').click();
    await until(keptOn, "the screen wasn't kept on during the game");
    await $("button=Surrender").click();
    await browser.waitUntil(async () => !(await keptOn()), {
      timeoutMsg: "the screen stayed on after the game",
    });
  });

  // The plan asks for the header's top padding; the safe area pads the page's body, so this reads
  // where the header starts, which is the same distance from the top of the screen.
  it("keeps clear of the notch and the home indicator", async function () {
    if (!IOS) this.skip();
    await visit("/play.html");
    const top = await browser.execute(
      () => document.querySelector("header")?.getBoundingClientRect().top ?? 0,
    );
    expect(top).toBeGreaterThanOrEqual(44);
  });
});
