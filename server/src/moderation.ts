// The moderators' routes: confirming with a passkey that verifies its user, the queue of reported
// accounts, an account's case, a report's game, the log, and the actions. Each action is one batch:
// the change, its log row, and the reports it resolves are stored together or not at all. The
// log's triggers, in migrations/0002_moderation.sql, refuse to change it.
import { nameKeys, newId, parseAction, REPORT_REASONS } from "@spirecrown/protocol";
import type {
  Action,
  ActionBody,
  CaseView,
  LogEntry,
  Notice,
  QueueEntry,
  ReportView,
  Standing,
} from "@spirecrown/protocol";
import { accountByName, confirmOptions, nameTaken, retireName, usedPasskey } from "./accounts";
import { ratingView, START } from "./glicko";
import { DAY_MS } from "./limits";
import { unacceptable } from "./names";
import { RATING_COLUMNS, ratedOf, RESET } from "./ratings";
import type { RatingRow } from "./ratings";
import { randomBytes } from "./rooms";
import { answer, isModerator, malformed, problem } from "./routes";
import type { Context, Route } from "./routes";
import { markFresh } from "./sessions";

/** The reports and log rows a case shows, and the log rows a page of the log holds. */
const SHOWN = 50;

/** The notices an account's own page shows. */
const NOTICES = 10;

/** Placeholders drawn before giving up on finding one no account has. */
const PLACEHOLDER_TRIES = 5;

/** The actions a player reads about on their own account page. */
const NOTICED = ["rename", "mute", "unmute", "close", "reopen", "reset-rating"];

/**
 * What each action needs of the account, as SQL on its `accounts` row (`?2` is now): the state the
 * moderator saw when they chose it. And whether it resolves the account's open reports.
 */
const ACTS: Record<Action, { when: string; resolves: boolean }> = {
  rename: { when: "rename_due = 0", resolves: true },
  mute: { when: "1", resolves: true },
  unmute: { when: "muted_until > ?2", resolves: false },
  close: { when: "closed_at IS NULL", resolves: true },
  reopen: { when: "closed_at IS NOT NULL", resolves: false },
  dismiss: {
    when: "EXISTS (SELECT 1 FROM reports WHERE reported_id = accounts.id AND resolved_at IS NULL)",
    resolves: true,
  },
  "reset-rating": { when: "rated_at IS NOT NULL", resolves: true },
};

const LOG_COLUMNS = `id, at, moderator_name AS moderatorName, account_name AS accountName, action,
  term, reason, ends_at AS endsAt, new_name AS newName, reports`;

/** `Player-` and six random Crockford base32 characters, drawn again while the word list refuses it. */
export function placeholderName(random: (bytes: number) => Uint8Array): string {
  for (;;) {
    const name = `Player-${newId(random, 6).toUpperCase()}`;
    if (!unacceptable(name)) return name;
  }
}

/** A placeholder no account has and no retired name holds. */
async function freePlaceholder(db: D1Database): Promise<string> {
  for (let tries = 0; tries < PLACEHOLDER_TRIES; tries++) {
    const name = placeholderName(randomBytes);
    if (!(await nameTaken(db, name))) return name;
  }
  throw new Error(`No free placeholder name in ${PLACEHOLDER_TRIES} draws.`);
}

/** The columns of an account's row that hold how the moderators have left it. */
export interface ModeratedRow {
  closed_at: number | null;
  muted_until: number | null;
  rename_due: number;
}

/** How the moderators have left the account, from its row: a mute only while it lasts. */
export function moderated(
  row: ModeratedRow | null,
  now: number,
): Pick<Standing, "closed" | "mutedUntil" | "renameDue"> {
  const mutedUntil = row?.muted_until ?? null;
  return {
    closed: (row?.closed_at ?? null) !== null,
    mutedUntil: mutedUntil !== null && mutedUntil > now ? mutedUntil : null,
    renameDue: row?.rename_due === 1,
  };
}

/** The account's notices, newest first: the last `limit`, or every one. */
export async function noticesOf(
  db: D1Database,
  accountId: string,
  limit?: number,
): Promise<Notice[]> {
  // SQLite reads a negative LIMIT as none.
  const { results } = await db
    .prepare(
      `SELECT at, action, term, reason, ends_at AS endsAt, account_name AS oldName,
       new_name AS newName FROM mod_log
       WHERE account_id = ? AND action IN (${NOTICED.map(() => "?").join(", ")})
       ORDER BY id DESC LIMIT ?`,
    )
    .bind(accountId, ...NOTICED, limit ?? -1)
    .all<Notice>();
  return results;
}

