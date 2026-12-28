// The privacy policy's lists of what a player does that counts against AUTH_LIMIT,
// ARCHIVE_LIMIT, and SYNC_LIMIT, and that D1 keeps a request for, held to the routes. The rest of the policy is checked in
// web/tests/privacy.test.ts, which can't load the routes' Worker types.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROUTES } from "../src/api";

const POLICY = readFileSync(new URL("../../web/privacy.html", import.meta.url), "utf8");

/** The words of the policy's line bound to this name, without tags, each run of spaces one. */
function line(binding: string): string {
  const html = new RegExp(`<p data-binding="${binding}">([\\s\\S]*?)</p>`).exec(POLICY)?.[1];
  return (html ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The things a player does, from a list such as "make an account, sign in, or send a report". */
const doings = (list: string | undefined) => new Set(list?.split(/, (?:or |and )?/));

/** What a player does that sends each route AUTH_LIMIT counts, in the policy's words. */
const LIMITED: Record<string, string> = {
  "POST /api/accounts/name": "make an account",
  "POST /api/sign-up/options": "make an account",
  "POST /api/sign-up": "make an account",
  "POST /api/sign-in/options": "sign in",
  "POST /api/sign-in": "sign in",
  "POST /api/sign-in/recovery": "sign in",
  "POST /api/app/token": "sign in",
  "POST /api/account/passkeys/options": "add a passkey",
  "POST /api/account/passkeys": "add a passkey",
  "POST /api/account/confirm/options": "confirm it's you",
  "POST /api/account/confirm": "confirm it's you",
  "POST /api/mod/confirm/options": "confirm it's you",
  "POST /api/mod/confirm": "confirm it's you",
  "POST /api/account/name": "choose a new name",
  "POST /api/reports": "send a report",
  "GET /api/account/data": "download your data",
};

/** What a signed-in account does that sends each route SYNC_LIMIT counts, in the policy's words. */
const PER_ACCOUNT: Record<string, string> = {
  "POST /api/sync": "sync requests",
  "POST /api/push": "its pages' sends of a push subscription",
  "POST /api/daily": "the daily games it starts",
  "POST /api/tournaments": "the tournaments it creates",
};

describe("privacy", () => {
  it("privacy: the requests the policy says AUTH_LIMIT counts are the routes it limits", () => {
    const limited = Object.entries(ROUTES).filter(([, route]) => route.limited === "AUTH_LIMIT");
    expect(limited.map(([key]) => key).sort()).toEqual(Object.keys(LIMITED).sort());
    const counted = /^When you (.*), Cloudflare counts these requests/.exec(line("AUTH_LIMIT"));
    expect(doings(counted?.[1])).toEqual(new Set(Object.values(LIMITED)));
  });

  it("privacy: the requests the policy says SYNC_LIMIT counts are the routes it counts by account", () => {
    const counted = Object.entries(ROUTES).filter(([, route]) => route.perAccount);
    expect(counted.map(([key]) => key).sort()).toEqual(Object.keys(PER_ACCOUNT).sort());
    const said = /^While you're signed in, Cloudflare counts your account's (.*) in the last/.exec(
      line("SYNC_LIMIT"),
    );
    expect(doings(said?.[1])).toEqual(new Set(Object.values(PER_ACCOUNT)));
  });

  it("privacy: the reads the policy says ARCHIVE_LIMIT counts are the routes it limits", () => {
    const limited = Object.entries(ROUTES).filter(([, route]) => route.limited === "ARCHIVE_LIMIT");
    expect(limited.map(([key]) => key).sort()).toEqual([
      "GET /api/account/games",
      "GET /api/daily/arenas",
      "GET /api/games/:id",
      "GET /api/leaderboard",
      "GET /api/players/:name",
      "GET /api/players/:name/games",
      "GET /api/tournaments",
      "GET /api/tournaments/:id",
    ]);
    expect(line("ARCHIVE_LIMIT")).toMatch(
      /^When you open a finished game's page or its picture, a player's profile or its games, the leaderboard, or the tournaments or a tournament's page, or when your account page lists your games or the arenas count the daily games waiting, Cloudflare counts these reads/,
    );
  });

  it("privacy: the requests the policy says D1 keeps for five minutes are the ceremonies", () => {
    const ceremonies = Object.entries(ROUTES).filter(([, route]) => route.ceremony);
    const kept = /While you (.*?), it keeps the request for five minutes/.exec(line("DB"));
    expect(doings(kept?.[1])).toEqual(new Set(ceremonies.map(([key]) => LIMITED[key])));
  });
});
