// The account page's calls to the server and to the browser's passkeys, through SimpleWebAuthn,
// and the live check of a name field. Each call answers `{ ok: true, data }` or
// `{ ok: false, problem }`, and never throws.
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import type {
  AccountData,
  AccountView,
  GameHistory,
  SentReport,
  SignedUp,
} from "@spirecrown/protocol";
import { nameProblem } from "@spirecrown/protocol/sign-up";
import { api, PROBLEMS } from "./api";
import type { Problem, Result } from "./api";
import { beside, setText } from "./dom";

export { api, PROBLEMS } from "./api";
export type { AccountView, Problem, Result };

/** The name check waits this long after the last keystroke, so a typist sends one request. */
const NAME_CHECK_MS = 500;

/** The problems shown beside a field rather than in the status line. */
export const NAME_PROBLEMS: Problem[] = [
  "length",
  "start",
  "end",
  "characters",
  "taken",
  "taken-late",
  "unacceptable",
];

/** What a refused ceremony means: `cancelled`, a passkey already on this device, or neither. */
function refusal(error: unknown, cancelled: Problem): Problem {
  const { name } = error as Error;
  return name === "InvalidStateError"
    ? "exists"
    : name === "NotAllowedError"
      ? cancelled
      : "unverified";
}

/** Makes a passkey with the server's options. */
export async function create(options: PublicKeyCredentialCreationOptionsJSON) {
  try {
    return { ok: true, data: await startRegistration({ optionsJSON: options }) } as const;
  } catch (error) {
    return { ok: false, problem: refusal(error, "cancelled") } as const;
  }
}

/** Uses a passkey with the server's options. */
export async function use(options: PublicKeyCredentialRequestOptionsJSON) {
  try {
    return { ok: true, data: await startAuthentication({ optionsJSON: options }) } as const;
  } catch (error) {
    return { ok: false, problem: refusal(error, "sign-in-cancelled") } as const;
  }
}

interface SignalApi {
  signalUnknownCredential(details: { rpId: string; credentialId: string }): Promise<void>;
  signalAllAcceptedCredentials(details: {
    rpId: string;
    userId: string;
    allAcceptedCredentialIds: string[];
  }): Promise<void>;
  signalCurrentUserDetails(details: {
    rpId: string;
    userId: string;
    name: string;
    displayName: string;
  }): Promise<void>;
}

/**
 * Calls one of the WebAuthn Signal API's methods, which tell the password manager what the server
 * knows. Whether the browser has it: without it, nothing happens.
 */
function sent<K extends keyof SignalApi>(method: K, details: Parameters<SignalApi[K]>[0]): boolean {
  const credentials = globalThis.PublicKeyCredential as unknown as Partial<SignalApi> | undefined;
  const call = credentials?.[method] as ((details: unknown) => Promise<void>) | undefined;
  if (typeof call !== "function") return false;
  // A signal is a best effort: the password manager may ignore it.
  call.call(credentials, details).catch(() => undefined);
  return true;
}

/** The Signal API's calls, each skipped where the browser lacks it; each says whether it went. */
export const signal = {
  /** After a sign-in with a passkey the server doesn't know. */
  unknown: (rpId: string, credentialId: string) =>
    sent("signalUnknownCredential", { rpId, credentialId }),
  /** After every sign-in, after a passkey is removed, and, with none, after the account is deleted. */
  accepted: (rpId: string, userId: string, ids: string[]) =>
    sent("signalAllAcceptedCredentials", { rpId, userId, allAcceptedCredentialIds: ids }),
  /** After every sign-in. */
  user: (rpId: string, userId: string, name: string) =>
    sent("signalCurrentUserDetails", { rpId, userId, name, displayName: name }),
};

interface Options<T> {
  challenge: string;
  options: T;
}

/** Runs a request ceremony: the options from `path`, the passkey, then the answer from `then`. */
async function usePasskey<T>(path: string, then: string): Promise<Result<T>> {
  const asked = await api<Options<PublicKeyCredentialRequestOptionsJSON>>(path);
  if (!asked.ok) return asked;
  const used = await use(asked.data.options);
  if (!used.ok) return used;
  return api<T>(then, { body: { challenge: asked.data.challenge, response: used.data } });
}

/** Starts a creation ceremony: the options from `path`, then a new passkey, with the challenge. */
async function makePasskey(path: string, body: object = {}) {
  const asked = await api<Options<PublicKeyCredentialCreationOptionsJSON>>(path, { body });
  if (!asked.ok) return asked;
  const made = await create(asked.data.options);
  if (!made.ok) return made;
  return { ok: true, data: { challenge: asked.data.challenge, response: made.data } } as const;
}

/**
 * Makes an account: the name's options, a new passkey, then the account, claiming these seats.
 * A name taken between the two is `taken-late`, with the new passkey's id, which the server then
 * doesn't know.
 */
