// The account page, /account.html: signed out, it signs in with a passkey or a recovery code, or
// makes an account; after sign-up it shows the recovery codes once; signed in, it lists the
// passkeys, makes new codes, signs out, and deletes the account. Opened by an app shell with
// `?app=&port=`, it hands the app a one-time code once the player is signed in. It loads no part
// of the rules engine.
import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { nameProblem, RECOVERY_CODES, TOKEN } from "@spirecrown/protocol/sign-up";
import {
  account,
  addPasskey,
  appCode,
  checkName,
  deleteAccount,
  newCodes,
  PROBLEMS,
  recover,
  removePasskey,
  signal,
  signIn,
  signOut,
  signOutOthers,
  signUp,
} from "./account-api";
import type { AccountView, Problem } from "./account-api";
import { rememberName, showAccountLink, signedInName } from "./account-link";
import { announce, find, html, setText } from "./dom";
import { heldSeats } from "./seats";
import type { SiteStore } from "./storage";
import { writeYears } from "./year";

type State = "signed-out" | "codes" | "signed-in" | "app-hand-off";

/** The name check waits this long after the last keystroke, so a typist sends one request. */
const NAME_CHECK_MS = 500;

/** The problems shown beside a field rather than in the status line. */
const NAME_PROBLEMS: Problem[] = [
  "length",
  "start",
  "end",
  "characters",
  "taken",
  "taken-late",
  "unacceptable",
];

/** How long a download's object URL is kept, so the browser has it while the download starts. */
const DOWNLOAD_MS = 40_000;

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** "9 December 2026". */
function day(at: number): string {
  return DAY.format(new Date(at));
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
  /** A request on its way: buttons pressed meanwhile do nothing. */
  let busy = false;

  function show(next: State): void {
    for (const [each, section] of Object.entries(sections)) section.hidden = each !== next;
    if (next === state) return;
    state = next;
    find<HTMLElement>(sections[next], "h2").focus();
  }

  /** Shows the words beside the control, or clears them, and marks it invalid while they show. */
  function beside(control: HTMLInputElement, line: Element, words: string, focus = true): void {
    setText(line, words);
    if (words) control.setAttribute("aria-invalid", "true");
    else control.removeAttribute("aria-invalid");
    if (words && focus) control.focus();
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

  /** Runs one request at a time, so a second press doesn't start a second ceremony. */
  function act(run: () => Promise<void>): () => void {
    return () => {
      if (busy) return;
      busy = true;
      run().finally(() => (busy = false));
    };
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
    beside(saved, savedError, "", false);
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
    if (app) return handOff(app);
    show("signed-in");
  }

  /** Reads the account again after a sign-in, tells the password manager about it, and shows it. */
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
      beside(codeInput, codeError, "", false);
      codeInput.value = "";
      const left = recovered.data.codesLeft;
      const counted = `${left} ${left === 1 ? "code is" : "codes are"} left`;
      const words = `You're signed in with a recovery code. ${counted}. Add a passkey now so you can sign in without one.`;
      if ((await load(words)) && supported) await addKey();
    })();
  });

  let checking: ReturnType<typeof setTimeout> | undefined;
  nameInput.addEventListener("input", () => {
    clearTimeout(checking);
    const name = nameInput.value;
    const broken = name ? nameProblem(name) : null;
    beside(nameInput, nameCheck, broken ? PROBLEMS[broken] : "", false);
    if (!name || broken) return;
    checking = setTimeout(async () => {
      const checked = await checkName(name);
      // An answer for a name no longer in the field is dropped.
      if (nameInput.value !== name) return;
      const problem = checked.ok ? checked.data.problem : checked.problem;
      beside(nameInput, nameCheck, problem ? PROBLEMS[problem] : "", false);
      if (!problem) setText(nameCheck, "You can use this name.");
    }, NAME_CHECK_MS);
  });

  on(".sign-up", async () => {
    const name = nameInput.value;
    const broken = nameProblem(name);
    if (broken) return beside(nameInput, nameCheck, PROBLEMS[broken]);
    if (!terms.checked) return beside(terms, termsError, PROBLEMS.terms);
    beside(terms, termsError, "", false);
    // The sign-up checks the name itself; a check still waiting would answer over what it says.
    clearTimeout(checking);
    const signed = await signUp(name, heldSeats(storage));
    if (!signed.ok) return failed(signed.problem, signed.id);
    remember(signed.data.name);
    const count = signed.data.claimed;
    const claim =
      count === 0
        ? ""
        : count === 1
          ? "The online game you're playing here now shows your name."
          : `The ${count} online games you're playing here now show your name.`;
    showCodes(signed.data.codes, "Your account is made, and you're signed in.", claim);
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
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    html(doc, "a", { href: url, download: "spirecrown-recovery-codes.txt" }).click();
    setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_MS);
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

  on(".sign-out", async () => {
    const ended = await signOut();
    if (!ended.ok) return failed(ended.problem);
    signedOut("You're signed out.");
  });

  on(".sign-out-others", async () => {
    const ended = await signOutOthers();
    if (!ended.ok) return failed(ended.problem);
    say("You're signed out everywhere else.");
  });

  on(".delete-account", async () => {
    const name = current?.name ?? "";
    setText(
      deleteText,
      `This erases your account, your passkeys, and your recovery codes at once. It can't be undone. No one can take the name ${name} after you. Teams and games saved on this device stay here. An online game you're playing keeps your name until it ends.`,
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
  if (read.ok) return showSignedIn(read.data);
  const wasSignedIn = signedInName(storage) !== null;
  if (read.problem === "signed-out") {
    signedOut(wasSignedIn ? PROBLEMS["signed-out"] : "");
  } else {
    show("signed-out");
    failed(read.problem);
  }
  if (!supported) say(PROBLEMS.unsupported);
}
