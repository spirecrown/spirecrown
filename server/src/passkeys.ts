// WebAuthn ceremonies, through SimpleWebAuthn: the only calls into it. Registration asks for a
// discoverable credential with preferred user verification and no attestation, as passkeys.dev
// advises, and for ES256 and RS256 only; the server requires presence, not verification, except
// where a moderator confirms, which reads the user verification flag.
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransport,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { newToken } from "@spirecrown/protocol";
import type { Ceremony } from "@spirecrown/protocol";
import { CHALLENGE_MS } from "./limits";
import { allowedOrigin } from "./requests";
import type { Account } from "./room";

/** ES256, for platform passkeys, and RS256, for Windows Hello. */
const ALGORITHMS = [-7, -257];

/** Who a ceremony is for: the page's own host and origin. */
export interface RelyingParty {
  id: string;
  origin: string;
}

/** A passkey as D1 keeps it. */
export interface PasskeyRow {
  id: string;
  account_id: string;
  public_key: ArrayBuffer | number[];
  counter: number;
  transports: string;
  synced: number;
  added_at: number;
  used_at: number | null;
}

export type Purpose = "sign-up" | "sign-in" | "add" | "confirm";

/** A challenge as D1 keeps it, with what its purpose needs. */
export interface ChallengeRow {
  challenge: string;
  account_id: string | null;
  new_id: string | null;
  name: string | null;
}

type Options = PublicKeyCredentialCreationOptionsJSON | PublicKeyCredentialRequestOptionsJSON;

/**
 * The relying party for a request: the host and origin of its Origin, when that is allowed and
 * is `https:`, or `http:` on `localhost` for the dev server. Null for any other, such as an app
 * shell's `tauri://localhost`, where no passkey for the site can be used.
 */
export function relyingParty(request: Request, env: Env): RelyingParty | null {
  const allowed = allowedOrigin(request, env);
  if (!allowed) return null;
  const { origin } = allowed;
  const { protocol, hostname } = new URL(origin);
  const secure = protocol === "https:" || (protocol === "http:" && hostname === "localhost");
  return secure ? { id: hostname, origin } : null;
}

function descriptor({ id, transports }: PasskeyRow) {
  return { id, transports: JSON.parse(transports) as AuthenticatorTransport[] };
}

/** The options that create a passkey for the account, none of `exclude` again. */
export function creationOptions(
  rp: RelyingParty,
  user: Account,
  exclude: PasskeyRow[],
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  return generateRegistrationOptions({
    rpName: "Spirecrown",
    rpID: rp.id,
    userName: user.name,
    userID: new TextEncoder().encode(user.id),
    userDisplayName: user.name,
    timeout: CHALLENGE_MS,
    attestationType: "none",
    excludeCredentials: exclude.map(descriptor),
    authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    supportedAlgorithmIDs: ALGORITHMS,
  });
}

/**
 * The options that use a passkey: any of the site's for signing in, the account's to confirm. A
 * moderator's confirmation requires user verification: a fingerprint, face, or PIN.
 */
export function requestOptions(
  rp: RelyingParty,
  allow: PasskeyRow[],
  userVerification: "preferred" | "required" = "preferred",
): Promise<PublicKeyCredentialRequestOptionsJSON> {
  return generateAuthenticationOptions({
    rpID: rp.id,
    allowCredentials: allow.map(descriptor),
    timeout: CHALLENGE_MS,
    userVerification,
  });
}

/** The new passkey's fields if the response made it for this challenge and party, else null. */
export async function checkCreation(
  rp: RelyingParty,
  challenge: string,
  response: Ceremony["response"],
) {
  try {
    const { verified, registrationInfo } = await verifyRegistrationResponse({
      response: response as unknown as RegistrationResponseJSON,
      expectedChallenge: challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.id,
      requireUserVerification: false,
      supportedAlgorithmIDs: ALGORITHMS,
    });
    return verified ? registrationInfo : null;
  } catch {
    return null;
  }
}

/**
 * The passkey's new counter, and whether the authenticator verified its user (the UV flag), if the
 * response used it for this challenge and party, else null.
 */
export async function checkRequest(
  rp: RelyingParty,
  challenge: string,
  response: Ceremony["response"],
  passkey: PasskeyRow,
): Promise<{ counter: number; userVerified: boolean } | null> {
  try {
    const { verified, authenticationInfo } = await verifyAuthenticationResponse({
      response: response as unknown as AuthenticationResponseJSON,
      expectedChallenge: challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.id,
      credential: {
        id: passkey.id,
        publicKey: new Uint8Array(passkey.public_key),
        counter: passkey.counter,
      },
      requireUserVerification: false,
    });
    return verified
      ? { counter: authenticationInfo.newCounter, userVerified: authenticationInfo.userVerified }
      : null;
  } catch {
    return null;
  }
}

/** Stores a challenge for these options, for CHALLENGE_MS, and gives its id with the options. */
export async function issue<T extends Options>(
  db: D1Database,
  purpose: Purpose,
  options: T,
  fields: { accountId?: string; newId?: string; name?: string },
  now: number,
  random: (bytes: number) => Uint8Array,
): Promise<{ challenge: string; options: T }> {
  const id = newToken(random, 32);
  await db
    .prepare(
      "INSERT INTO challenges (id, challenge, purpose, account_id, new_id, name, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      id,
      options.challenge,
      purpose,
      fields.accountId ?? null,
      fields.newId ?? null,
      fields.name ?? null,
      now + CHALLENGE_MS,
    )
    .run();
  return { challenge: id, options };
}

/** Deletes the challenge and gives it, or "expired" if it was used, has run out, or is another's. */
export async function take(
  db: D1Database,
  id: string,
  purpose: Purpose,
  now: number,
): Promise<ChallengeRow | "expired"> {
  const row = await db
    .prepare(
      "DELETE FROM challenges WHERE id = ? AND purpose = ? RETURNING challenge, account_id, new_id, name, expires_at",
    )
    .bind(id, purpose)
    .first<ChallengeRow & { expires_at: number }>();
  return row && row.expires_at > now ? row : "expired";
}