/** The account's standing as its own page shows it. */
export async function standingOf(
  db: D1Database,
  accountId: string,
  now: number,
): Promise<Standing> {
  const [account, moderator, notices] = await Promise.all([
    db
      .prepare("SELECT closed_at, muted_until, rename_due FROM accounts WHERE id = ?")
      .bind(accountId)
      .first<ModeratedRow>(),
    isModerator(db, accountId),
    noticesOf(db, accountId, NOTICES),
  ]);
  return { ...moderated(account, now), moderator, notices };
}

/** The account as a moderator sees it, with its reports, open first, and its log rows. */
async function caseOf(db: D1Database, accountId: string, now: number): Promise<CaseView | null> {
  const [account, reports, log] = await Promise.all([
    db
      .prepare(
        `SELECT id, name, created_at, closed_at, muted_until, rename_due, ${RATING_COLUMNS},
         (SELECT count(*) FROM reports WHERE reported_id = accounts.id AND resolved_at IS NULL) AS open
         FROM accounts WHERE id = ?`,
      )
      .bind(accountId)
      .first<
        ModeratedRow & RatingRow & { id: string; name: string; created_at: number; open: number }
      >(),
    db
      .prepare(
        `SELECT reports.id, reports.created_at AS at, reporter.name AS reporterName, reason, note,
         room, outcome, resolved_at AS resolvedAt
         FROM reports LEFT JOIN accounts AS reporter ON reporter.id = reports.reporter_id
         WHERE reported_id = ? ORDER BY resolved_at IS NOT NULL, reports.created_at DESC LIMIT ?`,
      )
      .bind(accountId, SHOWN)
      .all<ReportView>(),
    db
      .prepare(`SELECT ${LOG_COLUMNS} FROM mod_log WHERE account_id = ? ORDER BY id DESC LIMIT ?`)
      .bind(accountId, SHOWN)
      .all<LogEntry>(),
  ]);
  if (!account) return null;
  return {
    account: {
      id: account.id,
      name: account.name,
      createdAt: account.created_at,
      ...moderated(account, now),
      rating: account.rated_at === null ? null : ratingView(ratedOf(account), now),
    },
    reports: reports.results,
    open: account.open,
    log: log.results,
  };
}

async function showCase({ db, now }: Context, accountId: string | null): Promise<Response> {
  const shown = accountId === null ? null : await caseOf(db, accountId, now);
  return shown ? answer(shown) : problem(404, "not-found");
}

/** The confirm routes take any session, so that a moderator can verify one; others are refused. */
function moderatorOnly(handle: Route["handle"]): Route["handle"] {
  return async (context) =>
    (await isModerator(context.db, context.signed.account.id))
      ? handle(context)
      : problem(403, "not-moderator");
}

async function confirmModerator(context: Context): Promise<Response> {
  const { db, now, signed } = context;
  const used = await usedPasskey(context, "confirm", signed.account.id);
  if (used instanceof Response) return used;
  if (!used.userVerified) return problem(400, "verify");
  await markFresh(db, signed.hash, now, true);
  return answer({ name: signed.account.name });
}

/**
 * Accounts with open reports, most distinct reporters first, then the oldest report first. Deleted
 * reporters can't be told apart, so they count as one.
 */
async function queue({ db }: Context): Promise<Response> {
  const { results } = await db
    .prepare(
      `SELECT reported_id AS id, accounts.name AS name, count(*) AS reports,
       count(DISTINCT reporter_id) + max(reporter_id IS NULL) AS reporters,
       group_concat(DISTINCT reason) AS reasons,
       min(reports.created_at) AS oldest
       FROM reports JOIN accounts ON accounts.id = reports.reported_id
       WHERE resolved_at IS NULL GROUP BY reported_id ORDER BY reporters DESC, oldest`,
    )
    .all<Omit<QueueEntry, "reasons"> & { reasons: string }>();
  const entries: QueueEntry[] = results.map(({ reasons, ...entry }) => {
    const given = reasons.split(",");
    return { ...entry, reasons: REPORT_REASONS.filter((reason) => given.includes(reason)) };
  });
  return answer(entries);
}

async function caseByName(context: Context): Promise<Response> {
  const found = await accountByName<{ id: string }>(context.db, context.params["name"] ?? "", "id");
  return showCase(context, found?.id ?? null);
}

/** A report's copy of its game; 404 for none, as for a report sent from a profile. */
async function reportGame({ db, params }: Context): Promise<Response> {
  const game = await db
    .prepare("SELECT game FROM reports WHERE id = ?")
    .bind(params["id"] ?? "")
    .first<string>("game");
  return game === null ? problem(404, "not-found") : answer(JSON.parse(game));
}

