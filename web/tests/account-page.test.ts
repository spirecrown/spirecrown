// @vitest-environment jsdom
//
// The account page, account.html wired by showAccount. `fetch` is a stand-in server that answers
// each "METHOD path" from a queue the test sets (the last answer repeats), and the browser's
// passkey ceremonies are SimpleWebAuthn's two calls, mocked. The tests find things as a reader
// would: a button by its words, a field's error by the line its aria-describedby names.
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountData, GameHistory, Notice, PushNotice, Standing } from "@spirecrown/protocol";
import type { AccountView } from "../src/account-api";
import { PROBLEMS } from "../src/account-api";
import { ACCOUNT_KEY } from "../src/account-link";
import { showAccount } from "../src/account-page";
// Loaded up front, as a browser holds it after its first sign-in, so that the page's lazy import of
// it is done by the time a test settles.
import "../src/account-standing";
import { saveToken } from "../src/seats";
import { SETTINGS_KEY } from "../src/settings";
import type { SiteStore } from "../src/storage";
import { LEDGER_KEY } from "../src/sync";
import { loadTeams, saveTeams } from "../src/team-store";
import type { SavedTeam } from "../src/team-store";
import { ENDED, listing } from "./archive-helpers";
import {
  button,
  CONTACT,
  isShown,
  loadSheets,
  polyfillDialogs,
  shown,
  shownText,
  showPage,
  text,
} from "./dom-helpers";
import { answer, ok, refused, sent, settle, standInServer, waiting } from "./fetch-helpers";
import type { Reply } from "./fetch-helpers";
import { CHANGES, memory, ROOM, START } from "./helpers";
import { enterBrowser, KEY, OLD_KEY, standInBrowser, SUBSCRIPTION } from "./push-helpers";
import type { BrowserOptions, StandInBrowser } from "./push-helpers";
import { account, item, itemsOf, NEST, requests, RUSH, SYNC, WALL } from "./sync-helpers";

vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: vi.fn(() => true),
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

const DAY_9 = Date.UTC(2026, 11, 9, 12);
const DAY_10 = Date.UTC(2026, 11, 10, 12);
const CODES = Array.from({ length: 10 }, (_v, each) => `7KQ2-MXW9-PD3R-T8BN-4HCA-ZE6${each}`);
const CHALLENGE = "c".repeat(43);
const GAMES = "GET /api/account/games";
const DATA_WORDS =
  "Download your account's data as a JSON file you can read or take elsewhere: your name, passkeys, sign-ins, your notification devices, teams, settings, your games, your daily games, your tournament results, the tournaments you created, the moderators' notices, and the reports you've sent.";
const OPTIONS = ok({ challenge: CHALLENGE, options: { challenge: "x", rp: { id: "localhost" } } });

function view(passkeys = 1, change: Partial<AccountView> = {}): AccountView {
  const keys = [
    { id: "p1", addedAt: DAY_9, usedAt: DAY_9, synced: true },
    { id: "p2", addedAt: DAY_10, usedAt: null, synced: false },
  ];
  return {
    name: "keltz",
    userId: "a2VsdHo",
    createdAt: DAY_9,
    passkeys: keys.slice(0, passkeys),
    codesLeft: 10,
    fresh: true,
    standing: { closed: false, mutedUntil: null, renameDue: false, moderator: false, notices: [] },
    ...change,
  };
}

async function press(words: string): Promise<void> {
  const found = button(words);
  if (!found) throw new Error(`no shown button reads ${words}`);
  found.click();
  await settle();
}

function type(selector: string, value: string): void {
  const input = field(selector);
  input.value = value;
  input.dispatchEvent(new Event("input"));
}

/**
 * Puts a name in the field as autofill would, with no keystroke, so that no half-second name check
 * is left to fire in a later test.
 */
function fill(selector: string, value: string): void {
  field(selector).value = value;
}

function field(selector: string): HTMLInputElement {
  const found = document.querySelector<HTMLInputElement>(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
}

function status(): string {
  return text(".account-status");
}

/** The error line beside the field, which its aria-describedby names. */
function errorOf(selector: string): string {
  const ids = field(selector).getAttribute("aria-describedby")?.split(" ") ?? [];
  return ids
    .map((id) => text(`#${id}`))
    .join(" ")
    .trim();
}

function heading(selector: string): Element | null {
  return document.querySelector(`${selector} h2`);
}

/** account.html, wired, after the server answered who is signed in. */
async function open({
  signedIn = null as AccountView | null,
  search = "",
  storage = memory() as SiteStore,
  loadStanding = undefined as Parameters<typeof showAccount>[3],
  loadSync = undefined as Parameters<typeof showAccount>[4],
} = {}) {
  showPage("account");
  polyfillDialogs();
  answer("GET /api/account", signedIn ? ok(signedIn) : refused(401, "signed-out"));
  await showAccount(document, storage, { hostname: "localhost", search }, loadStanding, loadSync);
  return storage;
}

/**
 * Stands in for the browser's saving of a file: the link pressed, and the blob it pointed at.
 * `restore` gives the links their own click back.
 */
function downloads() {
  let blob: Blob | undefined;
  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: (made: Blob) => ((blob = made), "blob:saved"),
      revokeObjectURL: vi.fn(),
    }),
  );
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockReturnValue(undefined);
  return {
    link: () => click.mock.contexts.at(-1) as HTMLAnchorElement | undefined,
    text: async () => (await blob?.text()) ?? "",
    restore: () => click.mockRestore(),
  };
}

/**
 * Signs up as keltz with the terms ticked, the server claiming `claimed` seats in play and keeping
 * `kept` finished games.
 */
async function signUp(claimed = 0, kept = 0): Promise<void> {
  answer("POST /api/sign-up/options", OPTIONS);
  answer("POST /api/sign-up", {
    status: 201,
    body: { name: "keltz", codes: CODES, claimed, kept },
  });
  vi.mocked(startRegistration).mockResolvedValue({ id: "made" } as never);
  await makeAccount();
}

/** Presses Make an account as keltz with the terms ticked. */
async function makeAccount(): Promise<void> {
  fill("#name", "keltz");
  field("#terms").checked = true;
  await press("Make an account with a passkey");
}

standInServer();

// The page's sync reads this window's own storage, so a test that syncs keeps its teams there,
// and every test starts with it empty.
beforeEach(() => {
  localStorage.clear();
  vi.mocked(browserSupportsWebAuthn).mockReturnValue(true);
  // jsdom lays nothing out, so it has no scrollIntoView; the tests see what was scrolled to.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.mocked(startRegistration).mockReset();
  vi.mocked(startAuthentication).mockReset();
  vi.useRealTimers();
});

