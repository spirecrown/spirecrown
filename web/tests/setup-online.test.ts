// @vitest-environment jsdom
//
// "A friend online" in the new-game dialog. The plan says what the choice does, not how the
// dialog reaches `createRoom`, so the tests go through the page: `createSetup` is called as it is
// today, the choice is made by its label, and Start is pressed. What `createRoom` does is seen in
// the page's `fetch`, and "opens the room's address" in the page's own address, which the plan
// has replaced with `history.replaceState`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberName } from "../src/account-link";
import { createSetup, loadSetup, NEEDS_CONNECTION, OFFLINE_ONLINE, saveSetup } from "../src/setup";
import type { Store } from "../src/storage";
import { isShown, polyfillDialogs, requestOf, showPage, shownText, words } from "./dom-helpers";
import { memory, ROOM } from "./helpers";

type Fetch = (...call: Parameters<typeof fetch>) => Promise<Response>;

/**
 * play.html's new-game dialog, wired and open, with a `fetch` that answers as the server does,
 * on a device that remembers what `storage` holds: no account, unless a test put one there.
 */
function openDialog({
  go = () => undefined,
  storage = memory(),
}: { go?: (address: string) => void; storage?: Store } = {}) {
  const fetcher = vi.fn<Fetch>(async () => Response.json({ room: ROOM }, { status: 201 }));
  vi.stubGlobal("fetch", fetcher);
  const dialog = document.querySelector<HTMLDialogElement>("dialog#setup");
  const form = dialog?.querySelector("form");
  if (!dialog || !form) throw new Error("play.html has no setup dialog");
  const started = vi.fn<Parameters<typeof createSetup>[2]>();
  createSetup(dialog, storage, started, { go }).open(false);
  // As a browser does for a form with method="dialog": submitting it closes the dialog, unless the
  // page cancelled the submit. Corrected in review: the stand-in closed it even then, and it now
  // listens after the page, so that it sees whether the page did.
  form.addEventListener("submit", (event) => {
    const cancelled = event.defaultPrevented;
    event.preventDefault();
    if (!cancelled) queueMicrotask(() => dialog.close());
  });

  /** Chooses the radio button or the option with these words, as a click on it would. */
  const choose = (label: string): void => {
    const option = [...form.querySelectorAll("option")].find((each) => words(each).includes(label));
    const select = option?.closest("select");
    if (option && select) {
      select.value = option.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    const named = [...form.querySelectorAll("label")].find((each) => words(each).includes(label));
    if (!(named?.control instanceof HTMLInputElement)) {
      throw new Error(`the dialog offers no "${label}"`);
    }
    named.control.click();
  };
  const start = () => form.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
  return { dialog, form, fetcher, choose, start, started };
}

/** Lets the dialog close and whatever it started run. */
function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  history.replaceState(null, "", "/play");
  showPage("play");
  polyfillDialogs();
});

afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

describe("setup: a friend online", () => {
  // Tests (row 2), setup: "choosing "A friend online" calls `createRoom` with the turn time and
  // opens the room's address." Decision, Long turns: "The room's creator picks Standard turns
  // ... or Long turns".
  it.each([
    ["Standard turns", "standard"],
    ["Long turns", "long"],
  ] as const)(
    'setup: choosing "A friend online" with %s creates a room with that turn time and opens its address',
    async (label, turnTime) => {
      const { fetcher, choose, start } = openDialog();
      choose("A friend online");
      choose(label);
      expect(fetcher).not.toHaveBeenCalled();

      start();
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
      const [call] = fetcher.mock.calls;
      if (!call) throw new Error("no request");
      const request = requestOf(call);
      expect(request.method).toBe("POST");
      expect(new URL(request.url).pathname).toBe("/api/rooms");
      expect(JSON.parse(await request.text())).toEqual({ turnTime });

      // What changes, play.ts: "after creating a room, replaces the address".
      await vi.waitFor(() => expect(new URLSearchParams(location.search).get("room")).toBe(ROOM));
      expect(location.pathname).toBe("/play");
    },
  );

  it.each(["The computer", "Another player here"])(
    'setup: choosing "%s" creates no room and leaves the address alone',
    async (label) => {
      const { fetcher, choose, start } = openDialog();
      choose("A friend online");
      choose(label);
      start();
      await settled();
      await settled();
      expect(fetcher).not.toHaveBeenCalled();
      expect(location.search).toBe("");
    },
  );

  // What changes, setup.ts: "the opponent choice gains "A friend online", with the turn-time
  // choice and the team builder's "Your team"".
  it('setup: with "A friend online" chosen, the first team is labelled "Your team"', () => {
    const { form, choose } = openDialog();
    choose("A friend online");
    const label = form.querySelector('label[for="first-team"]');
    if (!label) throw new Error("the first team has no label");
    expect(shownText(label)).toBe("Your team");
  });

  // Gap decided in the build: a room that can't be created brings the dialog back, saying why,
  // and the address is left alone.
  it("setup: when the room can't be created, the dialog opens again and says why", async () => {
    const { fetcher, choose, start } = openDialog();
    fetcher.mockImplementation(async () => new Response("Too many", { status: 429 }));
    choose("A friend online");
    start();
    const dialog = document.querySelector<HTMLDialogElement>("dialog#setup");
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(dialog?.open).toBe(true));
    const note = document.getElementById(dialog?.getAttribute("aria-describedby") ?? "");
    expect(note?.hidden).toBe(false);
    expect(shownText(note ?? document.body)).toContain("Too many games were started from here");
    expect(location.search).toBe("");
  });
});

