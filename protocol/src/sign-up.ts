// What the account page and the server check alike: the name rules, after lichess's sign-up form
// (lila's `SecurityForm.scala`), how many of a guest's seats sign-up claims, and the shape of a
// token. This module imports nothing, so the account page runs it without loading the rules engine.

export const NAME_MIN = 2;
export const NAME_MAX = 20;

export type NameProblem = "length" | "start" | "end" | "characters";

/** The first of lichess's name rules this name breaks, or null. */
export function nameProblem(name: string): NameProblem | null {
  if (name.length < NAME_MIN || name.length > NAME_MAX) return "length";
  if (!/^[A-Za-z]/.test(name)) return "start";
  if (!/[A-Za-z0-9]$/.test(name)) return "end";
  if (!/^[\w-]+$/.test(name) || /[_-]{2}/.test(name)) return "characters";
  return null;
}

/** Folds the lookalikes of UTS #39 whose two sides are both in the name alphabet. */
function fold(name: string): string {
  return name.replace(/[1I]/g, "l").replaceAll("0", "O").replaceAll("m", "rn");
}

/**
 * The two keys a name is compared by; two names clash when either key is the same. The first is
 * the name lowercased, as lichess compares names (lila's `userId.scala`), so `ALICE` is `Alice`.
 * The second folds the lookalikes of Unicode's `confusables.txt` 18.0.0 whose two sides are both in
 * `[A-Za-z0-9_-]`, all four of them: `1` and `I` to `l`, `0` to `O`, and `m` to `rn`, before
 * lowercasing and again after it, for an `M`. So `AIice` and `a1ice` are `Alice`, and `Mom` is
 * `rnorn`. One key can't hold both: `I` is `i` by case and `l` by look, so it would make every `i`
 * an `l`, and `Ali` would clash with `All`.
 */
export function nameKeys(name: string): [string, string] {
  return [name.toLowerCase(), fold(fold(name).toLowerCase())];
}

/**
 * 32 random bytes in base64url, as a challenge's id, a session token, and an app code are, and as
 * long as an app's PKCE `S256` challenge.
 */
export const TOKEN = /^[\w-]{43}$/;

/** The recovery codes an account has, as Google gives backup codes. */
export const RECOVERY_CODES = 10;

/** The guest's seats in online games a sign-up may claim, newest first. */
export const CLAIM_SEATS = 20;

/** The days a browser keeps a seat token after saving it, longer than any room lasts. */
export const SEAT_KEEP_DAYS = 2;