export async function signUp(
  name: string,
  seats: { room: string; token: string }[],
): Promise<Result<SignedUp>> {
  const made = await makePasskey("/api/sign-up/options", { name, terms: true });
  if (!made.ok) return made;
  const answer = await api<SignedUp>("/api/sign-up", {
    body: { ...made.data, seats },
  });
  if (answer.ok || answer.problem !== "taken") return answer;
  return { ok: false, problem: "taken-late", id: made.data.response.id };
}

export function signIn(): Promise<Result<{ name: string }>> {
  return usePasskey("/api/sign-in/options", "/api/sign-in");
}

export function recover(code: string): Promise<Result<{ name: string; codesLeft: number }>> {
  return api("/api/sign-in/recovery", { body: { code } });
}

export function signOut(): Promise<Result<unknown>> {
  return api("/api/sign-out");
}

export function signOutOthers(): Promise<Result<unknown>> {
  return api("/api/sign-out/others");
}

export function account(): Promise<Result<AccountView>> {
  return api("/api/account", { method: "GET" });
}

/** Proves it is the player with one of the account's passkeys, so the session is fresh. */
export function confirm(): Promise<Result<AccountView>> {
  return usePasskey("/api/account/confirm/options", "/api/account/confirm");
}

export async function addPasskey(): Promise<Result<AccountView>> {
  const made = await makePasskey("/api/account/passkeys/options");
  return made.ok ? api("/api/account/passkeys", { body: made.data }) : made;
}

/**
 * Runs a change that needs a fresh session; if the server asks, it confirms with a passkey, after
 * `confirming` tells the player why, and tries once more.
 */
async function confirmed<T>(
  run: () => Promise<Result<T>>,
  confirming: () => void,
): Promise<Result<T>> {
  const first = await run();
  if (first.ok || first.problem !== "confirm") return first;
  confirming();
  const proof = await confirm();
  return proof.ok ? run() : proof;
}

export function removePasskey(id: string, confirming: () => void): Promise<Result<AccountView>> {
  const path = `/api/account/passkeys/${encodeURIComponent(id)}`;
  return confirmed(() => api(path, { method: "DELETE" }), confirming);
}

export function newCodes(confirming: () => void): Promise<Result<{ codes: string[] }>> {
  return confirmed(() => api("/api/account/codes"), confirming);
}

export function deleteAccount(confirming: () => void): Promise<Result<unknown>> {
  return confirmed(() => api("/api/account", { method: "DELETE" }), confirming);
}

/** Whether a name can be used for a new account: null, or why not. */
export function checkName(name: string): Promise<Result<{ problem: Problem | null }>> {
  return api("/api/accounts/name", { body: { name } });
}

/**
 * A one-time code for the app that opened this page, for its PKCE challenge. It needs a fresh
 * session, so if the server asks, the player confirms with a passkey first.
 */
export function appCode(
  challenge: string,
  confirming: () => void,
): Promise<Result<{ code: string }>> {
  return confirmed(() => api("/api/app/code", { body: { challenge } }), confirming);
}

/** Takes the name the player chose after a moderator reset theirs. */
export function rename(name: string): Promise<Result<AccountView>> {
  return api("/api/account/name", { body: { name } });
}

/** Everything the account holds, for "Download my data". */
export function accountData(): Promise<Result<AccountData>> {
  return api("/api/account/data", { method: "GET" });
}

/** The player's last 20 reports, newest first, each with whether a moderator acted on it. */
export function sentReports(): Promise<Result<SentReport[]>> {
  return api("/api/reports", { method: "GET" });
}

/** A page of the account's games, newest first; `before` is the cursor the last page gave. */
export function gamesOf(before?: string): Promise<Result<GameHistory>> {
  const after = before === undefined ? "" : `?before=${encodeURIComponent(before)}`;
  return api(`/api/account/games${after}`, { method: "GET" });
}

/**
 * Proves a moderator with a passkey that checks their fingerprint, face, or PIN, which opens the
 * moderator routes for an hour.
 */
export function confirmModerator(): Promise<Result<{ name: string }>> {
  return usePasskey("/api/mod/confirm/options", "/api/mod/confirm");
}

/**
 * Wires a name field: at each keystroke its line explains the first rule the name breaks, and
 * half a second after typing stops the server says whether it can be used; an answer for a name
 * no longer in the field is dropped. Gives what drops a check still waiting.
 */
export function wireNameField(
  field: HTMLInputElement,
  line: Element,
  check: typeof checkName,
): () => void {
  let checking: ReturnType<typeof setTimeout> | undefined;
  field.addEventListener("input", () => {
    clearTimeout(checking);
    const name = field.value;
    const broken = name ? nameProblem(name) : null;
    beside(field, line, broken ? PROBLEMS[broken] : "", null);
    if (!name || broken) return;
    checking = setTimeout(async () => {
      const checked = await check(name);
      if (field.value !== name) return;
      const problem = checked.ok ? checked.data.problem : checked.problem;
      beside(field, line, problem ? PROBLEMS[problem] : "", null);
      if (!problem) setText(line, "You can use this name.");
    }, NAME_CHECK_MS);
  });
  return () => clearTimeout(checking);
}
