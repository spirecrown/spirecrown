// The account page, /account: signed out, it signs in with a passkey or a recovery code, or
// makes an account; after sign-up it shows the recovery codes once; signed in, it lists the
// passkeys, makes new codes, signs out, and deletes the account, and account-standing.ts, loaded
// then, shows what the moderators have done to it and the player's reports. Signed in, it also
// lists the player's finished online games, each a link to its page, and loads sync.ts, which
// says whether the teams and settings on this browser are in the account, and it downloads the
// account's data and signs out keeping the teams and settings or removing them. Opened by an app
// shell with `?app=&port=`, it hands the app a one-time code once the player is signed in. It
// loads no part of the rules engine.
import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import type { GameListing } from "@spirecrown/protocol/archive";
import { nameProblem, RECOVERY_CODES, TOKEN } from "@spirecrown/protocol/sign-up";
import { dataFileName } from "@spirecrown/protocol/sync";
import { count, day, gameDay, playerName, SIDE_NAMES } from "@spirecrown/protocol/words";
import {
  account,
  accountData,
  addPasskey,
  appCode,
  checkName,
  deleteAccount,
  gamesOf,
  NAME_PROBLEMS,
  newCodes,
  PROBLEMS,
  recover,
  removePasskey,
  signal,
  signIn,
  signOut,
  signOutOthers,
  signUp,
  wireNameField,
} from "./account-api";
import type { AccountView, Problem } from "./account-api";
import { rememberName, showAccountLink, signedInName } from "./account-link";
import type { Moderated } from "./account-standing";
import { oneAtATime } from "./api";
import { announce, beside, download, find, html, setText } from "./dom";
import { heldSeats } from "./seats";
import type { SiteStore } from "./storage";
import { writeYears } from "./year";

type State = "signed-out" | "codes" | "signed-in" | "app-hand-off";

/** Loads a part of the page once it is needed: what `make` makes of it, or null if it can't load. */
function lazily<Module, Part>(
  load: () => Promise<Module>,
  make: (module: Module) => Part,
): () => Promise<Part | null> {
  let made: Part | null = null;
  return async () => {
    try {
      made ??= make(await load());
    } catch (error) {
      reportError(error);
    }
    return made;
  };
}

/** The app that opened the page, if its `app` is an S256 challenge and its `port` one it may use. */
function appOf(search: string): { challenge: string; port: number } | null {
  const params = new URLSearchParams(search);
  const challenge = params.get("app") ?? "";
  const port = params.get("port") ?? "";
  const valid = TOKEN.test(challenge) && /^\d{4,5}$/.test(port);
  return valid && Number(port) >= 1024 && Number(port) <= 65535
    ? { challenge, port: Number(port) }
    : null;
}

/**
 * Wires the account page and shows the state the server says: signed in, or signed out. The
 * header's name follows each answer. Each new state moves focus to its heading, the status line
 * says what happened, and a problem with a field is shown beside it, with focus moved there.
 */