// The reviews of the build, and the accessibility check (WCAG 2.2 AA).
describe("setup: what the reviews found", () => {
  /** The dialog as the page first opens it, with "A friend online" chosen last time. */
  function remembered(required: boolean) {
    const fetcher = vi.fn<Fetch>(async () => Response.json({ room: ROOM }, { status: 201 }));
    vi.stubGlobal("fetch", fetcher);
    const storage = memory();
    saveSetup(storage, { ...loadSetup(storage), opponent: "online" });
    const dialog = document.querySelector<HTMLDialogElement>("dialog#setup");
    const form = dialog?.querySelector("form");
    if (!dialog || !form) throw new Error("play.html has no setup dialog");
    const start = vi.fn();
    const setup = createSetup(dialog, storage, start);
    setup.open(required);
    form.addEventListener("submit", (event) => {
      const cancelled = event.defaultPrevented;
      event.preventDefault();
      if (!cancelled) queueMicrotask(() => dialog.close());
    });
    const press = () => form.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
    return { fetcher, dialog, form, start, setup, press };
  }

  // Review: Escape on the first dialog started the remembered choice, and created a room.
  it("setup: Escape on the first dialog with A friend online remembered creates no room", async () => {
    const { fetcher, dialog, start } = remembered(true);
    dialog.close();
    await settled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  // WCAG 4.1.3: nothing said the room was being created.
  it("setup: Start on A friend online keeps the dialog open, saying the game is being created, until the room is", async () => {
    const { fetcher, dialog, form, start, press } = remembered(true);
    let answer: (response: Response) => void = () => undefined;
    fetcher.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    press();
    await settled();
    expect(dialog.open).toBe(true);
    const startButton = form.querySelector('button[type="submit"]');
    expect(startButton?.getAttribute("aria-disabled")).toBe("true");
    expect(form.querySelector('[role="status"]')?.textContent).toBe("Creating your game…");
    // Pressed again while it waits, Start asks for no second room.
    press();
    await settled();
    expect(fetcher).toHaveBeenCalledOnce();

    answer(Response.json({ room: ROOM }, { status: 201 }));
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(dialog.open).toBe(false);
    expect(startButton?.getAttribute("aria-disabled")).toBe("false");
  });

  it("setup: a room that can't be created reopens the dialog, and Escape then goes back to the game behind it", async () => {
    const { fetcher, dialog, start, press } = remembered(true);
    fetcher.mockImplementation(async () => new Response("Too many", { status: 429 }));
    press();
    await vi.waitFor(() => expect(shownText(dialog)).toContain("Too many games"));
    expect(dialog.open).toBe(true);
    dialog.close();
    await settled();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
  });

  // Review: online play's code loaded only after the room was made, and its failure left the room.
  it("setup: online play that can't load reopens the dialog saying so, and makes no room", async () => {
    const fetcher = vi.fn<Fetch>(async () => Response.json({ room: ROOM }, { status: 201 }));
    vi.stubGlobal("fetch", fetcher);
    const storage = memory();
    saveSetup(storage, { ...loadSetup(storage), opponent: "online" });
    const dialog = document.querySelector<HTMLDialogElement>("dialog#setup");
    const start = vi.fn();
    if (!dialog) throw new Error("play.html has no setup dialog");
    const online = () => Promise.reject(new Error("Online play couldn't load."));
    createSetup(dialog, storage, start, { online }).open(true);
    dialog.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
    await vi.waitFor(() => expect(shownText(dialog)).toContain("Online play couldn't load."));
    expect(dialog.open).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it("setup: Escape while the room is being created starts no game when it arrives", async () => {
    const { fetcher, dialog, start, press } = remembered(false);
    let answer: (response: Response) => void = () => undefined;
    fetcher.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    press();
    await settled();
    dialog.close();
    answer(Response.json({ room: ROOM }, { status: 201 }));
    await settled();
    await settled();
    expect(start).not.toHaveBeenCalled();
    expect(location.search).toBe("");
  });

  // WCAG 2.4.3: the dialog opened with the focus on the first radio button, not the one chosen.
  it("setup: the dialog opens with the focus on the opponent chosen last time", () => {
    remembered(false);
    const focused = document.activeElement;
    expect(focused instanceof HTMLInputElement && focused.value).toBe("online");
  });

  // Review: creating a room dropped ?speed=30 from the address.
  it("setup: the room goes into the address beside what was there, such as ?speed", async () => {
    history.replaceState(null, "", "/play?speed=30");
    const { start, press } = remembered(false);
    press();
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    const query = new URLSearchParams(location.search);
    expect(query.get("room")).toBe(ROOM);
    expect(query.get("speed")).toBe("30");
  });
});

describe("setup: a friend's invite link", () => {
  const NOT_AN_INVITE =
    "That isn't a Spirecrown invite link. It looks like https://spirecrown.com/play?room=k7m2q9xr4t.";

  function pasteField(go: (address: string) => void) {
    const { form, choose, fetcher } = openDialog({ go });
    choose("A friend online");
    const label = [...form.querySelectorAll("label")].find(
      (each) => words(each) === "Their invite link",
    );
    const input = label?.control;
    const join = [...form.querySelectorAll("button")].find(
      (each) => words(each) === "Join their game",
    );
    if (!(input instanceof HTMLInputElement) || !join) throw new Error("no invite link field");
    const paste = (text: string) => {
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    return { form, choose, input, join, paste, fetcher };
  }

  it("setup: a pasted invite link joins its room", () => {
    const go = vi.fn();
    const { input, join, paste, fetcher } = pasteField(go);
    expect(input.closest("fieldset")?.disabled).toBe(false);
    expect(words(input.closest("fieldset")?.querySelector("legend") ?? input)).toBe(
      "Or join a friend's game",
    );
    paste(`https://spirecrown.com/play.html?room=${ROOM}`);
    join.click();
    expect(go).toHaveBeenCalledWith(`${location.origin}/play?room=${ROOM}`);

    // Enter in the field joins too, rather than starting a game of the player's own.
    paste(` ${ROOM} `);
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    input.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(go).toHaveBeenCalledTimes(2);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    expect(go).toHaveBeenCalledTimes(2);
    expect(fetcher).not.toHaveBeenCalled();
  });

  // Review: the field was type="url", so a bare room id, which it accepts, or anything else left in
  // it failed the form's validation, and the browser blocked Start for a game of the player's own.
  it("setup: whatever is left in the link field doesn't stop Start", async () => {
    const { form, paste, fetcher } = pasteField(() => undefined);
    for (const text of [ROOM, "not a link"]) {
      paste(text);
      expect(form.checkValidity(), text).toBe(true);
    }
    form.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
    await settled();
    expect(fetcher).toHaveBeenCalled();
  });

  it("setup: a pasted link that isn't an invite is explained", () => {
    const go = vi.fn();
    const { input, join, paste } = pasteField(go);
    paste("https://example.com/play.html?room=k7m2q9xr4t");
    join.click();
    expect(go).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(input);
    const error = document.getElementById(input.getAttribute("aria-describedby") ?? "");
    expect(error?.hidden).toBe(false);
    expect(error?.textContent).toBe(NOT_AN_INVITE);

    // Editing the link clears the error until the next try.
    paste("https://spirecrown.com/play.html?room=");
    expect(input.hasAttribute("aria-invalid")).toBe(false);
    expect(error?.hidden).toBe(true);
  });

  it("setup: the invite link field is offered only with A friend online", () => {
    const { input, choose } = pasteField(vi.fn());
    choose("The computer");
    expect(input.closest("fieldset")?.disabled).toBe(true);
  });
});

// Offline plan: "A friend online" while the device is offline, and an online game on the
// server's version.
describe("setup: offline and up to date", () => {
  /** Makes `navigator.onLine` say `online` and tells the page, as the browser does. */
  function goOnline(online: boolean): void {
    Object.defineProperty(navigator, "onLine", { value: online, configurable: true });
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  }

  afterEach(() => {
    delete (navigator as { onLine?: unknown }).onLine;
  });

  it("setup: offline, the online choice says it needs a connection, and Start says why it can't", async () => {
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    const { form, fetcher, choose, start } = openDialog();
    const needs = document.getElementById("needs-connection");
    expect(needs?.textContent).toBe(NEEDS_CONNECTION);
    const online = form.querySelector<HTMLInputElement>('input[value="online"]');
    expect(online?.getAttribute("aria-describedby")).toBe("needs-connection");

    choose("A friend online");
    start();
    await settled();
    const dialog = document.querySelector<HTMLDialogElement>("dialog#setup");
    expect(dialog?.open).toBe(true);
    const note = document.getElementById(dialog?.getAttribute("aria-describedby") ?? "");
    expect(note?.textContent).toBe(OFFLINE_ONLINE);
    expect(fetcher).not.toHaveBeenCalled();

    goOnline(true);
    expect(needs?.textContent).toBe("");
    goOnline(false);
    expect(needs?.textContent).toBe(NEEDS_CONNECTION);
  });

  /**
   * The dialog, open, with `latest` standing in for the page's update check and the takeover,
   * which `applies` or not, and Start pressed on "A friend online"; the server `answers` it.
   */
  function withLatest(
    ready: boolean,
    applies = true,
    answers = () => Response.json({ room: ROOM }, { status: 201 }),
  ) {
    const fetcher = vi.fn<Fetch>(async () => answers());
    vi.stubGlobal("fetch", fetcher);
    const dialog = document.querySelector<HTMLDialogElement>("dialog#setup");
    const form = dialog?.querySelector("form");
    if (!dialog || !form) throw new Error("play.html has no setup dialog");
    const latest = {
      ensureLatest: vi.fn(async () => ready),
      applyLatest: vi.fn<(win?: Window, to?: string) => Promise<boolean>>(async () => applies),
      reloadLatest: vi.fn<(win?: Window, to?: string) => Promise<void>>(async () => undefined),
    };
    const start = vi.fn();
    const storage = memory();
    saveSetup(storage, { ...loadSetup(storage), opponent: "online" });
    createSetup(dialog, storage, start, { latest }).open(false);
    form.addEventListener("submit", (event) => event.preventDefault());
    form.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
    return { fetcher, form, latest, start };
  }

  it("setup: Start online brings the page up to date first when a new version is ready", async () => {
    const { fetcher, form, latest, start } = withLatest(true);
    await vi.waitFor(() => expect(latest.applyLatest).toHaveBeenCalledOnce());
    expect(latest.applyLatest.mock.calls[0]?.[1]).toBe("/play?opponent=online&updated");
    expect(form.querySelector('[role="status"]')?.textContent).toBe(
      "Updating Spirecrown before your game…",
    );
    await settled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  // Review: the reload dropped the hash, and with it a team opened from a link and not saved.
  it("setup: the page brought up to date keeps the address's hash, which carries a linked team", async () => {
    history.replaceState(null, "", "/play.html#team=abc");
    const { latest } = withLatest(true);
    await vi.waitFor(() => expect(latest.applyLatest).toHaveBeenCalledOnce());
    expect(latest.applyLatest.mock.calls[0]?.[1]).toBe("/play?opponent=online&updated#team=abc");
  });

  // Review: a new version that didn't take over sent the page back to the dialog on the old one,
  // each time Start was pressed.
  it("setup: Start online creates the room on this version when the new one doesn't take over", async () => {
    const { fetcher, form, latest, start } = withLatest(true, false);
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(latest.applyLatest).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(form.querySelector('[role="status"]')?.textContent).toBe("");
  });

  // Review: a new version still on its way when the check gave up left the room refused, and the
  // dialog said to reload, which brought back this version from the cache.
  it("setup: a room refused as outdated reloads the page through the new version, back to the dialog", async () => {
    const { form, latest, start } = withLatest(
      false,
      true,
      () => new Response("out of date", { status: 410 }),
    );
    await vi.waitFor(() => expect(latest.reloadLatest).toHaveBeenCalledOnce());
    expect(latest.reloadLatest.mock.calls[0]?.[1]).toBe("/play?opponent=online&updated");
    expect(form.querySelector('[role="status"]')?.textContent).toBe(
      "Updating Spirecrown before your game…",
    );
    expect(document.querySelector("dialog#setup")?.hasAttribute("open")).toBe(true);
    expect(start).not.toHaveBeenCalled();
  });

  it("setup: Start online with nothing new creates the room as before", async () => {
    const { fetcher, latest, start } = withLatest(false);
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(latest.ensureLatest).toHaveBeenCalledOnce();
    expect(latest.applyLatest).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledOnce();
  });
});

// The daily games plan's test 40. The plan files it under setup.test.ts; it is here, beside the
// other tests of "A friend online", which share the dialog's stand-ins.
describe("setup: a daily game", () => {
  const LIMIT =
    "You're in 20 daily games, the most at once. Finish one, or call off one that hasn't begun, to start another.";

  // Review: the words wrote the limit by hand, apart from DAILY_GAMES.
  it("setup: the limit's words follow DAILY_GAMES", async () => {
    vi.resetModules();
    vi.doMock("@spirecrown/protocol/daily", () => ({ DAILY_GAMES: 5 }));
    const { DAILY_LIMIT_TEXT } = await import("../src/api");
    vi.doUnmock("@spirecrown/protocol/daily");
    // The dialog loads the API's code when it starts a daily game, which must not be this copy.
    vi.resetModules();
    expect(DAILY_LIMIT_TEXT).toBe(LIMIT.replace("20", "5"));
  });

  /** Whether each daily turn time's radio button is shown, One day a turn first. */
  function dailyShown(form: HTMLFormElement): boolean[] {
    return ["day", "three-days"].map((value) =>
      isShown(form.querySelector(`input[name="turn-time"][value="${value}"]`)),
    );
  }

  /** The dialog on a device that remembers keltz as signed in, with "A friend online" chosen. */
  function signedIn(answer: () => Response) {
    showPage("play");
    const storage = memory();
    rememberName(storage, "keltz");
    const opened = openDialog({ storage });
    opened.fetcher.mockImplementation(async () => answer());
    opened.choose("A friend online");
    return opened;
  }

  // Plan, test 40.
  it("new game: daily turn times are for signed-in players and start through /api/daily", async () => {
    const guest = openDialog();
    guest.choose("A friend online");
    expect(dailyShown(guest.form)).toEqual([false, false]);
    const note = guest.form.querySelector(".daily-sign-in");
    expect(isShown(note)).toBe(true);
    expect(shownText(note ?? document.body)).toBe(
      "Daily games, with a day or three days a turn, are for signed-in players. Sign in to play them.",
    );
    expect(note?.querySelector("a")?.getAttribute("href")).toBe("/account");

    const host = signedIn(() => Response.json({ room: ROOM, role: "host" }, { status: 201 }));
    expect(dailyShown(host.form)).toEqual([true, true]);
    expect(isShown(host.form.querySelector(".daily-sign-in"))).toBe(false);
    expect(shownText(host.form)).toContain("Three days a turn");
    host.choose("One day a turn");
    host.start();
    await vi.waitFor(() => expect(host.started).toHaveBeenCalledOnce());
    expect(host.fetcher).toHaveBeenCalledOnce();
    const [call] = host.fetcher.mock.calls;
    if (!call) throw new Error("no request");
    const request = requestOf(call);
    expect(request.method).toBe("POST");
    expect(new URL(request.url).pathname).toBe("/api/daily");
    expect(JSON.parse(await request.text())).toEqual({ turnTime: "day", arena: false });
    // The dialog hands the room to play.ts, which enters every room the dialog made as its host.
    expect(host.started.mock.calls[0]?.[0]).toMatchObject({
      opponent: "online",
      turnTimes: { online: "day" },
    });
    expect(host.started.mock.calls[0]?.[1]).toBe(ROOM);
    expect(new URLSearchParams(location.search).get("room")).toBe(ROOM);
    expect(host.dialog.open).toBe(false);

    history.replaceState(null, "", "/play");
    const full = signedIn(() => Response.json({ problem: "daily-limit" }, { status: 409 }));
    full.choose("One day a turn");
    full.start();
    await vi.waitFor(() => expect(shownText(full.dialog)).toContain(LIMIT));
    expect(full.fetcher).toHaveBeenCalledOnce();
    expect(full.dialog.open).toBe(true);
    expect(full.started).not.toHaveBeenCalled();
    expect(location.search).toBe("");
  });
});
