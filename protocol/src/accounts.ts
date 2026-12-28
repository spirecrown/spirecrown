import * as z from "zod";
import { ROOM_ID, SEAT_TOKEN } from "./ids";
import { parseWith } from "./messages";
import { CLAIM_SEATS, TOKEN } from "./sign-up";
import { fits, SYNC_ITEMS, SYNC_KINDS } from "./sync";
import type { Standing } from "./moderation-views";
import type { SyncItem, SyncRequest } from "./sync";
import type { NameProblem } from "./sign-up";

/** What an account route answers, as `{ problem }`, when it refuses. */
export type AccountProblem =
  | NameProblem
  | "malformed"
  | "origin"
  | "rate"
  | "signed-out"
  | "confirm"
  | "expired"
  | "unverified"
  | "unknown-passkey"
  | "wrong-code"
  | "taken"
  | "unacceptable"
  | "terms"
  | "last-passkey"
  | "closed"
  | "not-moderator"
  | "verify"
  | "self"
  | "guest"
  | "no-seat"
  /** The account is already in DAILY_GAMES daily games. */
  | "daily-limit"
  | "gone"
  | "reported"
  | "reports-today"
  | "not-due"
  | "not-found"
  | "state"
  | "other-account"
  | "teams-full"
  /** The account created TOURNAMENTS_PER_DAY tournaments in the last day. */
  | "tournament-limit"
  /** A cancel of a tournament that has begun. */
  | "started"
  /** No game in the archive has this id. */
  | "no-game"
  /** This server has no VAPID key, so it sends no notifications. */
  | "push-off"
  /** The subscription's endpoint isn't on a push service the server knows. */
  | "push-service";

export interface PasskeyView {
  id: string;
  addedAt: number;
  usedAt: number | null;
  /** Whether the password manager syncs it: WebAuthn's backup-state flag. */
  synced: boolean;
}

export interface AccountView {
  name: string;
  /** The WebAuthn user handle in base64url, for the page's Signal API calls. */
  userId: string;
  createdAt: number;
  passkeys: PasskeyView[];
  codesLeft: number;
  /** Whether the session proved itself recently enough to remove a passkey, renew codes, or delete. */
  fresh: boolean;
  /** What the moderators have done to the account, and whether it is a moderator's. */
  standing: Standing;
}

/**
 * What `POST /api/sign-up` answers: the account's name, its recovery codes to show once, the
 * seats in play it claimed, and the finished games it kept.
 */
export interface SignedUp {
  name: string;
  codes: string[];
  claimed: number;
  kept: number;
}

const name = z.string().max(64);

/** A WebAuthn response as the browser gives it; SimpleWebAuthn checks the rest. */
const credential = z.looseObject({
  id: z.string(),
  rawId: z.string(),
  type: z.literal("public-key"),
  response: z.looseObject({}),
});

const nameCheck = z.strictObject({ name });

// `terms: false` parses, so that the route can refuse it as `terms`.
const signUpStart = z.strictObject({ name, terms: z.boolean() });

const ceremony = z.strictObject({ challenge: z.string().regex(TOKEN), response: credential });
export type Ceremony = z.infer<typeof ceremony>;

const signUp = ceremony.extend({
  seats: z
    .array(z.strictObject({ room: z.string().regex(ROOM_ID), token: z.string().regex(SEAT_TOKEN) }))
    .max(CLAIM_SEATS),
});
export type SignUp = z.infer<typeof signUp>;

const recovery = z.strictObject({ code: z.string().max(64) });

const appCode = z.strictObject({ challenge: z.string().regex(TOKEN) });

// The verifier's pattern is RFC 7636's.
const appToken = z.strictObject({
  code: z.string().regex(TOKEN),
  verifier: z.string().regex(/^[\w.~-]{43,128}$/),
});

const syncItem: z.ZodType<SyncItem> = z
  .strictObject({
    kind: z.enum(SYNC_KINDS),
    key: z.string(),
    value: z.string().nullable(),
    at: z.number(),
  })
  .refine(fits);

const sync: z.ZodType<SyncRequest> = z.strictObject({
  user: z
    .string()
    .regex(/^[\w-]{1,64}$/)
    .optional(),
  items: z.array(syncItem).max(SYNC_ITEMS),
});

/** The body of `POST /api/accounts/name`, and of `POST /api/account/name` after a name reset. */
export function parseNameCheck(text: string): z.infer<typeof nameCheck> | null {
  return parseWith(nameCheck, text);
}

/** The body of `POST /api/sign-up/options`. */
export function parseSignUpStart(text: string): z.infer<typeof signUpStart> | null {
  return parseWith(signUpStart, text);
}

/** The body of a ceremony's second request: the challenge's id and the browser's response. */
export function parseCeremony(text: string): Ceremony | null {
  return parseWith(ceremony, text);
}

/** The body of `POST /api/sign-up`: a ceremony and the guest's seats to claim, at most 20. */
export function parseSignUp(text: string): SignUp | null {
  return parseWith(signUp, text);
}

/** The body of `POST /api/sign-in/recovery`. */
export function parseRecovery(text: string): z.infer<typeof recovery> | null {
  return parseWith(recovery, text);
}

/** The body of `POST /api/app/code`: the app's PKCE `S256` challenge. */
export function parseAppCode(text: string): z.infer<typeof appCode> | null {
  return parseWith(appCode, text);
}

/** The body of `POST /api/app/token`: the app's one-time code and its PKCE verifier. */
export function parseAppToken(text: string): z.infer<typeof appToken> | null {
  return parseWith(appToken, text);
}

/** The body of `POST /api/sync`: the ledger's account, and at most SYNC_ITEMS items. */
export function parseSync(text: string): SyncRequest | null {
  return parseWith(sync, text);
}
