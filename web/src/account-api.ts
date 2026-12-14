// The account page's only calls to the server and to the browser's passkeys, through
// SimpleWebAuthn, and the words for everything that can go wrong. Each call answers
// `{ ok: true, data }` or `{ ok: false, problem }`, and never throws.
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import type { AccountProblem, AccountView } from "@spirecrown/protocol";
import { apiAddress } from "./address";
import { jsonPost } from "./post";

export type { AccountView };

/** What the server refused, or what went wrong on the way: no network, or a ceremony refused. */
export type Problem =
  | AccountProblem
  | "network"
  /** The player closed the passkey sheet, or it timed out: making a passkey, or using one. */
  | "cancelled"
  | "sign-in-cancelled"
  /** This device already holds a passkey for the account. */
  | "exists"
  /** Another account took the name between its check and the passkey. */
  | "taken-late";

/** What only the page finds wrong, or adds to a problem's words. */
type Noticed = "remove-it" | "remove-new" | "unsaved" | "unsupported" | "copy-failed";

export type Result<T> =
  | { ok: true; data: T }
  /** `id`: the passkey, when the server doesn't know it. */
  | { ok: false; problem: Problem; id?: string };

/** The words for each problem, as the page shows them, beside a field or in the status line. */
export const PROBLEMS: Record<Problem | Noticed, string> = {
  length: "The name must be 2 to 20 characters.",
  start: "The name must start with a letter.",
  end: "The name must end with a letter or a number.",
  characters:
    "The name can only have letters, numbers, underscores, and hyphens, with no two underscores or hyphens in a row.",
  taken: "That name is taken. Try another.",
  "taken-late": "That name was just taken. Choose another.",
  unacceptable: "That name isn't allowed. Choose another.",
  terms: "Agree to the Terms of service to make an account.",
  cancelled: "The passkey wasn't made: it was cancelled or took too long. Try again.",
  "sign-in-cancelled": "Sign-in was cancelled or took too long. Try again.",
  exists: "This device already has a passkey for your account.",
  "unknown-passkey":
    "That passkey isn't for any Spirecrown account. It may be one you removed, or from an account that was deleted.",
  "remove-it": "Remove it from your password manager.",
  "remove-new": "Remove the passkey you just made from your password manager.",
  expired: "That took too long. Try again.",
  unverified: "The passkey couldn't be checked. Try again, or use another passkey.",
  "wrong-code": "That recovery code isn't right, or it has been used. Check it and try again.",
  unsaved: "Save the codes first: copy or download them, then tick the box.",
  unsupported: "This browser can't use passkeys. Use a recent Safari, Chrome, Edge, or Firefox.",
  rate: "Too many tries from your network. Wait a minute and try again.",
  network: "Spirecrown couldn't be reached. Check your connection and try again.",
  "signed-out": "You were signed out. Sign in again.",
  "last-passkey": "This is your only passkey. Add another before removing it.",
  confirm: "Confirm it's you with your passkey.",
  "copy-failed": "Copying didn't work here. Select the codes and copy them, or download them.",
  // The page never sends these: the server's answer to a request it didn't expect.
  malformed: "Something went wrong. Reload the page and try again.",
  origin: "Something went wrong. Reload the page and try again.",
};

/** A request to an account route, at the protocol's version, its body as JSON for a `POST`. */
export async function api<T>(
  path: string,
  { method = "POST", body = {} }: { method?: string; body?: object } = {},
): Promise<Result<T>> {
  let response: Response;
  try {
    response = await fetch(apiAddress(path), method === "POST" ? jsonPost(body) : { method });
  } catch {
    return { ok: false, problem: "network" };
  }
  if (response.status === 429) return { ok: false, problem: "rate" };
  const data = (await response.json().catch(() => ({}))) as T & { problem?: Problem; id?: string };
  if (response.ok) return { ok: true, data };
  return { ok: false, problem: data.problem ?? "malformed", ...(data.id && { id: data.id }) };
}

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
): Promise<Result<{ name: string; codes: string[]; claimed: number }>> {
  const made = await makePasskey("/api/sign-up/options", { name, terms: true });
  if (!made.ok) return made;
  const answer = await api<{ name: string; codes: string[]; claimed: number }>("/api/sign-up", {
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