describe("account page", () => {
  it("account page: signed out shows Sign in with a passkey, Use a recovery code, and Make an account, focused on the heading", async () => {
    await open();
    expect(button("Sign in with a passkey")).toBeDefined();
    expect(button("Use a recovery code")?.getAttribute("aria-expanded")).toBe("false");
    expect(text("#sign-up-heading")).toBe("Make an account");
    // The name is chosen once and is public, which the field says where it is chosen.
    expect(text("#name-hint")).toContain(
      "Anyone can see it on your public profile, with your rating and games, and it can't be changed later.",
    );
    expect(button("Make an account with a passkey")).toBeDefined();
    expect(document.activeElement).toBe(heading(".signed-out"));
    expect(shown(".signed-in")).toBe(false);
    expect(status()).toBe("");
    expect(text("footer [data-year]")).toBe(String(new Date().getUTCFullYear()));
    for (const control of ["#name", "#terms", "#saved"]) {
      expect(field(control).required, control).toBe(true);
    }
  });

  it("account page: the name line explains the first broken rule as the player types", async () => {
    await open();
    type("#name", "k");
    expect(text("#name-check")).toBe("The name must be 2 to 20 characters.");
    expect(field("#name").getAttribute("aria-invalid")).toBe("true");
    type("#name", "_k");
    expect(text("#name-check")).toBe("The name must start with a letter.");
    type("#name", "");
    expect(text("#name-check")).toBe("");
    expect(field("#name").hasAttribute("aria-invalid")).toBe(false);
    await new Promise((done) => setTimeout(done, 600));
    expect(sent.map(({ key }) => key)).toEqual(["GET /api/account"]);
  });

  it("account page: the name is checked half a second after typing stops, and a stale answer is dropped", async () => {
    await open();
    vi.useFakeTimers();
    type("#name", "ke");
    await vi.advanceTimersByTimeAsync(300);
    type("#name", "kel");
    await vi.advanceTimersByTimeAsync(499);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent.slice(1)).toEqual([{ key: "POST /api/accounts/name", body: { name: "kel" } }]);

    // `kelt` is checked while its answer waits; `keltz`'s comes back first.
    const late = waiting<Reply>();
    answer("POST /api/accounts/name", () => late.promise, ok({ problem: null }));
    type("#name", "kelt");
    await vi.advanceTimersByTimeAsync(500);
    type("#name", "keltz");
    await vi.advanceTimersByTimeAsync(500);
    expect(text("#name-check")).toBe("You can use this name.");
    late.resolve(ok({ problem: "taken" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(text("#name-check")).toBe("You can use this name.");

    answer("POST /api/accounts/name", { status: 429 });
    type("#name", "keltz_");
    type("#name", "keltz_7");
    await vi.advanceTimersByTimeAsync(500);
    expect(text("#name-check")).toBe(PROBLEMS.rate);

    answer("POST /api/accounts/name", ok({ problem: "unacceptable" }));
    type("#name", "admin");
    await vi.advanceTimersByTimeAsync(500);
    expect(text("#name-check")).toBe("That name isn't allowed. Choose another.");
    // Typing goes on: the field keeps the focus.
    expect(document.activeElement).not.toBe(field("#name"));
  });

  it("account page: making an account shows the codes, focused, and Continue needs the box", async () => {
    const storage = memory();
    saveToken(storage, ROOM, "bm9ydGgtc2VhdA", START);
    await open({ storage });
    await signUp();
    expect(sent.find(({ key }) => key === "POST /api/sign-up/options")?.body).toEqual({
      name: "keltz",
      terms: true,
    });
    expect(sent.find(({ key }) => key === "POST /api/sign-up")?.body).toEqual({
      challenge: CHALLENGE,
      response: { id: "made" },
      seats: [{ room: ROOM, token: "bm9ydGgtc2VhdA" }],
    });
    expect(
      [...document.querySelectorAll(".code-list li code")].map((each) => each.textContent),
    ).toEqual(CODES);
    expect(document.activeElement).toBe(heading(".codes"));
    expect(text(".codes h2")).toBe("Save your recovery codes");
    expect(status()).toBe("Your account is made, and you're signed in.");
    expect(shown(".claimed")).toBe(false);
    expect(text(".account-link")).toBe("Your account, keltz");

    await press("Continue");
    expect(errorOf("#saved")).toBe(PROBLEMS.unsaved);
    expect(field("#saved").getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(field("#saved"));

    field("#saved").checked = true;
    answer("GET /api/account", ok(view()));
    await press("Continue");
    expect(shown(".signed-in")).toBe(true);
    expect(text(".signed-in h2")).toBe("Signed in as keltz");
    expect(document.activeElement).toBe(heading(".signed-in"));
    expect(storage.getItem(ACCOUNT_KEY)).toBe("keltz");
    expect(document.querySelectorAll(".code-list li")).toHaveLength(0);
  });

  it("account page: the terms box must be ticked, with its error beside it and focus on it", async () => {
    await open();
    type("#name", "keltz");
    await press("Make an account with a passkey");
    expect(errorOf("#terms")).toBe("Agree to the Terms of service to make an account.");
    expect(field("#terms").getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(field("#terms"));
    expect(sent.map(({ key }) => key)).toEqual(["GET /api/account"]);

    // A broken name is told before the box.
    type("#name", "7up");
    await press("Make an account with a passkey");
    expect(document.activeElement).toBe(field("#name"));
    expect(text("#name-check")).toBe("The name must start with a letter.");
  });

  it("account page: a claimed game is told on the codes screen", async () => {
    await open();
    await signUp(1);
    expect(text(".claimed")).toBe("The online game you're playing here now shows your name.");
    expect(shown(".claimed")).toBe(true);
    await open();
    await signUp(2);
    expect(text(".claimed")).toBe("The 2 online games you're playing here now show your name.");
  });

  it("account page: each failure shows its words", async () => {
    const refusal = (name: string) => new DOMException("refused", name);
    const signIn = async (server: Reply, ceremony?: DOMException) => {
      answer("POST /api/sign-in/options", OPTIONS);
      answer("POST /api/sign-in", server);
      if (ceremony) vi.mocked(startAuthentication).mockRejectedValue(ceremony);
      else vi.mocked(startAuthentication).mockResolvedValue({ id: "used" } as never);
      await press("Sign in with a passkey");
    };
    const cases: [string, () => Promise<void>, string, string][] = [
      [
        "cancelled",
        async () => {
          answer("POST /api/sign-up/options", OPTIONS);
          vi.mocked(startRegistration).mockRejectedValue(refusal("NotAllowedError"));
          await makeAccount();
        },
        ".account-status",
        "The passkey wasn't made: it was cancelled or took too long. Try again.",
      ],
      [
        "sign-in cancelled",
        () => signIn(ok(), refusal("NotAllowedError")),
        ".account-status",
        "Sign-in was cancelled or took too long. Try again.",
      ],
      [
        "exists",
        async () => {
          answer("POST /api/sign-up/options", OPTIONS);
          vi.mocked(startRegistration).mockRejectedValue(refusal("InvalidStateError"));
          await makeAccount();
        },
        ".account-status",
        "This device already has a passkey for your account.",
      ],
      [
        "a ceremony that fails otherwise",
        () => signIn(ok(), refusal("SecurityError")),
        ".account-status",
        "The passkey couldn't be checked. Try again, or use another passkey.",
      ],
      [
        "unknown-passkey",
        () => signIn(refused(401, "unknown-passkey", { id: "gone" })),
        ".account-status",
        "That passkey isn't for any Spirecrown account. It may be one you removed, or from an account that was deleted. Remove it from your password manager.",
      ],
      [
        "expired",
        () => signIn(refused(410, "expired")),
        ".account-status",
        "That took too long. Try again.",
      ],
      [
        "unverified",
        () => signIn(refused(400, "unverified")),
        ".account-status",
        "The passkey couldn't be checked. Try again, or use another passkey.",
      ],
      [
        "wrong-code",
        async () => {
          answer("POST /api/sign-in/recovery", refused(401, "wrong-code"));
          await press("Use a recovery code");
          field("#code").value = "nope";
          await press("Sign in with this code");
        },
        "#code-error",
        "That recovery code isn't right, or it has been used. Check it and try again.",
      ],
      [
        "taken at sign-up",
        async () => {
          answer("POST /api/sign-up/options", refused(409, "taken"));
          fill("#name", "Keltz");
          field("#terms").checked = true;
          await press("Make an account with a passkey");
        },
        "#name-check",
        "That name is taken. Try another.",
      ],
      [
        "the account unread after signing in",
        async () => {
          answer("GET /api/account", "offline");
          await signIn(ok({ name: "keltz" }));
        },
        ".account-status",
        "Spirecrown couldn't be reached. Check your connection and try again.",
      ],
      [
        "rate",
        () => signIn({ status: 429 }),
        ".account-status",
        "Too many tries from your network. Wait a minute and try again.",
      ],
      [
        "network",
        () => signIn("offline"),
        ".account-status",
        "Spirecrown couldn't be reached. Check your connection and try again.",
      ],
      [
        "an answer the page doesn't expect",
        () => signIn({ status: 500 }),
        ".account-status",
        "Something went wrong. Reload the page and try again.",
      ],
    ];
    for (const [problem, run, where, words] of cases) {
      await open();
      await run();
      expect(text(where), problem).toBe(words);
    }
  });

  it("account page: an unknown passkey is signalled to the password manager where the browser can", async () => {
    const signalUnknownCredential = vi.fn(() => Promise.resolve());
    vi.stubGlobal("PublicKeyCredential", { signalUnknownCredential });
    await open();
    answer("POST /api/sign-in/options", OPTIONS);
    answer("POST /api/sign-in", refused(401, "unknown-passkey", { id: "gone" }));
    vi.mocked(startAuthentication).mockResolvedValue({ id: "gone" } as never);
    await press("Sign in with a passkey");
    expect(signalUnknownCredential).toHaveBeenCalledWith({
      rpId: "localhost",
      credentialId: "gone",
    });
    expect(status()).toBe(PROBLEMS["unknown-passkey"]);

    // Taken between the check and the passkey: the new passkey is unknown, and said so.
    answer("POST /api/sign-up/options", OPTIONS);
    answer("POST /api/sign-up", refused(409, "taken"));
    vi.mocked(startRegistration).mockResolvedValue({ id: "made" } as never);
    await makeAccount();
    expect(signalUnknownCredential).toHaveBeenLastCalledWith({
      rpId: "localhost",
      credentialId: "made",
    });
    expect(text("#name-check")).toBe("That name was just taken. Choose another.");
    expect(document.activeElement).toBe(field("#name"));

    // Where the browser can't tell the password manager, the words name the passkey just made.
    vi.stubGlobal("PublicKeyCredential", undefined);
    await makeAccount();
    const words =
      "That name was just taken. Choose another. Remove the passkey you just made from your password manager.";
    expect(text("#name-check")).toBe(words);
    // The name check that typing started is dropped, so it can't answer over these words.
    await new Promise((done) => setTimeout(done, 600));
    expect(text("#name-check")).toBe(words);
    expect(sent.filter(({ key }) => key === "POST /api/accounts/name")).toEqual([]);
  });

  // Each way in tells the password manager, the recovery code and sign-up as well as the passkey.
  it("account page: every sign-in tells the password manager the account's passkeys and name", async () => {
    const signalAllAcceptedCredentials = vi.fn(() => Promise.reject(new Error("ignored")));
    const signalCurrentUserDetails = vi.fn(() => Promise.resolve());
    vi.stubGlobal("PublicKeyCredential", {
      signalAllAcceptedCredentials,
      signalCurrentUserDetails,
    });
    const ids = { rpId: "localhost", userId: "a2VsdHo" };
    const told = () => {
      expect(signalAllAcceptedCredentials).toHaveBeenLastCalledWith({
        ...ids,
        allAcceptedCredentialIds: ["p1", "p2"],
      });
      expect(signalCurrentUserDetails).toHaveBeenLastCalledWith({
        ...ids,
        name: "keltz",
        displayName: "keltz",
      });
      signalAllAcceptedCredentials.mockClear();
      signalCurrentUserDetails.mockClear();
    };

    await open();
    answer("POST /api/sign-in/options", OPTIONS);
    answer("POST /api/sign-in", ok({ name: "keltz" }));
    answer("GET /api/account", ok(view(2)));
    vi.mocked(startAuthentication).mockResolvedValue({ id: "p1" } as never);
    await press("Sign in with a passkey");
    expect(sent.find(({ key }) => key === "POST /api/sign-in")?.body).toEqual({
      challenge: CHALLENGE,
      response: { id: "p1" },
    });
    told();
    expect(text(".signed-in h2")).toBe("Signed in as keltz");
    expect(status()).toBe("You're signed in.");

    await open();
    await press("Use a recovery code");
    answer("POST /api/sign-in/recovery", ok({ name: "keltz", codesLeft: 9 }));
    answer("GET /api/account", ok(view(2)));
    answer("POST /api/account/passkeys/options", OPTIONS);
    vi.mocked(startRegistration).mockReturnValue(new Promise(() => undefined));
    field("#code").value = "7kq2 mxw9 pd3r t8bn 4hca ze60";
    await press("Sign in with this code");
    told();

    await open();
    await signUp();
    expect(signalCurrentUserDetails).not.toHaveBeenCalled();
    field("#saved").checked = true;
    answer("GET /api/account", ok(view(2)));
    await press("Continue");
    told();
  });

  it("account page: a recovery code signs in and goes on to Add a passkey", async () => {
    await open();
    await press("Use a recovery code");
    expect(button("Use a recovery code")?.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(field("#code"));
    answer("POST /api/sign-in/recovery", ok({ name: "keltz", codesLeft: 9 }));
    answer("GET /api/account", ok(view(1, { codesLeft: 9 })));
    answer("POST /api/account/passkeys/options", OPTIONS);
    vi.mocked(startRegistration).mockReturnValue(new Promise(() => undefined));
    field("#code").value = "7kq2 mxw9 pd3r t8bn 4hca ze60";
    await press("Sign in with this code");
    expect(sent.find(({ key }) => key === "POST /api/sign-in/recovery")?.body).toEqual({
      code: "7kq2 mxw9 pd3r t8bn 4hca ze60",
    });
    expect(status()).toBe(
      "You're signed in with a recovery code. 9 codes are left. Add a passkey now so you can sign in without one.",
    );
    expect(startRegistration).toHaveBeenCalledOnce();
    expect(text(".codes-left")).toBe("9 of 10 recovery codes left.");
    expect(field("#code").value).toBe("");

    // The passkey sheet stays open; on a new visit, the form folds away again.
    await open();
    await press("Use a recovery code");
    await press("Use a recovery code");
    expect(shown("#code-form")).toBe(false);
    await press("Use a recovery code");
    answer("POST /api/sign-in/recovery", ok({ name: "keltz", codesLeft: 1 }));
    answer("GET /api/account", ok(view()));
    answer("POST /api/account/passkeys/options", OPTIONS);
    answer("POST /api/account/passkeys", ok(view(2)));
    vi.mocked(startRegistration).mockResolvedValue({ id: "p2" } as never);
    field("#code").value = "last";
    await press("Sign in with this code");
    expect(sent.at(-1)).toEqual({
      key: "POST /api/account/passkeys",
      body: { challenge: CHALLENGE, response: { id: "p2" } },
    });
    expect(status()).toBe("Passkey added.");
    expect(document.querySelectorAll(".passkey-list li")).toHaveLength(2);
  });

  it("account page: signed in lists each passkey with its dates and whether it syncs, and hides Remove for the only one", async () => {
    await open({ signedIn: view() });
    expect(text(".passkey-list")).toBe(
      "Passkey 1, added 9 December 2026. Last used 9 December 2026. Synced by your password manager.",
    );
    expect(shown(".last-note")).toBe(true);
    expect(button("Remove")).toBeUndefined();
    expect(text(".made")).toBe("9 December 2026");
    expect(document.querySelector(".made")?.getAttribute("datetime")).toBe("2026-12-09");
    expect(text(".codes-left")).toBe("10 of 10 recovery codes left.");

    await open({ signedIn: view(2) });
    const items = [...document.querySelectorAll(".passkey-list li")];
    expect(items[1]?.textContent).toContain(
      "Passkey 2, added 10 December 2026. Not used yet. On one device or security key.",
    );
    const removes = [...document.querySelectorAll(".passkey-list button")];
    expect(removes.map((each) => each.getAttribute("aria-label"))).toEqual([
      "Remove passkey 1, added 9 December 2026",
      "Remove passkey 2, added 10 December 2026",
    ]);

    // Two added on one day still have Remove buttons apart.
    const same = { id: "p1", addedAt: DAY_9, usedAt: null, synced: true };
    await open({ signedIn: view(2, { passkeys: [same, { ...same, id: "p2" }] }) });
    const labels = [...document.querySelectorAll(".passkey-list button")].map((each) =>
      each.getAttribute("aria-label"),
    );
    expect(new Set(labels).size).toBe(2);
    expect(shown(".last-note")).toBe(false);
  });

  it("account page: a stale removal confirms with the passkey and then removes", async () => {
    await open({ signedIn: view(2, { fresh: false }) });
    answer("DELETE /api/account/passkeys/p2", refused(403, "confirm"), ok(view(1)));
    answer("POST /api/account/confirm/options", OPTIONS);
    answer("POST /api/account/confirm", ok(view(2)));
    let said = "";
    vi.mocked(startAuthentication).mockImplementation(async () => {
      said = status();
      return { id: "p1" } as never;
    });
    document.querySelectorAll<HTMLButtonElement>(".passkey-list button")[1]?.click();
    await settle();
    expect(said).toBe("Confirm it's you with your passkey.");
    // Corrected for moderation and the game archive: the page reads the player's reports and
    // games after the account.
    expect(sent.map(({ key }) => key).slice(3)).toEqual([
      "DELETE /api/account/passkeys/p2",
      "POST /api/account/confirm/options",
      "POST /api/account/confirm",
      "DELETE /api/account/passkeys/p2",
    ]);
    expect(document.querySelectorAll(".passkey-list li")).toHaveLength(1);
    expect(document.activeElement).toBe(document.querySelector("#passkeys-heading"));
    expect(status()).toBe("Passkey removed. Remove it from your password manager.");

    // Where the browser tells the password manager, the player needn't.
    const signalAllAcceptedCredentials = vi.fn(() => Promise.resolve());
    vi.stubGlobal("PublicKeyCredential", { signalAllAcceptedCredentials });
    await open({ signedIn: view(2) });
    answer("DELETE /api/account/passkeys/p1", ok(view(1)));
    document.querySelector<HTMLButtonElement>(".passkey-list button")?.click();
    await settle();
    expect(signalAllAcceptedCredentials).toHaveBeenCalledWith({
      rpId: "localhost",
      userId: "a2VsdHo",
      allAcceptedCredentialIds: ["p1"],
    });
    expect(status()).toBe("Passkey removed.");

    // The confirmation refused: nothing is removed.
    await open({ signedIn: view(2, { fresh: false }) });
    answer("DELETE /api/account/passkeys/p1", refused(403, "confirm"));
    vi.mocked(startAuthentication).mockRejectedValue(new DOMException("no", "NotAllowedError"));
    document.querySelector<HTMLButtonElement>(".passkey-list button")?.click();
    await settle();
    expect(status()).toBe("Sign-in was cancelled or took too long. Try again.");
    expect(document.querySelectorAll(".passkey-list li")).toHaveLength(2);
  });

  it("account page: the delete dialog opens on Keep my account, and deleting signs out", async () => {
    const storage = await open({ signedIn: view() });
    const dialog = document.querySelector<HTMLDialogElement>(".delete-dialog");
    await press("Delete account…");
    expect(dialog?.open).toBe(true);
    expect(text("#delete-heading")).toBe("Delete your account?");
    // A browser focuses the autofocus button as the dialog opens, and Escape or Keep closes it.
    const keep = button("Keep my account");
    expect(keep?.hasAttribute("autofocus")).toBe(true);
    expect(keep?.type).toBe("submit");
    expect(keep?.closest("form")?.getAttribute("method")).toBe("dialog");

    answer("DELETE /api/account", { status: 204 });
    await press("Delete my account");
    expect(dialog?.open).toBe(false);
    expect(status()).toBe(
      "Your account is deleted. You can now remove the Spirecrown passkey from your password manager.",
    );
    expect(storage.getItem(ACCOUNT_KEY)).toBeNull();
    expect(text(".account-link")).toBe("Sign in");
    expect(document.activeElement).toBe(heading(".signed-out"));

    const signalAllAcceptedCredentials = vi.fn(() => Promise.resolve());
    vi.stubGlobal("PublicKeyCredential", { signalAllAcceptedCredentials });
    await open({ signedIn: view() });
    await press("Delete account…");
    await press("Delete my account");
    expect(signalAllAcceptedCredentials).toHaveBeenCalledWith({
      rpId: "localhost",
      userId: "a2VsdHo",
      allAcceptedCredentialIds: [],
    });
    expect(status()).toBe("Your account is deleted.");
  });

  // Review: the row of actions that the form dialogs share reached this page's delete dialog,
  // which spaces its own buttons.
  it("account page: no form dialog's rule for its row of actions reaches the delete dialog", () => {
    showPage("account");
    loadSheets();
    const row = [
      ...document.querySelectorAll(".delete-dialog .dialog-actions, .delete-dialog button"),
    ];
    const reaching = [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules])
      .filter(
        (rule) => rule instanceof CSSStyleRule && rule.selectorText.includes("dialog-actions"),
      )
      .map((rule) => (rule as CSSStyleRule).selectorText);
    expect(reaching.length).toBeGreaterThan(0);
    expect(reaching.filter((selector) => row.some((each) => each.matches(selector)))).toEqual([]);
  });

  it("account page: a delete that isn't confirmed says why in the dialog, and one signed out elsewhere signs out", async () => {
    await open({ signedIn: view(1, { fresh: false }) });
    answer("DELETE /api/account", refused(403, "confirm"));
    answer("POST /api/account/confirm/options", OPTIONS);
    vi.mocked(startAuthentication).mockRejectedValue(new DOMException("no", "NotAllowedError"));
    await press("Delete account…");
    await press("Delete my account");
    expect(text(".delete-status")).toBe("Sign-in was cancelled or took too long. Try again.");
    expect(document.querySelector<HTMLDialogElement>(".delete-dialog")?.open).toBe(true);

    answer("DELETE /api/account", refused(401, "signed-out"));
    await press("Delete my account");
    expect(document.querySelector<HTMLDialogElement>(".delete-dialog")?.open).toBe(false);
    expect(status()).toBe("You were signed out. Sign in again.");
  });

  it("account page: a 401 shows the signed-out state with You were signed out", async () => {
    const storage = memory();
    storage.setItem(ACCOUNT_KEY, "keltz");
    await open({ storage });
    expect(shown(".signed-out")).toBe(true);
    expect(status()).toBe("You were signed out. Sign in again.");
    expect(text(".account-link")).toBe("Sign in");
    expect(storage.getItem(ACCOUNT_KEY)).toBeNull();
  });

  it("account page: the server out of reach on arrival shows the signed-out state, saying so", async () => {
    showPage("account");
    answer("GET /api/account", "offline");
    await showAccount(document, memory(), { hostname: "localhost", search: "" });
    expect(shown(".signed-out")).toBe(true);
    expect(status()).toBe(PROBLEMS.network);
  });

  it("account page: the app hand-off shows a link to the app's loopback address with the code, focused", async () => {
    const app = "a".repeat(43);
    answer("POST /api/app/code", ok({ code: "one-time" }));
    await open({ signedIn: view(), search: `?app=${app}&port=50123` });
    expect(shown(".app-hand-off")).toBe(true);
    expect(shown(".signed-in")).toBe(false);
    expect(text(".app-hand-off h2")).toBe("Signed in as keltz.");
    const link = document.querySelector<HTMLAnchorElement>(".open-app");
    expect(link?.getAttribute("href")).toBe("http://127.0.0.1:50123/signed-in?code=one-time");
    expect(document.activeElement).toBe(link);
    expect(sent.at(-1)).toEqual({ key: "POST /api/app/code", body: { challenge: app } });

    for (const search of [
      `?app=${app}&port=80`,
      `?app=${app.slice(1)}&port=50123`,
      `?app=${app}&port=70000`,
    ]) {
      await open({ signedIn: view(), search });
      expect(shown(".signed-in"), search).toBe(true);
      expect(document.querySelector(".open-app")?.hasAttribute("href")).toBe(false);
    }

    answer("POST /api/app/code", refused(429, "rate"));
    await open({ signedIn: view(), search: `?app=${app}&port=50123` });
    expect(status()).toBe(PROBLEMS.rate);
    expect(document.querySelector(".open-app")?.hasAttribute("href")).toBe(false);

    // A closed account can't hand off, and is told only that it is closed.
    answer("POST /api/app/code", refused(403, "closed"));
    await open({ signedIn: view(), search: `?app=${app}&port=50123` });
    expect(status()).toBe("Your account is closed.");
  });

  it("account page: a stale session confirms with the passkey before the app hand-off, and can try again", async () => {
    const app = "a".repeat(43);
    answer("POST /api/app/code", refused(403, "confirm"), ok({ code: "one-time" }));
    answer("POST /api/account/confirm/options", OPTIONS);
    answer("POST /api/account/confirm", ok(view()));
    vi.mocked(startAuthentication).mockRejectedValueOnce(new DOMException("no", "NotAllowedError"));
    await open({ signedIn: view(1, { fresh: false }), search: `?app=${app}&port=50123` });
    expect(status()).toBe(PROBLEMS["sign-in-cancelled"]);
    expect(document.querySelector(".open-app")?.hasAttribute("href")).toBe(false);

    answer("POST /api/app/code", refused(403, "confirm"), ok({ code: "one-time" }));
    vi.mocked(startAuthentication).mockResolvedValue({ id: "p1" } as never);
    const before = sent.length;
    await press("Try again");
    expect(sent.slice(before).map(({ key }) => key)).toEqual([
      "POST /api/app/code",
      "POST /api/account/confirm/options",
      "POST /api/account/confirm",
      "POST /api/app/code",
    ]);
    const link = document.querySelector<HTMLAnchorElement>(".open-app");
    expect(link?.getAttribute("href")).toBe("http://127.0.0.1:50123/signed-in?code=one-time");
    expect(document.activeElement).toBe(link);
    expect(button("Try again")).toBeUndefined();
  });

  it("account page: without WebAuthn the passkey buttons are hidden and the recovery code still works", async () => {
    vi.mocked(browserSupportsWebAuthn).mockReturnValue(false);
    await open();
    expect(button("Sign in with a passkey")).toBeUndefined();
    expect(button("Make an account with a passkey")).toBeUndefined();
    expect(status()).toBe(
      "This browser can't use passkeys. Use a recent Safari, Chrome, Edge, or Firefox.",
    );
    await press("Use a recovery code");
    answer("POST /api/sign-in/recovery", ok({ name: "keltz", codesLeft: 1 }));
    answer("GET /api/account", ok(view()));
    field("#code").value = "7KQ2-MXW9-PD3R-T8BN-4HCA-ZE60";
    await press("Sign in with this code");
    expect(status()).toBe(
      "You're signed in with a recovery code. 1 code is left. Add a passkey now so you can sign in without one.",
    );
    expect(shown(".signed-in")).toBe(true);
    expect(button("Add a passkey")).toBeUndefined();
    expect(startRegistration).not.toHaveBeenCalled();
  });

  it("account page: the codes copy and download, and a refused copy says what to do instead", async () => {
    await open();
    await signUp();
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await press("Copy codes");
    expect(writeText).toHaveBeenCalledWith(CODES.join("\n"));
    expect(text(".copied")).toBe("Codes copied.");
    writeText.mockRejectedValue(new DOMException("no", "NotAllowedError"));
    await press("Copy codes");
    expect(text(".copied")).toBe(PROBLEMS["copy-failed"]);

    const saved = downloads();
    vi.useFakeTimers();
    button("Download codes")?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(saved.link()?.download).toBe("spirecrown-recovery-codes.txt");
    expect(saved.link()?.getAttribute("href")).toBe("blob:saved");
    const lines = (await saved.text()).split("\n");
    expect(lines[0]).toBe("Spirecrown recovery codes for keltz");
    expect(lines[1]).toMatch(/^\d{1,2} [A-Z][a-z]+ \d{4}$/);
    expect(lines.slice(3, 13)).toEqual(CODES);
    expect(lines).toContain("Each code signs you in once.");
    // The URL outlives the click, so the download has it while it starts.
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(40_000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:saved");
    saved.restore();
  });

  it("account page: new codes replace the old, and sign out elsewhere and here say so", async () => {
    await open({ signedIn: view(1, { codesLeft: 3 }) });
    answer("POST /api/account/codes", ok({ codes: CODES }));
    await press("Make new codes");
    expect(document.activeElement).toBe(heading(".codes"));
    expect(status()).toBe("Your old codes no longer work.");
    expect(document.querySelectorAll(".code-list code")).toHaveLength(10);
    expect(field("#saved").checked).toBe(false);
    field("#saved").checked = true;
    answer("GET /api/account", ok(view()));
    await press("Continue");

    answer("POST /api/sign-out/others", { status: 204 });
    await press("Sign out on every other device");
    expect(status()).toBe("You're signed out everywhere else.");
    // The answer is scrolled into view, for a player zoomed in on the button low on the page.
    const scrolled = vi.mocked(Element.prototype.scrollIntoView).mock.contexts;
    expect(scrolled.at(-1)).toBe(document.querySelector(".account-status"));
    answer("POST /api/sign-out/others", refused(401, "signed-out"));
    await press("Sign out on every other device");
    expect(status()).toBe("You were signed out. Sign in again.");

    // A sign-out that doesn't reach the server leaves the player signed in, and says so.
    const storage = await open({ signedIn: view() });
    answer("POST /api/sign-out", "offline", { status: 204 });
    await press("Sign out");
    expect(status()).toBe(PROBLEMS.network);
    expect(shown(".signed-in")).toBe(true);
    expect(storage.getItem(ACCOUNT_KEY)).toBe("keltz");
    await press("Sign out");
    expect(shown(".signed-out")).toBe(true);
    expect(status()).toBe("You're signed out.");
    expect(text(".account-link")).toBe("Sign in");

    await open({ signedIn: view() });
    answer("POST /api/account/codes", refused(429, "rate"));
    await press("Make new codes");
    expect(status()).toBe(PROBLEMS.rate);
    expect(shown(".signed-in")).toBe(true);
  });

  it("account page: a second press while a ceremony is open starts nothing", async () => {
    await open();
    answer("POST /api/sign-in/options", OPTIONS);
    const used = waiting<never>();
    vi.mocked(startAuthentication).mockReturnValue(used.promise);
    await press("Sign in with a passkey");
    await press("Sign in with a passkey");
    expect(startAuthentication).toHaveBeenCalledOnce();
    answer("POST /api/sign-in", refused(410, "expired"));
    used.resolve({ id: "p1" } as never);
    await settle();
    await press("Sign in with a passkey");
    expect(startAuthentication).toHaveBeenCalledTimes(2);
  });

  it("account page: adding a passkey shows it, and one already on the device is told", async () => {
    await open({ signedIn: view() });
    answer("POST /api/account/passkeys/options", OPTIONS);
    vi.mocked(startRegistration).mockRejectedValue(new DOMException("no", "InvalidStateError"));
    await press("Add a passkey");
    expect(status()).toBe(PROBLEMS.exists);
    answer("POST /api/account/passkeys", { status: 201, body: view(2) });
    vi.mocked(startRegistration).mockResolvedValue({ id: "p2" } as never);
    await press("Add a passkey");
    expect(status()).toBe("Passkey added.");
    expect(document.querySelectorAll(".passkey-list li")).toHaveLength(2);
  });
});

// Moderation plan: what a player acted on reads, on their account page, and what a reporter reads.
describe("account page: moderation", () => {
  const DAY_17 = Date.UTC(2026, 11, 17, 12);
  const REASON = "You played moves chosen by a program in several games.";
  const REDRESS = `A person made this decision, not a program. If you think it's wrong, write to ${CONTACT} within six months and it will be looked at again. The law where you live may give you other ways to challenge it.`;

  function notice(change: Partial<Notice>): Notice {
    return {
      at: DAY_10,
      action: "close",
      term: "fair-play",
      reason: REASON,
      endsAt: null,
      oldName: "keltz",
      newName: null,
      ...change,
    };
  }

  function standing(change: Partial<Standing>): Partial<AccountView> {
    return {
      standing: {
        closed: false,
        mutedUntil: null,
        renameDue: false,
        moderator: false,
        notices: [],
        ...change,
      },
    };
  }

  function paragraphs(selector: string): string[] {
    return [...document.querySelectorAll(`${selector} p`)].map(
      (each) => each.textContent?.replace(/\s+/g, " ").trim() ?? "",
    );
  }

  it("account page: a closed account shows its notice with the rule, the reason, and how to appeal, focused, and only sign-out and delete", async () => {
    await open({
      signedIn: view(1, standing({ closed: true, notices: [notice({})] })),
    });
    expect(text("#standing-heading")).toBe("Your account is closed");
    expect(document.activeElement).toBe(document.querySelector("#standing-heading"));
    expect(shown(".standing-unloaded")).toBe(false);
    expect(paragraphs(".standing")).toEqual([
      `On 10 December 2026 a moderator closed your account under the terms' rule on Fair play. They wrote: “${REASON}”`,
      "Your name can't be used in games, but you can still play as a guest. You can delete this account below.",
      REDRESS,
    ]);
    const links = [...document.querySelectorAll<HTMLAnchorElement>(".standing a")];
    expect(links.map((each) => each.getAttribute("href"))).toEqual([
      "/terms#fair-play",
      `mailto:${CONTACT}`,
    ]);
    expect(button("Add a passkey")).toBeUndefined();
    expect(button("Make new codes")).toBeUndefined();
    for (const words of ["Sign out", "Sign out on every other device", "Delete account…"]) {
      expect(button(words), words).toBeDefined();
    }
    expect(shown(".sent-reports")).toBe(false);
    expect(sent.map(({ key }) => key)).toEqual(["GET /api/account"]);
  });

  it("account page: if the moderators' part can't load, the account shows without it, says so, and reports the error", async () => {
    vi.stubGlobal("reportError", vi.fn());
    const failure = new Error("Failed to fetch dynamically imported module");
    await open({
      signedIn: view(1, standing({ closed: true, notices: [notice({})] })),
      loadStanding: () => Promise.reject(failure),
    });
    expect(shown(".signed-in")).toBe(true);
    expect(document.activeElement).toBe(document.querySelector("#signed-in-heading"));
    expect(text(".standing-unloaded")).toBe(
      "Notices from the moderators and your reports couldn't be loaded. Reload the page to see them.",
    );
    expect(shown(".standing-unloaded")).toBe(true);
    expect(reportError).toHaveBeenCalledWith(failure);
  });

  // The sync's code loads once someone is signed in, so a signed-out visit never loads it, and if
  // it can't load the account still shows, and signing out still works, removing nothing.
  it("account page: the sync loads only once signed in, and the account works without it", async () => {
    vi.stubGlobal("reportError", vi.fn());
    const failure = new Error("Failed to fetch dynamically imported module");
    const loadSync = vi.fn(() => Promise.reject(failure));
    await open({ loadSync });
    expect(loadSync).not.toHaveBeenCalled();
    await open({ signedIn: view(), loadSync });
    await settle();
    expect(shown(".signed-in")).toBe(true);
    expect(reportError).toHaveBeenCalledWith(failure);
    answer("POST /api/sign-out", ok());
    document.querySelector<HTMLInputElement>("#forget")?.click();
    button("Sign out")?.click();
    await settle();
    expect(text(".account-status")).toBe("You're signed out.");
  });

  it("account page: a mute shows its end date and reason", async () => {
    const muted = notice({ action: "mute", term: "conduct", endsAt: DAY_17 });
    await open({ signedIn: view(1, standing({ mutedUntil: DAY_17, notices: [muted] })) });
    expect(text("#standing-heading")).toBe("Your phrases are muted until 17 December 2026");
    expect(paragraphs(".standing")).toEqual([
      `On 10 December 2026 a moderator muted your phrases for 7 days under the terms' rule on Conduct. They wrote: “${REASON}”`,
      REDRESS,
    ]);
    expect(shown(".rename")).toBe(false);
    expect(button("Add a passkey")).toBeDefined();
  });

  it("account page: a reset name shows the placeholder and a New name field with the live check", async () => {
    const reset = notice({ action: "rename", term: "accounts", newName: "Player-7KQ2MX" });
    const storage = await open({
      signedIn: view(1, {
        name: "Player-7KQ2MX",
        ...standing({ renameDue: true, notices: [reset] }),
      }),
    });
    expect(text("#standing-heading")).toBe("Choose a new name");
    expect(paragraphs(".standing")[0]).toBe(
      `On 10 December 2026 a moderator reset your name, keltz, under the terms' rule on Accounts. They wrote: “${REASON}” Other players see you as Player-7KQ2MX until you choose a new name.`,
    );
    expect(shown(".rename")).toBe(true);
    expect(text('label[for="new-name"]')).toBe("New name");

    vi.useFakeTimers();
    type("#new-name", "k");
    expect(errorOf("#new-name")).toContain("The name must be 2 to 20 characters.");
    answer("POST /api/accounts/name", ok({ problem: "taken" }));
    type("#new-name", "keltz");
    await vi.advanceTimersByTimeAsync(500);
    expect(errorOf("#new-name")).toContain("That name is taken. Try another.");
    vi.useRealTimers();

    const renamed = view(1, { name: "Keltz_new" });
    answer("POST /api/account/name", ok(renamed));
    field("#new-name").value = "Keltz_new";
    await press("Use this name");
    expect(sent.find(({ key }) => key === "POST /api/account/name")?.body).toEqual({
      name: "Keltz_new",
    });
    expect(status()).toBe("Your name is now Keltz_new.");
    expect(document.activeElement).toBe(document.querySelector("#signed-in-heading"));
    expect(storage.getItem(ACCOUNT_KEY)).toBe("Keltz_new");
    expect(text(".account-link")).toBe("Your account, Keltz_new");
    expect(shown(".rename")).toBe(false);
    expect(shown(".standing")).toBe(false);

    // A stale page, whose reset was already used.
    await open({
      signedIn: view(1, standing({ renameDue: true, notices: [reset] })),
    });
    answer("POST /api/account/name", refused(403, "not-due"));
    field("#new-name").value = "Keltz_new";
    await press("Use this name");
    expect(status()).toBe("Your name can't be changed. Reload the page.");
  });

  // Profiles plan, test 40. The link follows the name: a moderator's placeholder, then the name
  // the player chooses. A closed account's profile says only that it is closed, and the account
  // page, which then shows only what is left to do, has no link to it.
  it("account page: Your public profile links the player's profile, and follows a rename", async () => {
    const link = () => document.querySelector<HTMLAnchorElement>(".profile-link a");
    await open({ signedIn: view() });
    expect(isShown(link())).toBe(true);
    expect(link()?.textContent?.trim()).toBe("Your public profile");
    expect(link()?.getAttribute("href")).toBe("/@/keltz");

    const reset = notice({ action: "rename", term: "accounts", newName: "Player-7KQ2MX" });
    await open({
      signedIn: view(1, {
        name: "Player-7KQ2MX",
        ...standing({ renameDue: true, notices: [reset] }),
      }),
    });
    expect(link()?.getAttribute("href")).toBe("/@/Player-7KQ2MX");
    answer("POST /api/account/name", ok(view(1, { name: "Keltz_new" })));
    field("#new-name").value = "Keltz_new";
    await press("Use this name");
    expect(status()).toBe("Your name is now Keltz_new.");
    expect(link()?.getAttribute("href")).toBe("/@/Keltz_new");

    await open({ signedIn: view(1, standing({ closed: true, notices: [notice({})] })) });
    expect(isShown(link())).toBe(false);
  });

  it("account page: older notices list under Notices from the moderators", async () => {
    const notices = [
      notice({
        action: "reopen",
        at: DAY_17,
        term: null,
        reason: "Your appeal showed it was a mistake.",
      }),
      notice({ action: "unmute", at: DAY_17, term: null, reason: "Lifted early." }),
      notice({}),
    ];
    await open({ signedIn: view(1, standing({ notices })) });
    expect(shown(".standing")).toBe(false);
    expect(text("#notices-heading")).toBe("Notices from the moderators");
    expect([...document.querySelectorAll(".notices li")].map((each) => each.textContent)).toEqual([
      "17 December 2026: a moderator reopened your account. They wrote: “Your appeal showed it was a mistake.”",
      "17 December 2026: a moderator lifted the mute on your phrases. They wrote: “Lifted early.”",
      `10 December 2026: a moderator closed your account under the terms' rule on Fair play. They wrote: “${REASON}”`,
    ]);
    // Review: with no notice standing, the older ones still say who decided and how to appeal.
    expect(paragraphs(".notices")).toEqual([REDRESS]);

    // With a notice standing, its paragraph says it once for the page.
    const muted = notice({ action: "mute", term: "conduct", endsAt: DAY_17 });
    await open({
      signedIn: view(1, standing({ mutedUntil: DAY_17, notices: [muted, ...notices] })),
    });
    expect(shown(".notices")).toBe(true);
    expect(paragraphs(".notices")).toEqual([]);
    expect(paragraphs(".standing").at(-1)).toBe(REDRESS);
  });

  // Ratings plan, test 58. A reset changes nothing the account can do, so its notice is in the
  // list and not at the top of the page.
  it("a reset rating's notice says so", async () => {
    const reset = notice({ action: "reset-rating", term: "fair-play" });
    await open({ signedIn: view(1, standing({ notices: [reset] })) });
    expect(shown(".standing")).toBe(false);
    expect(text("#notices-heading")).toBe("Notices from the moderators");
    expect([...document.querySelectorAll(".notices li")].map((each) => each.textContent)).toEqual([
      `10 December 2026: a moderator reset your rating to 1500, under the terms' rule on Fair play. They wrote: “${REASON}”`,
    ]);
  });

  it("account page: Your reports lists each report with its state in words", async () => {
    answer(
      "GET /api/reports",
      ok([
        { at: DAY_10, reportedName: "keltz", reason: "cheating", outcome: null },
        { at: DAY_10, reportedName: "bob", reason: "name", outcome: "acted" },
        { at: DAY_9, reportedName: "ann", reason: "conduct", outcome: "dismissed" },
      ]),
    );
    await open({ signedIn: view() });
    expect(text("#sent-reports-heading")).toBe("Your reports");
    expect(
      [...document.querySelectorAll(".sent-reports li")].map((each) => each.textContent),
    ).toEqual([
      "10 December 2026: you reported keltz for cheating. Waiting for a moderator.",
      "10 December 2026: you reported bob for their name. A moderator acted on this report.",
      "9 December 2026: you reported ann for their conduct. A moderator looked at this report and took no action.",
    ]);

    // None sent, or none to read: no section.
    answer("GET /api/reports", ok([]));
    await open({ signedIn: view() });
    expect(shown(".sent-reports")).toBe(false);
  });

  it("account page: a moderator sees the Moderation link, and a player doesn't", async () => {
    await open({ signedIn: view(1, standing({ moderator: true })) });
    const link = document.querySelector(".mod-link a");
    expect(shown(".mod-link")).toBe(true);
    expect(link?.textContent).toBe("Moderation");
    expect(link?.getAttribute("href")).toBe("/mod");
    await open({ signedIn: view() });
    expect(shown(".mod-link")).toBe(false);
  });
});

// The account page's part in account sync: the page's own sync, on this window's storage, with
// the stand-in account answering it. Each test names the test of the account-sync plan it is.
describe("account page: sync", () => {
  const NETWORK_2 =
    "2 changes on this browser haven't reached your account yet. They'll sync when Spirecrown can be reached.";

  /** Signs in with a passkey on a browser that keeps these teams, and lets its first sync end. */
  async function signInWith(...teams: SavedTeam[]): Promise<void> {
    if (teams.length > 0) saveTeams(localStorage, teams);
    await open({ storage: localStorage });
    answer("POST /api/sign-in/options", OPTIONS);
    answer("POST /api/sign-in", ok({ name: "keltz" }));
    answer("GET /api/account", ok(view()));
    vi.mocked(startAuthentication).mockResolvedValue({ id: "p1" } as never);
    await press("Sign in with a passkey");
    await settle();
  }

  // Plan, test 48: signing in adds the device's teams to the account, and the page then says how
  // many teams were added, after the sign-in words.
  it("account page: signing in says how many teams this browser added", async () => {
    answer(SYNC, account());
    await signInWith(RUSH, WALL, NEST);
    expect(requests()).toHaveLength(1);
    expect(requests()[0]).not.toHaveProperty("user");
    expect(itemsOf(requests()[0])).toEqual([item(RUSH, 0), item(WALL, 0), item(NEST, 0)]);
    expect(status()).toBe(
      "You're signed in. 3 teams from this browser were added to your account.",
    );

    localStorage.clear();
    answer(SYNC, account());
    await signInWith(RUSH);
    expect(status()).toBe("You're signed in. 1 team from this browser was added to your account.");

    // The account has the browser's team already, and a browser with none adds none.
    for (const teams of [[RUSH], []]) {
      localStorage.clear();
      answer(SYNC, account([item(RUSH, 100)]));
      await signInWith(...teams);
      expect(status()).toBe("You're signed in.");
      expect(loadTeams(localStorage)).toEqual([RUSH]);
    }
  });

  // Plan, test 49: Download my data fetches the account's data and saves it as a file named by
  // dataFileName, and the line under the button says so.
  it("account page: Download my data saves the server's data under its name", async () => {
    const data: AccountData = {
      format: "spirecrown-account-data",
      version: 1,
      exportedAt: "2026-12-10T12:00:00.000Z",
      about: "https://spirecrown.com/privacy.html",
      account: {
        name: "keltz",
        createdAt: "2026-12-09T12:00:00.000Z",
        moderator: false,
        closed: false,
        mutedUntil: null,
        renameDue: false,
      },
      passkeys: [],
      signIns: [],
      recoveryCodesLeft: 10,
      teams: [{ id: "t1", name: "Rush", code: "1AB", changedAt: "2026-12-10T11:00:00.000Z" }],
      settings: { scheme: "dark" },
      games: [],
      rating: { rating: 1500, deviation: 500, volatility: 0.09, ratedAt: null, resetAt: null },
      ratingChanges: [],
      notices: [],
      reportsSent: [],
      notifications: [],
      daily: [],
      tournaments: [],
      tournamentsCreated: [],
    };
    await open({ signedIn: view() });
    expect(text(".data-status")).toBe("");
    answer("GET /api/account/data", ok(data));
    const saved = downloads();
    vi.useFakeTimers();
    vi.setSystemTime(DAY_10);
    button("Download my data")?.click();
    await vi.advanceTimersByTimeAsync(0);

    expect(saved.link()?.download).toBe("spirecrown-keltz-2026-12-10.json");
    expect(saved.link()?.getAttribute("href")).toBe("blob:saved");
    expect(JSON.parse(await saved.text())).toEqual(data);
    // Indented, for a person to read.
    expect(await saved.text()).toBe(JSON.stringify(data, null, 2));
    expect(text(".data-status")).toBe(
      "Your data is downloaded as spirecrown-keltz-2026-12-10.json.",
    );
    expect(document.querySelector(".data-status")?.getAttribute("role")).toBe("status");
    saved.restore();
  });

  // Plan, test 50: a download that is refused reads the problem's words in the data line.
  it("account page: a failed download says why", async () => {
    await open({ signedIn: view() });
    const saved = downloads();
    answer("GET /api/account/data", { status: 429 });
    await press("Download my data");
    expect(text(".data-status")).toBe(
      "Too many tries from your network. Wait a minute and try again.",
    );
    answer("GET /api/account/data", "offline");
    await press("Download my data");
    expect(text(".data-status")).toBe(
      "Spirecrown couldn't be reached. Check your connection and try again.",
    );
    expect(saved.link()).toBeUndefined();
    expect(shown(".signed-in")).toBe(true);
    saved.restore();
  });

  // A download answered signed-out takes the page to the signed-out view, as every other action
  // does.
  it("account page: a download answered signed-out shows the signed-out view", async () => {
    await open({ signedIn: view() });
    answer("GET /api/account/data", refused(401, "signed-out"));
    await press("Download my data");
    expect(shown(".signed-out")).toBe(true);
    expect(status()).toBe(PROBLEMS["signed-out"]);
  });

  // Plan, test 51: signing out with the box ticked removes the items the account has, after one
  // last sync; unticked, the browser keeps them, as before.
  it("account page: sign-out with the box ticked removes the account's teams and settings", async () => {
    const settings = () => JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as unknown;
    answer(SYNC, account());
    answer("POST /api/sign-out", { status: 204 });
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ scheme: "dark" }));
    await signInWith(RUSH, WALL);
    await press("Sign out");
    await settle();
    expect(status()).toBe("You're signed out.");
    expect(loadTeams(localStorage)).toEqual([RUSH, WALL]);
    expect(settings()).toEqual({ scheme: "dark" });

    await signInWith();
    field("#forget").checked = true;
    await press("Sign out");
    await settle();
    expect(loadTeams(localStorage)).toEqual([]);
    expect(settings()).toEqual({});
    expect(status()).toBe(
      "You're signed out, and your teams and settings are removed from this browser.",
    );
    expect(field("#forget").checked).toBe(false);
    expect(localStorage.getItem(ACCOUNT_KEY)).toBeNull();
    expect(shown(".signed-out")).toBe(true);
  });

  // Arriving signed in syncs too; signing out with the box ticked keeps what didn't reach the
  // account, and says so.
  it("account page: arriving signed in syncs, and sign-out keeps the changes that didn't reach the account", async () => {
    localStorage.setItem(ACCOUNT_KEY, "keltz");
    saveTeams(localStorage, [RUSH, WALL]);
    answer(SYNC, "offline");
    await open({ signedIn: view(), storage: localStorage });
    await settle();
    expect(requests()).toHaveLength(1);
    expect(text(".sync-status")).toBe(NETWORK_2);

    answer("POST /api/sign-out", { status: 204 });
    field("#forget").checked = true;
    await press("Sign out");
    await settle();
    expect(status()).toBe(
      "You're signed out. 2 changes hadn't reached your account, so they stay on this browser.",
    );
    expect(loadTeams(localStorage)).toEqual([RUSH, WALL]);
  });

  // The teams and settings come off the browser only once the sign-out has ended: one that fails
  // leaves the player signed in with everything still here.
  it("account page: a sign-out that fails takes nothing off the browser", async () => {
    answer(SYNC, account());
    await signInWith(RUSH, WALL);
    answer("POST /api/sign-out", "offline");
    field("#forget").checked = true;
    await press("Sign out");
    await settle();
    expect(status()).toBe(PROBLEMS.network);
    expect(shown(".signed-in")).toBe(true);
    expect(loadTeams(localStorage)).toEqual([RUSH, WALL]);
    expect(localStorage.getItem(LEDGER_KEY)).not.toBeNull();
  });

  // The session cookie can outlast the name this browser remembers, as when site data is cleared
  // but cookies kept: arriving signed in still syncs.
  it("account page: arriving signed in syncs when the browser had forgotten the name", async () => {
    saveTeams(localStorage, [RUSH]);
    answer(SYNC, account());
    await open({ signedIn: view(), storage: localStorage });
    await settle();
    expect(requests()).toHaveLength(1);
    expect(text(".sync-status")).toBe("Everything on this browser is in your account.");
  });

  // The account the ledger synced with is gone, so the ledger goes; the browser keeps its teams.
  it("account page: deleting the account drops the ledger and keeps the teams", async () => {
    answer(SYNC, account());
    await signInWith(RUSH);
    expect(localStorage.getItem(LEDGER_KEY)).not.toBeNull();
    answer("DELETE /api/account", { status: 204 });
    await press("Delete account…");
    await press("Delete my account");
    expect(localStorage.getItem(LEDGER_KEY)).toBeNull();
    expect(loadTeams(localStorage)).toEqual([RUSH]);
  });

  // Plan, test 52: `.sync-status` follows the page's sync through syncWords.
  it("account page: the Teams and settings line follows the sync", async () => {
    answer(SYNC, "offline");
    await signInWith(RUSH, WALL);
    expect(text(".sync-status")).toBe(NETWORK_2);
    expect(document.querySelector(".sync-status")?.getAttribute("role")).toBe("status");
    expect(status()).toBe("You're signed in.");

    localStorage.clear();
    answer(SYNC, account());
    await signInWith(RUSH, WALL);
    expect(text(".sync-status")).toBe("Everything on this browser is in your account.");
  });

  // Plan, test 53: the dialog's text, and the paragraph above its button. Game archive plan,
  // test 63: both now say what happens to the account's games. Profiles plan, test 41: the
  // paragraph says the profile goes too.
  it("account page: the deletion paragraph and dialog say what happens to games", async () => {
    await open({ signedIn: view() });
    expect(text(".signed-in")).toContain(
      "Deleting your account erases it at once, with your passkeys, your recovery codes, and the teams and settings kept with it. Your games leave the archive, except games against another account, which stay for that player with you shown as Deleted player. The teams and settings on this browser stay here, and so do games saved on this device.",
    );
    expect(text(".signed-in")).toContain("Your profile goes too, and no one can take your name.");
    await press("Delete account…");
    expect(text("#delete-text")).toBe(
      "This erases your account, your passkeys, your recovery codes, and the teams and settings kept with your account at once. Your games leave the archive, except games against another account, which stay for that player with you shown as Deleted player. It can't be undone. No one can take the name keltz after you. The teams and settings on this browser stay here. An online game you're playing keeps your name until it ends.",
    );
    expect(document.querySelector(".delete-dialog")?.getAttribute("aria-describedby")).toBe(
      "delete-text",
    );
  });

  // Plan, test 54: signed in, the page has no axe violations, the checkbox has its label and
  // hint, and each new section is named by its heading.
  it("account page: the new sections pass axe-core", async () => {
    await open({ signedIn: view(2) });
    // jsdom lays nothing out and reads no stylesheet, so colors are checked where the styles are.
    const { violations } = await axe.run(document, {
      rules: { "color-contrast": { enabled: false } },
    });
    expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);

    const forget = field("#forget");
    expect(forget.type).toBe("checkbox");
    expect(forget.checked).toBe(false);
    expect(forget.closest("label")?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "Also remove your teams and settings from this browser",
    );
    expect(text(`#${forget.getAttribute("aria-describedby")}`)).toBe(
      "For a computer you share. They stay in your account.",
    );
    expect(isShown(forget)).toBe(true);

    const named = (selector: string) => {
      const section = document.querySelector(`section${selector}`);
      const id = section?.getAttribute("aria-labelledby");
      return isShown(section) && id ? text(`h3#${id}`) : "";
    };
    expect(named(".sync")).toBe("Teams and settings");
    expect(named(".data")).toBe("Your data");
    expect(text(".sync")).toContain(
      "Your saved teams and your settings follow your account to every browser you sign in on. When one changes in two places, the later change is kept.",
    );
    expect(text(".data")).toContain(DATA_WORDS);
    expect(button("Download my data")?.type).toBe("button");
  });
});

// The game archive plan's tests 59 to 64, each named by its number. The plan names the section's
// words and not its classes, so the tests find it by its heading, "Your games".
describe("account page: your games", () => {
  const INTRO =
    "Online games you finish while signed in are kept here, newest first. Anyone with a game's link can open it.";
  const HOUR = 60 * 60 * 1000;

  /** The section named by the heading "Your games". */
  function games(): Element {
    const found = [...document.querySelectorAll("section[aria-labelledby]")].find(
      (section) => text(`#${section.getAttribute("aria-labelledby")}`) === "Your games",
    );
    if (!found) throw new Error("no section is named Your games");
    return found;
  }

  /** Each game listed: its words, its link's words, and where the link goes. */
  function listed() {
    return [...games().querySelectorAll("li")].map((item) => {
      const link = item.querySelector("a");
      const words = item.textContent?.replace(/\s+/g, " ").trim();
      return [words, link?.textContent, link?.getAttribute("href")];
    });
  }

  function older(): HTMLButtonElement | undefined {
    return [...games().querySelectorAll("button")].find(
      (each) => isShown(each) && each.textContent === "Show older games",
    );
  }

  function history(list: GameHistory["games"], next: string | null = null): Reply {
    return ok({ games: list, next } satisfies GameHistory);
  }

  // Plan, test 59.
  it("Your games lists the account's games as links, newest first", async () => {
    answer(
      GAMES,
      history([
        listing(),
        listing({
          id: "a1b2c3d4e5",
          endedAt: DAY_9,
          side: "south",
          opponent: { kind: "account", name: "ann" },
          outcome: "lost",
          turns: 7,
          turnTime: "long",
        }),
      ]),
    );
    await open({ signedIn: view() });
    expect(isShown(games())).toBe(true);
    expect(shownText(games())).toContain(INTRO);
    expect(listed()).toEqual([
      [
        "10 December 2026: won against Guest as North, 42 turns",
        "10 December 2026: won against Guest as North",
        `/g/${ROOM}`,
      ],
      [
        "9 December 2026: lost against ann as South, 7 turns",
        "9 December 2026: lost against ann as South",
        "/g/a1b2c3d4e5",
      ],
    ]);
    expect(older()).toBeUndefined();
    expect(shownText(games())).not.toContain("No games yet.");
  });

  // Profiles plan, test 42. The change is to the account's own rating, after the turns; a game
  // that changed no rating reads as it did.
  it("Your games shows a rated game's change", async () => {
    answer(
      GAMES,
      history([
        listing({ opponent: { kind: "account", name: "mira" }, rating: CHANGES.north }),
        listing({ id: "a1b2c3d4e5", endedAt: DAY_9 }),
      ]),
    );
    await open({ signedIn: view() });
    expect(listed()).toEqual([
      [
        "10 December 2026: won against mira as North, 42 turns. Rated: 1500? to 1742?, up 242.",
        "10 December 2026: won against mira as North",
        `/g/${ROOM}`,
      ],
      [
        "9 December 2026: won against Guest as North, 42 turns",
        "9 December 2026: won against Guest as North",
        "/g/a1b2c3d4e5",
      ],
    ]);
  });

  // Plan, test 60. The next page is asked for by the cursor the first answer gave.
  it("Show older games loads the next page and goes at the end", async () => {
    const id = (index: number) => `g${String(index).padStart(9, "0")}`;
    const first = Array.from({ length: 20 }, (_v, index) =>
      listing({ id: id(index), endedAt: ENDED - index * HOUR }),
    );
    const next = `${ENDED - 19 * HOUR}-${id(19)}`;
    answer(GAMES, history(first, next));
    answer(`${GAMES}?before=${next}`, history([listing({ id: id(20), endedAt: DAY_9 })]));
    await open({ signedIn: view() });
    expect(listed()).toHaveLength(20);
    expect(older()).toBeDefined();

    older()?.click();
    await settle();
    expect(sent.filter(({ key }) => key.startsWith(GAMES)).map(({ key }) => key)).toEqual([
      GAMES,
      `${GAMES}?before=${next}`,
    ]);
    expect(listed().map(([, , href]) => href)).toEqual(
      Array.from({ length: 21 }, (_v, index) => `/g/${id(index)}`),
    );
    expect(older()).toBeUndefined();
  });

  // Plan, test 61.
  it("no games yet, and a failed load", async () => {
    answer(GAMES, history([]));
    await open({ signedIn: view() });
    expect(shownText(games())).toContain(
      "No games yet. Online games you finish while signed in appear here.",
    );
    expect(listed()).toEqual([]);
    expect(older()).toBeUndefined();

    answer(GAMES, refused(429, "rate"), history([listing()]));
    await open({ signedIn: view() });
    expect(shownText(games())).toContain(PROBLEMS.rate);
    expect(PROBLEMS.rate).toBe("Too many tries from your network. Wait a minute and try again.");
    expect(shownText(games())).not.toContain("No games yet.");
    expect(listed()).toEqual([]);
    const again = [...games().querySelectorAll("button")].find(
      (each) => isShown(each) && each.textContent === "Try again",
    );
    if (!again) throw new Error("the section has no Try again");
    again.click();
    await settle();
    expect(listed()).toHaveLength(1);
    expect(shownText(games())).not.toContain(PROBLEMS.rate);
  });

  /** The section's shown button with these words. */
  function shownButton(words: string): HTMLButtonElement {
    const found = [...games().querySelectorAll("button")].find(
      (each) => isShown(each) && each.textContent === words,
    );
    if (!found) throw new Error(`the section has no ${words}`);
    return found;
  }

  // A pressed button that the answer hides passes the focus on rather than drop it to the page
  // (WCAG 2.4.3): Show older games to Try again, and Try again to the first game it shows.
  it("Show older games and Try again keep the focus when they are hidden", async () => {
    const next = `${ENDED}-${ROOM}`;
    answer(GAMES, history([listing()], next));
    answer(
      `${GAMES}?before=${next}`,
      refused(429, "rate"),
      history([listing({ id: "a1b2c3d4e5", endedAt: DAY_9 })]),
    );
    await open({ signedIn: view() });

    shownButton("Show older games").focus();
    shownButton("Show older games").click();
    await settle();
    expect(document.activeElement).toBe(shownButton("Try again"));

    shownButton("Try again").click();
    await settle();
    expect(document.activeElement?.getAttribute("href")).toBe("/g/a1b2c3d4e5");

    answer(GAMES, refused(429, "rate"), history([listing()]));
    await open({ signedIn: view() });
    shownButton("Try again").focus();
    shownButton("Try again").click();
    await settle();
    expect(document.activeElement?.getAttribute("href")).toBe(`/g/${ROOM}`);
  });

  // The page sends one request at a time: a page of games on its way holds Sign out, and a
  // sign-out on its way holds Show older games.
  it("Show older games and the page's other buttons wait on each other", async () => {
    const next = `${ENDED}-${ROOM}`;
    const older = `${GAMES}?before=${next}`;
    const late = waiting<Reply>();
    answer(GAMES, history([listing()], next));
    answer(older, () => late.promise);
    await open({ signedIn: view() });
    shownButton("Show older games").click();
    await press("Sign out");
    expect(sent.map(({ key }) => key)).not.toContain("POST /api/sign-out");
    late.resolve(history([listing({ id: "a1b2c3d4e5", endedAt: DAY_9 })], next));
    await settle();

    const out = waiting<Reply>();
    answer("POST /api/sign-out", () => out.promise);
    sent.length = 0;
    await press("Sign out");
    shownButton("Show older games").click();
    await settle();
    expect(sent.map(({ key }) => key)).toEqual(["POST /api/sign-out"]);
    out.resolve({ status: 204 });
    await settle();
    expect(shown(".signed-out")).toBe(true);
  });

  // Plan, test 62. The line about games in play comes first when both apply.
  it("the sign-up line says how many finished games were kept", async () => {
    const inPlay = "The online game you're playing here now shows your name.";
    const two = "Your 2 finished online games from this browser are now kept with your account.";
    const one = "Your finished online game from this browser is now kept with your account.";
    const codes = () => shownText(document.querySelector(".codes") ?? undefined);

    await open();
    await signUp(0, 2);
    expect(codes()).toContain(two);
    expect(codes()).not.toContain(inPlay);

    await open();
    await signUp(0, 1);
    expect(codes()).toContain(one);

    await open();
    await signUp(1, 2);
    expect(codes()).toContain(inPlay);
    expect(codes().indexOf(two)).toBeGreaterThan(codes().indexOf(inPlay));

    await open();
    await signUp(1, 0);
    expect(codes()).toContain(inPlay);
    expect(codes()).not.toContain("kept with your account");
  });

  // Plan, test 64.
  it("the data paragraph names your games", async () => {
    await open({ signedIn: view() });
    expect(text(".data")).toContain(DATA_WORDS);
  });
});

// The notifications plan's tests 37 to 39, each named by its number, in a stand-in browser
// (push-helpers.ts) that is the window's own: the page reads `navigator`, `Notification`, and
// `PushManager` when it is shown, and keeps which account turned notifications on in the
// window's storage, as its sync keeps its ledger.
describe("account page: notifications", () => {
  /** Where the device keeps which account turned notifications on: the plan's storage contract. */
  const PUSH_KEY = "spirecrown.push";
  const USER = view().userId;
  const POST = "POST /api/push";
  const TURN_ON = "Turn on notifications on this device";
  const TURN_OFF = "Turn off notifications on this device";
  const INTRO =
    "Spirecrown can tell this device when it's your turn in an online game whose page you've closed, and when someone sits at your arena while you're on another page or app. In a daily game, it tells you at each of your turns, when your time is almost up, when your opponent joins, and when the game ends. In a tournament you joined, it tells you when it begins, if its page isn't open, and when you're paired while its page is hidden.";
  /** The words in INTRO for each notice the server sends. */
  const TOLD: Record<PushNotice["kind"], string> = {
    turn: "when it's your turn",
    sat: "when someone sits at your arena",
    hurry: "when your time is almost up",
    begun: "when your opponent joins",
    over: "when the game ends",
    started: "when it begins, if its page isn't open",
    paired: "when you're paired while its page is hidden",
  };

  /** A browser in which this account turned notifications on, with this server key. */
  function turnedOn(key = KEY): BrowserOptions {
    return { subscribed: key, permission: "granted" };
  }

  /**
   * account.html for keltz, or the account `signedIn`, signed in, in this browser, once the
   * section has settled. The server gives its key and keeps a posted subscription unless it
   * answers otherwise, and `by` is the account that turned notifications on here.
   */
  async function openIn(
    browser: StandInBrowser,
    {
      key = ok({ key: KEY }) as Reply,
      post = { status: 204 } as Reply,
      by = null as string | null,
      signedIn = view(),
    } = {},
  ): Promise<void> {
    localStorage.clear();
    if (by) localStorage.setItem(PUSH_KEY, by);
    enterBrowser(browser);
    answer("GET /api/push", key);
    answer(POST, post);
    answer("DELETE /api/push", { status: 204 });
    answer(SYNC, account());
    await open({ signedIn, storage: localStorage });
    await settle();
    await settle();
  }

  function flip(): HTMLButtonElement {
    const found = document.querySelector<HTMLButtonElement>(".notifications-switch");
    if (!found) throw new Error("no .notifications-switch");
    return found;
  }

  /** What the button reads, or null while it is hidden. */
  function flipWords(): string | null {
    return isShown(flip()) ? text(".notifications-switch") : null;
  }

  function state(): string {
    return text(".notifications-state");
  }

  /** Presses the button as a player does, with the focus on it. */
  async function pressFlip(): Promise<void> {
    flip().focus();
    flip().click();
    await settle();
  }

  function posted(): unknown[] {
    return sent.filter(({ key }) => key === POST).map(({ body }) => body);
  }

  afterEach(() => {
    enterBrowser();
  });

  // Plan, test 37.
  it("account page: the notifications section says where it stands and turns on and off", async () => {
    const browser = standInBrowser();
    await openIn(browser);
    const section = document.querySelector("section#notifications.notifications");
    expect(isShown(section)).toBe(true);
    expect(text(`h3#${section?.getAttribute("aria-labelledby")}`)).toBe("Notifications");
    expect(text("#notifications p")).toBe(INTRO);
    for (const told of Object.values(TOLD)) expect(INTRO).toContain(told);
    expect(document.querySelector(".notifications-state")?.getAttribute("role")).toBe("status");
    expect(state()).toBe("Off on this device.");
    expect(flipWords()).toBe(TURN_ON);
    expect(flip().type).toBe("button");
    // Nothing is asked of the browser, and nothing posted, before the press.
    expect(browser.asked).toEqual([]);
    expect(posted()).toEqual([]);

    await pressFlip();
    expect(state()).toBe("Notifications are on for this device.");
    expect(flipWords()).toBe(TURN_OFF);
    expect(document.activeElement).toBe(flip());
    expect(browser.subscribed).toBe(true);
    expect(posted()).toEqual([SUBSCRIPTION]);
    expect(localStorage.getItem(PUSH_KEY)).toBe(USER);

    await pressFlip();
    expect(state()).toBe("Notifications are off for this device.");
    expect(flipWords()).toBe(TURN_ON);
    expect(document.activeElement).toBe(flip());
    expect(browser.subscribed).toBe(false);
    expect(localStorage.getItem(PUSH_KEY)).toBeNull();

    // Each state's words, from the plan's "What the player sees", and whether there is a button.
    const states: [string, BrowserOptions, Parameters<typeof openIn>[1], string, string | null][] =
      [
        [
          "unsupported",
          { push: false },
          {},
          "This browser can't receive notifications from Spirecrown.",
          null,
        ],
        [
          "home-screen",
          { push: false, standalone: false },
          {},
          "On iPhone and iPad, Spirecrown can notify you only when it's opened from your Home Screen. In Safari, tap Share, then Add to Home Screen, then open Spirecrown there and turn notifications on.",
          null,
        ],
        [
          "off-server",
          {},
          { key: refused(503, "push-off") },
          "Notifications aren't available on Spirecrown yet.",
          null,
        ],
        [
          "denied",
          { permission: "denied" },
          {},
          "Notifications are blocked for Spirecrown in this browser's settings. Allow them there, then reload this page.",
          null,
        ],
        ["off", {}, {}, "Off on this device.", TURN_ON],
        ["on", turnedOn(), { by: USER }, "On for this device.", TURN_OFF],
        [
          "renew",
          turnedOn(OLD_KEY),
          { by: USER },
          "Notifications were turned off when Spirecrown's notification key changed. Turn them on again to keep getting them.",
          TURN_ON,
        ],
      ];
    for (const [what, options, server, words, action] of states) {
      await openIn(standInBrowser(options), server);
      expect(state(), what).toBe(words);
      expect(flipWords(), what).toBe(action);
      // jsdom lays nothing out and reads no stylesheet, so colors are checked where the styles are.
      const { violations } = await axe.run("#notifications", {
        rules: { "color-contrast": { enabled: false } },
      });
      expect(
        violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)]),
        what,
      ).toEqual([]);
    }
  });

  // Plan, test 38, corrected in review: the browser's subscription ends once the server has
  // ended the sign-in or the account, whose cascade already took the server's copy.
  it("account page: signing out and deleting the account turn notifications off once done", async () => {
    /** The requests the server had been sent when the browser was unsubscribed. */
    const before = (browser: StandInBrowser) =>
      browser.asked.find(({ what }) => what === "unsubscribe")?.requests;
    const requests = () => sent.map(({ key }) => key);

    // A sign-out that fails, or a deletion whose confirmation is cancelled, leaves them on.
    const staying = standInBrowser(turnedOn());
    await openIn(staying, { by: USER });
    answer("POST /api/sign-out", "offline");
    await press("Sign out");
    await settle();
    expect(shown(".signed-in")).toBe(true);
    answer("DELETE /api/account", refused(403, "confirm"));
    answer("POST /api/account/confirm/options", OPTIONS);
    vi.mocked(startAuthentication).mockRejectedValue(new DOMException("no", "NotAllowedError"));
    await press("Delete account…");
    await press("Delete my account");
    expect(text(".delete-status")).toBe("Sign-in was cancelled or took too long. Try again.");
    expect(staying.subscribed).toBe(true);
    expect(state()).toBe("On for this device.");
    expect(localStorage.getItem(PUSH_KEY)).toBe(USER);

    const leaving = standInBrowser(turnedOn());
    await openIn(leaving, { by: USER });
    answer("POST /api/sign-out", { status: 204 });
    await press("Sign out");
    await settle();
    expect(status()).toBe("You're signed out.");
    expect(leaving.subscribed).toBe(false);
    expect(before(leaving)).toContain("POST /api/sign-out");
    expect(localStorage.getItem(PUSH_KEY)).toBeNull();

    const deleting = standInBrowser(turnedOn());
    await openIn(deleting, { by: USER });
    answer("DELETE /api/account", { status: 204 });
    await press("Delete account…");
    await press("Delete my account");
    await settle();
    expect(shown(".signed-out")).toBe(true);
    expect(deleting.subscribed).toBe(false);
    expect(before(deleting)).toContain("DELETE /api/account");
    expect(localStorage.getItem(PUSH_KEY)).toBeNull();
    expect(requests()).not.toContain("DELETE /api/push");

    // A closed account's page never shows the section, and signing out still ends them.
    const closed = standInBrowser(turnedOn());
    const standing = { ...view().standing, closed: true };
    await openIn(closed, { by: USER, signedIn: view(1, { standing }) });
    answer("POST /api/sign-out", { status: 204 });
    await press("Sign out");
    await settle();
    expect(closed.subscribed).toBe(false);
    expect(localStorage.getItem(PUSH_KEY)).toBeNull();
  });

  // Plan, test 39.
  it("account page: an account's notifications are posted again on each visit", async () => {
    await openIn(standInBrowser(turnedOn()), { by: USER });
    expect(state()).toBe("On for this device.");
    expect(posted()).toEqual([SUBSCRIPTION]);

    // A browser where they are off, or where another account turned them on, posts nothing.
    await openIn(standInBrowser());
    await openIn(standInBrowser(turnedOn()), { by: "bWlyYQ" });
    expect(state()).toBe("Off on this device.");
    expect(posted()).toEqual([SUBSCRIPTION]);

    // Review: where the post fails, the section says why and offers to post it again.
    await openIn(standInBrowser(turnedOn()), { by: USER, post: "offline" });
    expect(state()).toBe("Spirecrown couldn't be reached. Check your connection and try again.");
    expect(flipWords()).toBe(TURN_ON);
    answer(POST, { status: 204 });
    await pressFlip();
    expect(state()).toBe("Notifications are on for this device.");
    expect(flipWords()).toBe(TURN_OFF);
  });

  // Plan, "What the player sees": what the status line says when a press doesn't turn them on.
  it("account page: a press that doesn't turn notifications on says why, and the switch stays", async () => {
    const dismissing = standInBrowser();
    dismissing.pushManager.subscribe.mockImplementation(() =>
      Promise.reject(new DOMException("Dismissed", "NotAllowedError")),
    );
    await openIn(dismissing);
    await pressFlip();
    expect(state()).toBe("Notifications weren't turned on. Press the button to be asked again.");
    expect(flipWords()).toBe(TURN_ON);
    expect(document.activeElement).toBe(flip());

    // Review: blocked at the prompt, the switch goes, as the plan's "No button" asks, and the
    // focus moves to the section's heading.
    const blocking = standInBrowser();
    blocking.pushManager.subscribe.mockImplementation(() => {
      if (blocking.Notification) blocking.Notification.permission = "denied";
      return Promise.reject(new DOMException("Blocked", "NotAllowedError"));
    });
    await openIn(blocking);
    await pressFlip();
    expect(state()).toBe(
      "Notifications are blocked for Spirecrown in this browser's settings. Allow them there, then reload this page.",
    );
    expect(flipWords()).toBeNull();
    expect(document.activeElement).toBe(document.querySelector("#notifications-heading"));

    const unregistered = standInBrowser();
    unregistered.worker.register.mockImplementation(() => Promise.reject(new TypeError("no")));
    await openIn(unregistered);
    await pressFlip();
    expect(state()).toBe(
      "Notifications couldn't be set up in this browser. Reload the page to try again.",
    );

    // Review: a press while the worker still installs says to try again at once, and a press
    // once it is active turns them on.
    const installing = standInBrowser({ installing: true });
    await openIn(installing);
    await pressFlip();
    expect(state()).toBe(
      "This browser is still saving Spirecrown for offline play. Try again in a moment.",
    );
    installing.registration.active = {};
    await pressFlip();
    expect(state()).toBe("Notifications are on for this device.");

    await openIn(standInBrowser());
    answer(POST, "offline");
    await pressFlip();
    expect(state()).toBe("Spirecrown couldn't be reached. Check your connection and try again.");
    expect(localStorage.getItem(PUSH_KEY)).toBeNull();

    // The key couldn't be read: the section says why, with no switch.
    await openIn(standInBrowser(), { key: "offline" });
    expect(state()).toBe("Spirecrown couldn't be reached. Check your connection and try again.");
    expect(flipWords()).toBeNull();

    // A session that ended meanwhile signs the page out.
    await openIn(standInBrowser());
    answer(POST, refused(401, "signed-out"));
    await pressFlip();
    expect(shown(".signed-out")).toBe(true);
  });
});