export async function showAccount(
  doc: Document,
  storage: SiteStore,
  location: Pick<Location, "hostname" | "search">,
  loadStanding = () => import("./account-standing"),
  loadSync = () => import("./sync"),
) {
  const rpId = location.hostname;
  const app = appOf(location.search);
  const status = find(doc, ".account-status");
  const sections: Record<State, HTMLElement> = {
    "signed-out": find(doc, ".signed-out"),
    codes: find(doc, ".codes"),
    "signed-in": find(doc, ".signed-in"),
    "app-hand-off": find(doc, ".app-hand-off"),
  };

  const nameInput = find<HTMLInputElement>(doc, "#name");
  const nameCheck = find(doc, "#name-check");
  const terms = find<HTMLInputElement>(doc, "#terms");
  const termsError = find(doc, "#terms-error");
  const useCode = find<HTMLButtonElement>(doc, ".use-code");
  const codeForm = find<HTMLFormElement>(doc, "#code-form");
  const codeInput = find<HTMLInputElement>(doc, "#code");
  const codeError = find(doc, "#code-error");

  const codeList = find(doc, ".code-list");
  const copied = find(doc, ".copied");
  const saved = find<HTMLInputElement>(doc, "#saved");
  const savedError = find(doc, "#saved-error");
  const claimed = find<HTMLElement>(doc, ".claimed");

  const signedIn = sections["signed-in"];
  const passkeyList = find(signedIn, ".passkey-list");
  const passkeysHeading = find<HTMLElement>(signedIn, "#passkeys-heading");
  const lastNote = find<HTMLElement>(signedIn, ".last-note");
  const made = find<HTMLTimeElement>(signedIn, ".made");
  const unloaded = find<HTMLElement>(signedIn, ".standing-unloaded");
  const gamesSection = find<HTMLElement>(signedIn, ".games");
  const gameList = find(gamesSection, ".game-list");
  const noGames = find<HTMLElement>(gamesSection, ".games-empty");
  const gamesStatus = find(gamesSection, ".games-status");
  const olderGames = find<HTMLButtonElement>(gamesSection, ".older-games");
  const gamesAgain = find<HTMLButtonElement>(gamesSection, ".games-again");
  const gamesHeading = find<HTMLElement>(gamesSection, "#games-heading");
  const syncStatus = find(signedIn, ".sync-status");
  const dataStatus = find(signedIn, ".data-status");
  const forget = find<HTMLInputElement>(signedIn, "#forget");
  const openApp = find<HTMLAnchorElement>(doc, ".open-app");
  const handOffAgain = find<HTMLElement>(doc, ".hand-off-again");

  const dialog = find<HTMLDialogElement>(doc, ".delete-dialog");
  const deleteText = find(dialog, "#delete-text");
  const deleteStatus = find(dialog, ".delete-status");

  const supported = browserSupportsWebAuthn();
  let state: State | null = null;
  /** The account as the server last showed it, and the codes on show. */
  let current: AccountView | null = null;
  let codes: string[] = [];
  /** The cursor of the history's next page, and of the page last asked for: none for the first. */
  let nextGames: string | null = null;
  let askedGames: string | undefined;
  /** A request on its way: buttons pressed meanwhile do nothing. */
  const act = oneAtATime();

  function show(next: State): void {
    for (const [each, section] of Object.entries(sections)) section.hidden = each !== next;
    if (next === state) return;
    state = next;
    find<HTMLElement>(sections[next], "h2").focus();
  }

  /**
   * Says what happened in the status line, under the page's heading, and scrolls it into view, so
   * a player zoomed in on a button low on the page sees the answer.
   */
  function say(words: string): void {
    announce(status, words);
    status.scrollIntoView({ block: "nearest" });
  }
  function remember(name: string | null): void {
    rememberName(storage, name);
    showAccountLink(doc, storage);
  }

  function signedOut(words: string): void {
    current = null;
    remember(null);
    show("signed-out");
    say(words);
  }

  /**
   * Says what went wrong: beside its field, in the status line, or by signing out. A passkey the
   * server doesn't know, `id`, is dropped by the password manager where the browser can ask it,
   * and by the player elsewhere.
   */
  function failed(problem: Problem, id?: string): void {
    if (problem === "signed-out") return signedOut(PROBLEMS["signed-out"]);
    const words = PROBLEMS[problem];
    const told = id === undefined || signal.unknown(rpId, id);
    // A name taken late leaves a passkey just made, which the words have to name.
    const removal = PROBLEMS[problem === "taken-late" ? "remove-new" : "remove-it"];
    const said = told ? words : `${words} ${removal}`;
    if (NAME_PROBLEMS.includes(problem)) return beside(nameInput, nameCheck, said);
    if (problem === "wrong-code") return beside(codeInput, codeError, said);
    say(said);
  }

  function on(selector: string, run: () => Promise<void>): void {
    find(doc, selector).addEventListener("click", act(run));
  }

  function showCodes(shown: string[], words: string, claim = ""): void {
    codes = shown;
    codeList.replaceChildren(
      ...shown.map((code) => html(doc, "li", {}, html(doc, "code", {}, code))),
    );
    saved.checked = false;
    beside(saved, savedError, "", null);
    setText(copied, "");
    claimed.hidden = !claim;
    setText(claimed, claim);
    show("codes");
    say(words);
  }

  /** The passkey's line, numbered so that two added on one day have Remove buttons apart. */
  function passkeyItem(
    passkey: AccountView["passkeys"][number],
    number: number,
    removable: boolean,
  ): HTMLLIElement {
    const added = day(passkey.addedAt);
    const used = passkey.usedAt === null ? "Not used yet." : `Last used ${day(passkey.usedAt)}.`;
    const where = passkey.synced
      ? "Synced by your password manager."
      : "On one device or security key.";
    const item = html(
      doc,
      "li",
      {},
      html(doc, "span", {}, `Passkey ${number}, added ${added}. ${used} ${where}`),
    );
    if (removable) {
      const remove = html(
        doc,
        "button",
        { type: "button", "aria-label": `Remove passkey ${number}, added ${added}` },
        "Remove",
      );
      remove.addEventListener(
        "click",
        act(() => removeKey(passkey.id)),
      );
      item.append(remove);
    }
    return item;
  }

  /** Shows the account, or hands it to the app that opened the page. */
  async function showSignedIn(shown: AccountView): Promise<void> {
    current = shown;
    remember(shown.name);
    for (const who of doc.querySelectorAll(".who")) setText(who, shown.name);
    made.dateTime = new Date(shown.createdAt).toISOString().slice(0, 10);
    setText(made, day(shown.createdAt));
    const removable = shown.passkeys.length > 1;
    passkeyList.replaceChildren(
      ...shown.passkeys.map((each, index) => passkeyItem(each, index + 1, removable)),
    );
    lastNote.hidden = removable;
    setText(
      find(signedIn, ".codes-left"),
      `${shown.codesLeft} of ${RECOVERY_CODES} recovery codes left.`,
    );
    const moderated = await standingPart();
    const told = moderated?.show(shown.standing) ?? false;
    if (app) return handOff(app);
    const arriving = state !== "signed-in";
    show("signed-in");
    if (!arriving) return;
    if (told) moderated?.focus();
    if (shown.standing.closed) return;
    await moderated?.showReports();
    await showGames();
  }

  /**
   * What the moderators have done to the account, loaded once the player is signed in. If it
   * can't load, the account shows without it, and says so.
   */
  const loadedStanding = lazily(loadStanding, ({ createStanding }) =>
    createStanding(doc, signedIn, { act, failed, say, showSignedIn }),
  );
  async function standingPart(): Promise<Moderated | null> {
    const standing = await loadedStanding();
    unloaded.hidden = standing !== null;
    return standing;
  }

  /**
   * The sync of the teams and settings, loaded once the player is signed in, with the Teams and
   * settings line following it. If it can't load, the account shows without it.
   */
  const syncPart = lazily(loadSync, ({ pageSync, syncWords }) => {
    const sync = pageSync();
    sync.onStatus((synced) => setText(syncStatus, syncWords(synced)));
    return sync;
  });

  /** "10 December 2026: won against Guest as North", a link to the game, then ", 42 turns". */
  function gameItem({ id, endedAt, side, opponent, outcome, turns }: GameListing): HTMLLIElement {
    const words = `${gameDay(endedAt)}: ${outcome} against ${playerName(opponent)} as ${SIDE_NAMES[side]}`;
    return html(
      doc,
      "li",
      {},
      html(doc, "a", { href: `/g/${id}` }, words),
      `, ${count(turns, "turn", "turns")}`,
    );
  }

  /**
   * Lists a page of the player's games: the first in place of the list, or with `before`, the
   * next after those shown, with focus on its first. A page that can't be read shows why, with
   * Try again. A button pressed for it that is hidden after passes the focus on: to Try again,
   * or to the first game shown, or with none to the heading.
   */
  async function showGames(before?: string): Promise<void> {
    const pressed = doc.activeElement;
    askedGames = before;
    const read = await gamesOf(before);
    gamesAgain.hidden = read.ok;
    olderGames.hidden = !read.ok || read.data.next === null;
    if (!read.ok) {
      noGames.hidden = true;
      if (pressed === olderGames) gamesAgain.focus();
      return announce(gamesStatus, PROBLEMS[read.problem]);
    }
    setText(gamesStatus, "");
    const items = read.data.games.map(gameItem);
    if (before === undefined) gameList.replaceChildren(...items);
    else gameList.append(...items);
    nextGames = read.data.next;
    noGames.hidden = gameList.children.length > 0;
    if (before !== undefined || pressed === gamesAgain) {
      (items[0]?.querySelector("a") ?? gamesHeading).focus();
    }
  }

  /**
   * Reads the account again after a sign-in, tells the password manager about it, shows it, and
   * syncs: a first sync here says how many of this browser's teams it added to the account.
   */
  async function load(words: string): Promise<boolean> {
    const read = await account();
    if (!read.ok) {
      failed(read.problem);
      return false;
    }
    const { userId, name, passkeys } = read.data;
    signal.accepted(
      rpId,
      userId,
      passkeys.map((each) => each.id),
    );
    signal.user(rpId, userId, name);
    await showSignedIn(read.data);
    say(words);
    const sync = await syncPart();
    const added = (await sync?.signedIn(userId))?.added ?? 0;
    const teams =
      added === 1
        ? "1 team from this browser was added to your account."
        : `${added} teams from this browser were added to your account.`;
    if (words && added > 0) say(`${words} ${teams}`);
    return true;
  }

  /**
   * RFC 8252's hand-off: a one-time code for the app's PKCE challenge, in a link to the app's
   * loopback address. A link, not a redirect, so the player sees which account they hand over.
   */
  async function handOff({ challenge, port }: { challenge: string; port: number }) {
    show("app-hand-off");
    handOffAgain.hidden = true;
    const coded = await appCode(challenge, () => say(PROBLEMS.confirm));
    if (!coded.ok) {
      handOffAgain.hidden = false;
      return failed(coded.problem);
    }
    openApp.href = `http://127.0.0.1:${port}/signed-in?code=${encodeURIComponent(coded.data.code)}`;
    openApp.focus();
  }

  async function addKey(): Promise<void> {
    const added = await addPasskey();
    if (!added.ok) return failed(added.problem);
    await showSignedIn(added.data);
    say("Passkey added.");
  }

  async function removeKey(id: string): Promise<void> {
    const removed = await removePasskey(id, () => say(PROBLEMS.confirm));
    if (!removed.ok) return failed(removed.problem);
    const { userId, passkeys } = removed.data;
    const told = signal.accepted(
      rpId,
      userId,
      passkeys.map((each) => each.id),
    );
    await showSignedIn(removed.data);
    passkeysHeading.focus();
    say(told ? "Passkey removed." : `Passkey removed. ${PROBLEMS["remove-it"]}`);
  }

  // Signed out: a passkey, a recovery code, or a new account.

  on(".sign-in", async () => {
    const signed = await signIn();
    if (!signed.ok) return failed(signed.problem, signed.id);
    await load("You're signed in.");
  });

  useCode.addEventListener("click", () => {
    codeForm.hidden = !codeForm.hidden;
    useCode.setAttribute("aria-expanded", String(!codeForm.hidden));
    if (!codeForm.hidden) codeInput.focus();
  });

  codeForm.addEventListener("submit", (event) => {
    event.preventDefault();
    act(async () => {
      const recovered = await recover(codeInput.value);
      if (!recovered.ok) return failed(recovered.problem);
      beside(codeInput, codeError, "", null);
      codeInput.value = "";
      const left = recovered.data.codesLeft;
      const counted = `${left} ${left === 1 ? "code is" : "codes are"} left`;
      const words = `You're signed in with a recovery code. ${counted}. Add a passkey now so you can sign in without one.`;
      if ((await load(words)) && supported) await addKey();
    })();
  });

  const dropNameCheck = wireNameField(nameInput, nameCheck, checkName);

  on(".sign-up", async () => {
    const name = nameInput.value;
    const broken = nameProblem(name);
    if (broken) return beside(nameInput, nameCheck, PROBLEMS[broken]);
    if (!terms.checked) return beside(terms, termsError, PROBLEMS.terms);
    beside(terms, termsError, "", null);
    // The sign-up checks the name itself; a check still waiting would answer over what it says.
    dropNameCheck();
    const signed = await signUp(name, heldSeats(storage));
    if (!signed.ok) return failed(signed.problem, signed.id);
    remember(signed.data.name);
    const { claimed: playing, kept } = signed.data;
    const claim =
      playing === 0
        ? ""
        : playing === 1
          ? "The online game you're playing here now shows your name."
          : `The ${playing} online games you're playing here now show your name.`;
    const keep =
      kept === 0
        ? ""
        : kept === 1
          ? "Your finished online game from this browser is now kept with your account."
          : `Your ${kept} finished online games from this browser are now kept with your account.`;
    const both = [claim, keep].filter(Boolean).join(" ");
    showCodes(signed.data.codes, "Your account is made, and you're signed in.", both);
  });

  // The codes, shown once.

  on(".copy-codes", async () => {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      announce(copied, "Codes copied.");
    } catch {
      announce(copied, PROBLEMS["copy-failed"]);
    }
  });

  on(".download-codes", async () => {
    const text = [
      `Spirecrown recovery codes for ${signedInName(storage) ?? ""}`,
      day(Date.now()),
      "",
      ...codes,
      "",
      "Each code signs you in once.",
      "",
    ].join("\n");
    download(doc, "spirecrown-recovery-codes.txt", text, "text/plain");
  });

  on(".continue", async () => {
    if (!saved.checked) return beside(saved, savedError, PROBLEMS.unsaved);
    codes = [];
    codeList.replaceChildren();
    await load("");
  });

  // Signed in.

  on(".add-passkey", addKey);

  on(".new-codes", async () => {
    const renewed = await newCodes(() => say(PROBLEMS.confirm));
    if (!renewed.ok) return failed(renewed.problem);
    showCodes(renewed.data.codes, "Your old codes no longer work.");
  });

  on(".download-data", async () => {
    const data = await accountData();
    if (!data.ok && data.problem === "signed-out") return failed(data.problem);
    if (!data.ok) return announce(dataStatus, PROBLEMS[data.problem]);
    const fileName = dataFileName(data.data.account.name, Date.now());
    download(doc, fileName, JSON.stringify(data.data, null, 2), "application/json");
    announce(dataStatus, `Your data is downloaded as ${fileName}.`);
  });

  // The teams and settings come off the browser only once the sign-out has ended, or the session
  // had ended already.
  on(".sign-out", async () => {
    const sync = await syncPart();
    const remove = forget.checked && sync !== null;
    await sync?.signingOut();
    const ended = await signOut();
    if (!ended.ok && ended.problem !== "signed-out") return failed(ended.problem);
    const unsent = sync?.signedOut(remove) ?? 0;
    forget.checked = false;
    const stay =
      unsent === 1
        ? "1 change hadn't reached your account, so it stays on this browser."
        : `${unsent} changes hadn't reached your account, so they stay on this browser.`;
    signedOut(
      !remove
        ? "You're signed out."
        : unsent === 0
          ? "You're signed out, and your teams and settings are removed from this browser."
          : `You're signed out. ${stay}`,
    );
  });

  on(".sign-out-others", async () => {
    const ended = await signOutOthers();
    if (!ended.ok) return failed(ended.problem);
    say("You're signed out everywhere else.");
  });

  on(".older-games", () => showGames(nextGames ?? undefined));
  on(".games-again", () => showGames(askedGames));

  on(".delete-account", async () => {
    const name = current?.name ?? "";
    setText(
      deleteText,
      `This erases your account, your passkeys, your recovery codes, and the teams and settings kept with your account at once. Your games leave the archive, except games against another account, which stay for that player with you shown as Deleted player. It can't be undone. No one can take the name ${name} after you. The teams and settings on this browser stay here. An online game you're playing keeps your name until it ends.`,
    );
    setText(deleteStatus, "");
    dialog.showModal();
  });

  on(".confirm-delete", async () => {
    const userId = current?.userId ?? "";
    const deleted = await deleteAccount(() => announce(deleteStatus, PROBLEMS.confirm));
    if (!deleted.ok && deleted.problem !== "signed-out") {
      return announce(deleteStatus, PROBLEMS[deleted.problem]);
    }
    dialog.close();
    if (!deleted.ok) return failed(deleted.problem);
    // The account the ledger synced with is gone; the teams and settings stay on this browser.
    (await syncPart())?.forget();
    // An empty list hides every passkey for the account in the password manager.
    const told = signal.accepted(rpId, userId, []);
    signedOut(
      told
        ? "Your account is deleted."
        : "Your account is deleted. You can now remove the Spirecrown passkey from your password manager.",
    );
  });

  on(".hand-off-again button", async () => {
    if (app) await handOff(app);
  });

  // The first answer chooses the state.

  writeYears(doc);
  showAccountLink(doc, storage);
  for (const element of doc.querySelectorAll<HTMLElement>(".passkey-only")) {
    element.hidden = !supported;
  }
  const read = await account();
  if (read.ok) {
    // Showing the account remembers its name, which the sync needs.
    const shown = showSignedIn(read.data);
    void syncPart().then((sync) => sync?.signedIn(read.data.userId));
    return shown;
  }
  const wasSignedIn = signedInName(storage) !== null;
  if (read.problem === "signed-out") {
    signedOut(wasSignedIn ? PROBLEMS["signed-out"] : "");
  } else {
    show("signed-out");
    failed(read.problem);
  }
  if (!supported) say(PROBLEMS.unsupported);
}
