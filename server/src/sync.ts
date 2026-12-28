// Teams and settings that follow the account: `POST /api/sync` merges a device's changes and
// answers every item, and `GET /api/account/data` gives the account's data.
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import {
  dataFileName,
  mergeSync,
  parseSync,
  readTeamValue,
  SETTINGS_MAX,
  TEAMS_MAX,
} from "@spirecrown/protocol";
import type { AccountData, SyncItem } from "@spirecrown/protocol";
import { codesLeft, passkeysOf, userIdOf } from "./accounts";
import { gamesData } from "./archive";
import { dailyData } from "./daily";
import { tournamentData } from "./tournaments";
import { SYNC_BYTES } from "./limits";
import { moderated, noticesOf } from "./moderation";
import type { ModeratedRow } from "./moderation";
import { ratingData } from "./ratings";
import { sentBy } from "./reports";
import { answer, isModerator, malformed, problem } from "./routes";
import type { Context, Route } from "./routes";
import { notificationData } from "./subscriptions";

/** Stores each item of the JSON array `?2` for the account `?1`, as what follows it says. */
const INSERT = `INSERT INTO synced (account_id, kind, key, value, at)
  SELECT ?1, j.value ->> '$.kind', j.value ->> '$.key', j.value ->> '$.value', j.value ->> '$.at'
  FROM json_each(?2) AS j WHERE true ON CONFLICT (account_id, kind, key) DO`;

/**
 * The stamped items: each replaces the account's own only where it is newer, the WHERE repeating
 * `newer`, so that two syncs at once can't put an older value over a newer one. SQLite compares
 * text by its UTF-8 bytes, which is code point order.
 */
export const UPSERT = `${INSERT} UPDATE SET value = excluded.value, at = excluded.at
  WHERE excluded.at > synced.at
  OR (excluded.at = synced.at AND coalesce(excluded.value, '') > coalesce(synced.value, ''))`;

/** A first sync's items, stamped with the server's clock: only where the account has none. */
const FILL = `${INSERT} NOTHING`;

/** Forgets the account `?1`'s deleted teams whose keys are in the JSON array `?2`. */
const FORGET = `DELETE FROM synced WHERE account_id = ?1 AND kind = 'team' AND value IS NULL
  AND key IN (SELECT value FROM json_each(?2))`;

/** Every item the account has, deletions included. */
export async function itemsOf(db: D1Database, accountId: string): Promise<SyncItem[]> {
  const { results } = await db
    .prepare("SELECT kind, key, value, at FROM synced WHERE account_id = ?")
    .bind(accountId)
    .all<SyncItem>();
  return results;
}

/** Merges the device's items into the account's, as mergeSync says, and answers them all. */
async function sync({ body, db, now, signed }: Context): Promise<Response> {
  const parsed = parseSync(body);
  if (!parsed) return malformed();
  const { id } = signed.account;
  const user = userIdOf(id);
  if (parsed.user !== undefined && parsed.user !== user) return problem(409, "other-account");

  const { items, stamped, filled, forgotten, added } = mergeSync(
    await itemsOf(db, id),
    parsed.items,
    now,
  );
  const teams = items.filter(({ kind, value }) => kind === "team" && value !== null).length;
  if (teams > TEAMS_MAX) return problem(409, "teams-full", { over: teams - TEAMS_MAX });
  if (items.filter(({ kind }) => kind === "setting").length > SETTINGS_MAX) return malformed();
  const writes = [
    [UPSERT, stamped],
    [FILL, filled],
    [FORGET, forgotten],
  ] as const;
  const statements = writes
    .filter(([, rows]) => rows.length > 0)
    .map(([sql, rows]) => db.prepare(sql).bind(id, JSON.stringify(rows)));
  if (statements.length > 0) await db.batch(statements);
  return answer({ user, now, items, added });
}

const iso = (at: number) => new Date(at).toISOString();

/**
 * Everything the account holds, as one JSON file to keep, leaving out secrets and other people's
 * data.
 */
async function accountData({ db, now, signed }: Context): Promise<Response> {
  const { id } = signed.account;
  const [
    account,
    moderator,
    passkeys,
    sessions,
    codes,
    items,
    games,
    ratings,
    notices,
    reports,
    notifications,
    daily,
    tournaments,
  ] = await Promise.all([
    db
      .prepare(
        "SELECT name, created_at, closed_at, muted_until, rename_due FROM accounts WHERE id = ?",
      )
      .bind(id)
      .first<ModeratedRow & { name: string; created_at: number }>(),
    isModerator(db, id),
    passkeysOf(db, id),
    db
      .prepare(
        "SELECT created_at, expires_at FROM sessions WHERE account_id = ? ORDER BY created_at",
      )
      .bind(id)
      .all<{ created_at: number; expires_at: number }>(),
    codesLeft(db, id),
    itemsOf(db, id),
    gamesData(db, id),
    ratingData(db, id),
    noticesOf(db, id),
    sentBy(db, id),
    notificationData(db, id),
    dailyData(db, id),
    tournamentData(db, id),
  ]);
  const name = account?.name ?? signed.account.name;
  const { closed, mutedUntil, renameDue } = moderated(account, now);
  const data: AccountData = {
    format: "spirecrown-account-data",
    version: 1,
    exportedAt: iso(now),
    about: "https://spirecrown.com/privacy.html",
    account: {
      name,
      createdAt: iso(account?.created_at ?? 0),
      moderator,
      closed,
      mutedUntil: mutedUntil === null ? null : iso(mutedUntil),
      renameDue,
    },
    passkeys: passkeys.map((each) => ({
      id: each.id,
      addedAt: iso(each.added_at),
      usedAt: each.used_at === null ? null : iso(each.used_at),
      synced: each.synced === 1,
      transports: JSON.parse(each.transports) as string[],
      publicKey: isoBase64URL.fromBuffer(new Uint8Array(each.public_key)),
    })),
    signIns: sessions.results.map((each) => ({
      startedAt: iso(each.created_at),
      endsAt: iso(each.expires_at),
    })),
    recoveryCodesLeft: codes,
    teams: items.flatMap(({ kind, key, value, at }) => {
      const team = kind === "team" && value !== null ? readTeamValue(value) : null;
      return team ? [{ id: key, ...team, changedAt: iso(at) }] : [];
    }),
    settings: Object.fromEntries(
      items.flatMap(({ kind, key, value }) =>
        kind === "setting" && value !== null ? [[key, value]] : [],
      ),
    ),
    games,
    ...ratings,
    notices: notices.map((each) => ({
      ...each,
      at: iso(each.at),
      endsAt: each.endsAt === null ? null : iso(each.endsAt),
    })),
    reportsSent: reports.map((each) => ({
      ...each,
      at: iso(each.at),
      resolvedAt: each.resolvedAt === null ? null : iso(each.resolvedAt),
    })),
    notifications,
    daily,
    tournaments: tournaments.played.map((each) => ({ ...each, endedAt: iso(each.endedAt) })),
    tournamentsCreated: tournaments.created.map((each) => ({
      ...each,
      startsAt: iso(each.startsAt),
    })),
  };
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="${dataFileName(name, now)}"`,
    },
  });
}

export const SYNC_ROUTES: Record<string, Route> = {
  "POST /api/sync": { needs: "session", perAccount: true, bytes: SYNC_BYTES, handle: sync },
  "GET /api/account/data": {
    limited: "AUTH_LIMIT",
    needs: "session",
    forClosed: true,
    handle: accountData,
  },
};