/** The log rows before `?before=`, an id, newest first; the latest without it. */
async function log({ db, url }: Context): Promise<Response> {
  const before = url.searchParams.get("before") ?? String(Number.MAX_SAFE_INTEGER);
  if (!/^\d{1,16}$/.test(before)) return malformed();
  const { results } = await db
    .prepare(`SELECT ${LOG_COLUMNS} FROM mod_log WHERE id < ? ORDER BY id DESC LIMIT ?`)
    .bind(Number(before), SHOWN)
    .all<LogEntry>();
  return answer(results);
}

/** The statements that change the account for the action, once its log row is written. */
function changesOf(
  db: D1Database,
  { action, account }: ActionBody,
  now: number,
  endsAt: number | null,
  newName: string | null,
): D1PreparedStatement[] {
  const update = (set: string, ...values: unknown[]) =>
    db.prepare(`UPDATE accounts SET ${set} WHERE id = ?`).bind(...values, account);
  switch (action) {
    case "rename": {
      const name = newName ?? "";
      return [
        retireName(db, account),
        update("name = ?, name_key = ?, look_key = ?, rename_due = 1", name, ...nameKeys(name)),
      ];
    }
    case "mute":
      return [update("muted_until = ?", endsAt)];
    case "unmute":
      return [update("muted_until = NULL")];
    case "close":
      return [update("closed_at = ?", now)];
    case "reopen":
      return [update("closed_at = NULL")];
    case "dismiss":
      return [];
    case "reset-rating":
      return [update(RESET, START.rating, START.deviation, START.volatility, now)];
  }
}

/**
 * One action on an account, in one batch. The log row goes first, and only while the account is
 * as the action needs it: otherwise its name is null, which the log's NOT NULL refuses, and the
 * batch stores nothing. So an account changed since the moderator opened it, as by a second
 * moderator first, is refused `state` with no check apart from the one that writes.
 */
async function act(context: Context): Promise<Response> {
  const body = parseAction(context.body);
  if (!body) return malformed();
  const { db, now, signed } = context;
  const { account, action, term, reason, days } = body;
  const exists = await db.prepare("SELECT 1 FROM accounts WHERE id = ?").bind(account).first();
  if (!exists) return problem(404, "not-found");
  if (account === signed.account.id) return problem(403, "self");
  const { when, resolves } = ACTS[action];
  const endsAt = days ? now + days * DAY_MS : null;
  const newName = action === "rename" ? await freePlaceholder(db) : null;
  const logged = db
    .prepare(
      `INSERT INTO mod_log (at, moderator_id, moderator_name, account_id, account_name, action,
         term, reason, ends_at, new_name, reports)
       SELECT ?2, ?3, ?4, id, CASE WHEN ${when} THEN name END, ?5, ?6, ?7, ?8, ?9,
         CASE WHEN ?10 THEN (SELECT count(*) FROM reports WHERE reported_id = ?1 AND resolved_at IS NULL)
         ELSE 0 END
       FROM accounts WHERE id = ?1`,
    )
    .bind(
      account,
      now,
      signed.account.id,
      signed.account.name,
      action,
      term ?? null,
      reason,
      endsAt,
      newName,
      resolves ? 1 : 0,
    );
  const resolved = db
    .prepare(
      "UPDATE reports SET resolved_at = ?, outcome = ? WHERE reported_id = ? AND resolved_at IS NULL",
    )
    .bind(now, action === "dismiss" ? "dismissed" : "acted", account);
  try {
    await db.batch([
      logged,
      ...changesOf(db, body, now, endsAt, newName),
      ...(resolves ? [resolved] : []),
    ]);
  } catch (error) {
    if (/NOT NULL constraint failed: mod_log\.account_name/.test(String(error))) {
      return problem(409, "state");
    }
    throw error;
  }
  return showCase(context, account);
}

export const MOD_ROUTES: Record<string, Route> = {
  "POST /api/mod/confirm/options": {
    limited: "AUTH_LIMIT",
    ceremony: true,
    needs: "session",
    handle: moderatorOnly((context) => confirmOptions(context, "required")),
  },
  "POST /api/mod/confirm": {
    limited: "AUTH_LIMIT",
    ceremony: true,
    needs: "session",
    handle: moderatorOnly(confirmModerator),
  },
  "GET /api/mod/queue": { needs: "moderator", handle: queue },
  "GET /api/mod/accounts/:id": {
    needs: "moderator",
    handle: (context) => showCase(context, context.params["id"] ?? null),
  },
  "GET /api/mod/names/:name": { needs: "moderator", handle: caseByName },
  "GET /api/mod/reports/:id/game": { needs: "moderator", handle: reportGame },
  "GET /api/mod/log": { needs: "moderator", handle: log },
  "POST /api/mod/actions": { needs: "moderator", handle: act },
};
